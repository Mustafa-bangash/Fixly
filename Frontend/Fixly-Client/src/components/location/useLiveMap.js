import { useEffect, useRef } from 'react';

export const coordinates = ({ longitude, latitude }) => [longitude, latitude];

const colors = { PROVIDER: '#1d5dc8', CUSTOMER: '#0e8075' };
const sourceId = 'booking-live-overlays';

function geoFeatures(participants, route) {
  const features = [];
  if (route) features.push({ type: 'Feature', properties: { kind: 'route' }, geometry: route.geometry });
  for (const person of participants) {
    const point = person.position;
    if (!point || point.accuracy === 0) continue;
    const ring = Array.from({ length: 33 }, (_, index) => {
      const radians = index / 32 * 2 * Math.PI;
      const latitude = point.latitude + Math.sin(radians) * point.accuracy / 111_320;
      const longitude = point.longitude + Math.cos(radians) * point.accuracy /
        (111_320 * Math.max(0.1, Math.cos(point.latitude * Math.PI / 180)));
      return [longitude, Math.max(-90, Math.min(90, latitude))];
    });
    features.push({ type: 'Feature', properties: { kind: 'accuracy', color: colors[person.role] },
      geometry: { type: 'Polygon', coordinates: [ring] } });
  }
  return { type: 'FeatureCollection', features };
}

function moveMarker(entry, point, reduceMotion) {
  const target = coordinates(point);
  cancelAnimationFrame(entry.frame);
  const from = entry.marker.getLngLat();
  const delta = ((target[0] - from.lng + 540) % 360) - 180;
  const started = performance.now();
  function frame(time) {
    const amount = Math.min(1, (time - started) / 400);
    entry.marker.setLngLat([from.lng + delta * amount, from.lat + (target[1] - from.lat) * amount]);
    if (amount < 1) entry.frame = requestAnimationFrame(frame);
  }
  if (reduceMotion) entry.marker.setLngLat(target);
  else entry.frame = requestAnimationFrame(frame);
}

const empty = [];

export function useLiveMap(ready, tracking) {
  const markers = useRef(new Map());
  const participants = tracking?.participants ?? empty;
  const route = tracking?.route;
  const enabled = Boolean(tracking);
  const lastOverlay = useRef(null);

  useEffect(() => {
    if (!ready || !enabled) return;
    const markerEntries = markers.current;
    return () => {
      for (const entry of markerEntries.values()) {
        cancelAnimationFrame(entry.frame);
        entry.marker.remove();
      }
      markerEntries.clear();
    };
  }, [ready, enabled]);

  useEffect(() => {
    if (!ready || !enabled) return;
    const { map, Marker } = ready;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const role of Object.keys(colors)) {
      const person = participants.find(participant => participant.role === role);
      let entry = markers.current.get(role);
      const point = person?.position;
      if (!point) {
        if (entry) {
          cancelAnimationFrame(entry.frame);
          entry.marker.remove();
          markers.current.delete(role);
        }
        continue;
      }
      if (entry?.point.capturedAt === point.capturedAt && entry.stale === person.stale) continue;
      const label = person.role === 'PROVIDER' ? 'Provider location' : 'Customer location';
      if (!entry) {
        const element = document.createElement('div');
        element.className = 'booking-map-marker';
        element.style.backgroundColor = colors[person.role];
        const arrow = document.createElement('span');
        element.append(arrow);
        const marker = new Marker({ element, rotationAlignment: 'map' }).setLngLat(coordinates(point)).addTo(map);
        entry = { marker, element, arrow };
        markers.current.set(person.role, entry);
      } else if (entry.point !== point &&
          (entry.point.latitude !== point.latitude || entry.point.longitude !== point.longitude)) moveMarker(entry, point, reduceMotion);
      entry.point = point;
      entry.stale = person.stale;
      entry.element.style.opacity = person.stale ? '0.55' : '1';
      entry.element.setAttribute('aria-label', label + (person.stale ? ' (last known)' : ''));
      entry.element.title = label + (person.stale ? ' (last known)' : '');
      const heading = !person.stale && point.heading != null && point.speed >= 1 && point.accuracy <= 100;
      entry.arrow.textContent = heading ? '▲' : label[0];
      entry.marker.setRotation(heading ? point.heading : 0);
    }
  }, [ready, participants, enabled]);

  useEffect(() => {
    if (!ready || !enabled) return;
    const { map } = ready;
    const key = [route?.calculatedAt, ...participants.map(person => person.position?.capturedAt)].join(':');
    if (lastOverlay.current?.map === map && lastOverlay.current.key === key) return;
    lastOverlay.current = { map, key };
    const data = geoFeatures(participants, route);
    const source = map.getSource(sourceId);
    if (source) { source.setData(data); return; }
    map.addSource(sourceId, { type: 'geojson', data });
    map.addLayer({ id: 'booking-accuracy', source: sourceId, type: 'fill',
      filter: ['==', ['get', 'kind'], 'accuracy'],
      paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 } });
    map.addLayer({ id: 'booking-route', source: sourceId, type: 'line',
      filter: ['==', ['get', 'kind'], 'route'], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#1d5dc8', 'line-width': 5, 'line-opacity': 0.9 } });
  }, [ready, participants, route, enabled]);
}
