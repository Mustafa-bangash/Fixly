import { useEffect, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

const style = import.meta.env.VITE_SERVICE_MAP_STYLE_URL?.trim() || 'https://tiles.openfreemap.org/styles/liberty';
const cityCenters = { Islamabad: [73.0605, 33.6941], Rawalpindi: [73.0635, 33.6034] };
const coordinates = ({ longitude, latitude }) => [longitude, latitude];
const control = 'rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold text-navy hover:bg-page disabled:opacity-50';

export default function ServiceMap({ serviceArea, point, device, onPick, disabled = false }) {
  const container = useRef(null);
  const mapRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState('loading');
  const [ready, setReady] = useState(null);
  const editable = Boolean(onPick) && !disabled;

  useEffect(() => {
    let active = true;
    let map;
    const unavailable = () => {
      if (active) setStatus('unavailable');
    };
    const timer = setTimeout(unavailable, 15000);
    import('maplibre-gl').then(({ Map, Marker, NavigationControl, setWorkerUrl }) => {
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
  }, [attempt]);

  useEffect(() => {
    if (!ready || ready.map !== mapRef.current) return;
    if (!point) {
      if (!device) ready.map.jumpTo({ center: cityCenters[serviceArea] ?? cityCenters.Islamabad, zoom: 12 });
      return;
    }
    const marker = new ready.Marker({ color: '#174b9f', draggable: editable }).setLngLat(coordinates(point)).addTo(ready.map);
    marker.getElement().setAttribute('aria-label', 'Selected service location');
    marker.on('dragend', () => {
      const { lng, lat } = marker.getLngLat().wrap();
      onPick({ latitude: lat, longitude: lng });
    });
    if (!ready.map.getBounds().contains(coordinates(point)) || ready.map.getZoom() < 14) {
      ready.map.easeTo({ center: coordinates(point), zoom: 16 });
    }
    return () => marker.remove();
  }, [device, editable, onPick, point, ready, serviceArea]);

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
        <div ref={container} className="h-64 w-full sm:h-80" />
        {status === 'loading' && <p role="status" className="pointer-events-none absolute inset-x-0 top-3 mx-3 w-fit rounded-lg bg-white px-3 py-2 text-sm shadow">Loading the map…</p>}
      </div>
      {status === 'unavailable' && <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted">
        Map unavailable. You can still use the written address.
        <button type="button" className={control} onClick={() => { setReady(null); setStatus('loading'); setAttempt(value => value + 1); }}>Retry map</button>
      </div>}
      {ready && <div className="flex flex-wrap gap-2">
        <button type="button" className={control} onClick={() => ready.map.easeTo({
          center: point ? coordinates(point) : cityCenters[serviceArea] ?? cityCenters.Islamabad,
          zoom: point ? 16 : 12,
        })}>{point ? 'Center on service pin' : 'Center on service area'}</button>
        {editable && <button type="button" className={control} onClick={() => {
          const { lat, lng } = ready.map.getCenter().wrap();
          onPick({ latitude: lat, longitude: lng });
        }}>Place pin at map center</button>}
      </div>}
    </div>
  );
}
