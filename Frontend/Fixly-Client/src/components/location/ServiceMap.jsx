import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import { coordinates, useLiveMap } from './useLiveMap.js';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

const style = import.meta.env.VITE_SERVICE_MAP_STYLE_URL?.trim() || 'https://tiles.openfreemap.org/styles/liberty';
const cityCenters = { Islamabad: [73.0605, 33.6941], Rawalpindi: [73.0635, 33.6034] };
const control = 'rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold text-navy hover:bg-page disabled:opacity-50';

export default function ServiceMap({ serviceArea, point, device, onPick, disabled = false, tracking }) {
  const container = useRef(null);
  const isTracking = Boolean(tracking);
  const journey = tracking?.customerJourney === true;
  const hasLocation = tracking?.participants.some(person => person.position);
  const mapControl = journey
    ? 'min-h-11 rounded-lg border border-line bg-white px-1 text-xs font-semibold text-navy hover:bg-page aria-pressed:bg-navy-light sm:px-3 sm:text-sm'
    : control;
  const centerLabel = point ? 'Center on service pin' : 'Center on service area';
  const fitted = useRef(0);
  const explored = useRef(false);
  const [follow, setFollow] = useState(false);
  const mapRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('loading');
  const [ready, setReady] = useState(null);
  const editable = Boolean(onPick) && !disabled;
  useLiveMap(ready, tracking);
  const followPoint = tracking?.participants.find(person => person.role === tracking.followRole && !person.stale)?.position;
  const fitPoints = (map, points, compact, immediate = false) => {
    const longitudes = points.map(value => value[0]);
    const latitudes = points.map(value => value[1]);
    if (points.length) map.fitBounds([
      [Math.min(...longitudes), Math.min(...latitudes)], [Math.max(...longitudes), Math.max(...latitudes)],
    ], {
      maxZoom: 16,
      // Leave room for navigation controls and the attribution strip.
      padding: compact ? { top: 54, right: 76, bottom: 52, left: 32 } : 45,
      duration: immediate || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 400 });
  };
  const positions = useMemo(() => [
    ...(point ? [coordinates(point)] : []),
    ...(tracking?.participants.flatMap(person => person.position ? [coordinates(person.position)] : []) ?? []),
    ...(tracking?.route?.geometry.coordinates ?? []),
  ], [point, tracking]);
  const fitStage = tracking?.route ? 3 : hasLocation ? 2 : 1;

  const resizeJourney = useEffectEvent(() => {
    if (!ready || ready.map !== mapRef.current) return;
    ready.map.resize();
    if (!explored.current && positions.length) fitPoints(ready.map, positions, true, true);
  });

  useEffect(() => {
    if (!journey || !ready || !window.ResizeObserver) return;
    const observer = new ResizeObserver(() => resizeJourney());
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [journey, ready]);

  useEffect(() => {
    if (!journey || !ready) return;
    if (!hasLocation && !point && !explored.current) {
      ready.map.jumpTo({ center: cityCenters[serviceArea] ?? cityCenters.Islamabad, zoom: 12 });
    }
  }, [journey, ready, hasLocation, point, serviceArea]);

  useEffect(() => {
    if (!ready || !isTracking) return;
    function explore(event) {
      if (event.originalEvent) {
        explored.current = true;
        setFollow(false);
      }
    }
    const gestures = ['dragstart', 'zoomstart', 'rotatestart'];
    gestures.forEach(event => ready.map.on(event, explore));
    return () => gestures.forEach(event => ready.map.off(event, explore));
  }, [ready, isTracking]);

  useEffect(() => {
    if (follow && followPoint && ready) ready.map.jumpTo({ center: coordinates(followPoint) });
  }, [follow, followPoint, ready]);

  useEffect(() => {
    if (!ready || !isTracking || explored.current || fitted.current >= fitStage || positions.length === 0) return;
    fitted.current = fitStage;
    fitPoints(ready.map, positions, journey);
  }, [ready, isTracking, positions, fitStage, journey]);

  useEffect(() => {
    let active = true;
    let map;
    const unavailable = () => {
      if (active) setStatus('unavailable');
    };
    const timer = setTimeout(unavailable, 15000);
    import('maplibre-gl').then(({ Map, Marker, FullscreenControl, NavigationControl, setWorkerUrl }) => {
      if (!active) return;
      setWorkerUrl(workerUrl);
      map = new Map({
        container: container.current, style, center: cityCenters.Islamabad, zoom: 12,
        cooperativeGestures: true,
        renderWorldCopies: false, pitchWithRotate: false,
        keyboard: true,
      });
      mapRef.current = map;
      map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
      if (isTracking) map.addControl(new FullscreenControl(), 'top-right');
      map.getCanvas().setAttribute('aria-label', 'Service location map. Use the arrow keys to move and plus or minus to zoom.');
      map.on('load', () => {
        clearTimeout(timer);
        if (active) {
          setStatus('ready');
          setReady({ map, Marker });
        }
      });
      map.on('error', unavailable);
    }).catch(unavailable);
    return () => {
      active = false;
      clearTimeout(timer);
      mapRef.current = null;
      map?.remove();
    };
  }, [attempt, isTracking]);

  useEffect(() => {
    if (!ready || ready.map !== mapRef.current) return;
    if (!point) {
      if (!device && !isTracking) ready.map.jumpTo({ center: cityCenters[serviceArea] ?? cityCenters.Islamabad, zoom: 12 });
      return;
    }
    const marker = new ready.Marker({ color: '#174b9f', draggable: editable }).setLngLat(coordinates(point)).addTo(ready.map);
    marker.getElement().setAttribute('aria-label', 'Selected service location');
    marker.on('dragend', () => {
      const { lng, lat } = marker.getLngLat().wrap();
      onPick({ latitude: lat, longitude: lng });
    });
    if (!isTracking && (!ready.map.getBounds().contains(coordinates(point)) || ready.map.getZoom() < 14)) {
      ready.map.easeTo({ center: coordinates(point), zoom: 16 });
    }
    return () => marker.remove();
  }, [device, editable, isTracking, onPick, point, ready, serviceArea]);

  useEffect(() => {
    if (!ready || ready.map !== mapRef.current || !device) return;
    const marker = new ready.Marker({ color: '#0e8075', scale: 0.65 }).setLngLat(coordinates(device)).addTo(ready.map);
    marker.getElement().setAttribute('aria-label', 'Current device location');
    ready.map.easeTo({ center: coordinates(device), zoom: 16 });
    return () => marker.remove();
  }, [device, ready]);

  useEffect(() => {
    if (!ready || ready.map !== mapRef.current || !editable) return;
    function select(event) {
      const { lat, lng } = event.lngLat.wrap();
      onPick({ latitude: lat, longitude: lng });
    }
    ready.map.on('click', select);
    return () => ready.map.off('click', select);
  }, [editable, onPick, ready]);

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-xl border border-line bg-slate-100">
        <div ref={container} className={journey
          ? `w-full lg:h-[clamp(380px,46dvh,420px)] ${hasLocation ? 'h-[clamp(16rem,40dvh,23rem)]' : 'h-[clamp(12rem,28dvh,17rem)]'}`
          : isTracking ? 'h-[22rem] w-full sm:h-[28rem]' : 'h-64 w-full sm:h-80'} />
        {status === 'loading' && <p role="status" className="pointer-events-none absolute inset-x-0 top-3 mx-3 w-fit rounded-lg bg-white px-3 py-2 text-sm shadow">Loading the map…</p>}
      </div>
      {status === 'unavailable' && <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted">
        Map unavailable. You can still use the written address.
        <button type="button" className={control} onClick={() => { setReady(null); setStatus('loading'); setAttempt(value => value + 1); }}>Retry map</button>
      </div>}
      {ready && <div className={journey ? 'flex gap-1 sm:gap-2' : 'flex flex-wrap gap-2'}>
        {isTracking && (!journey || hasLocation) && <button type="button" className={mapControl} disabled={!positions.length}
          onClick={() => { explored.current = !journey; setFollow(false); fitPoints(ready.map, positions, journey); }}>{journey ? 'Fit map' : 'Fit tracking map'}</button>}
        {isTracking && (!journey || followPoint || follow) && <button type="button" className={mapControl} disabled={!followPoint && !follow} aria-pressed={follow}
          onClick={() => { explored.current = true; setFollow(value => !value); }}>Follow {tracking.followRole === 'PROVIDER' ? 'provider' : 'my location'}</button>}
        <button type="button" className={mapControl} title={journey ? centerLabel : undefined} onClick={() => { explored.current = true; setFollow(false); ready.map.easeTo({
          center: point ? coordinates(point) : cityCenters[serviceArea] ?? cityCenters.Islamabad,
          zoom: point ? 16 : 12,
        }); }}>{journey ? point ? 'Center pin' : 'Center area' : centerLabel}</button>
        {editable && <button type="button" className={control} onClick={() => {
          const { lat, lng } = ready.map.getCenter().wrap();
          onPick({ latitude: lat, longitude: lng });
        }}>Place pin at map center</button>}
      </div>}
    </div>
  );
}
