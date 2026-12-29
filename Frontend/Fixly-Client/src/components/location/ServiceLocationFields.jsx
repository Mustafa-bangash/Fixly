import { useCallback, useEffect, useRef, useState } from 'react';
import { locateDevice } from '../../utils/serviceLocation.js';
import ServiceMap from './ServiceMap.jsx';

const input = 'scroll-mt-24 mt-2 w-full rounded-xl border border-line bg-white px-3.5 py-3 text-base font-normal text-ink focus:border-brand focus:ring-2 focus:ring-brand/30 aria-invalid:border-danger';
const control = 'min-h-11 rounded-xl focus-visible:ring-2 focus-visible:ring-brand border border-line bg-white px-3 py-2 text-sm font-semibold text-brand hover:bg-brand-light hover:border-brand disabled:opacity-50';

export default function ServiceLocationFields({ serviceArea, address, changeAddress, landmark, setLandmark,
  point, setPoint, disabled, savedAddress, addressError, addressValidation, pinValidation, invalid }) {
  const [showMap, setShowMap] = useState(Boolean(point));
  const [device, setDevice] = useState(null);
  const [locating, setLocating] = useState(false);
  const [gpsError, setGpsError] = useState('');
  const cancelGps = useRef(null);

  useEffect(() => () => cancelGps.current?.(), []);
  const pick = useCallback(coords => setPoint({ ...coords, source: 'MAP_PIN', confirmed: false }), [setPoint]);

  function requestGps() {
    cancelGps.current?.();
    setGpsError('');
    setLocating(true);
    cancelGps.current = locateDevice(navigator.geolocation, position => {
      setDevice(position);
      setShowMap(true);
      setLocating(false);
    }, message => {
      setGpsError(message);
      setLocating(false);
    });
  }

  return (
    <section className="min-w-0 space-y-4 border-t border-line pt-5" aria-labelledby="service-location-heading">
      <div>
        <h3 id="service-location-heading" className="text-xl font-bold text-navy">Service location</h3>
        <p className="mt-2 leading-relaxed text-muted">Enter the address where the work is needed. A map pin is optional. To use your current location, allow location access when prompted.</p>
      </div>
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="detailedAddress" className="text-base font-semibold text-navy">Service address <span className="text-danger" aria-hidden="true">*</span></label>
          {savedAddress && savedAddress.length <= 500 && <button type="button" disabled={disabled} className={control} onClick={() => changeAddress(savedAddress)}>Use my saved address</button>}
        </div>
        <textarea id="detailedAddress" aria-invalid={invalid}
          aria-describedby={invalid ? 'request-error' : addressError ? 'saved-address-note' : undefined} required disabled={disabled} rows={2} maxLength={500} value={address}
          onChange={event => changeAddress(event.target.value)} placeholder="House or building number, street and sector" className={input} />
        {addressValidation}
        {addressError && <p id="saved-address-note" className="text-xs text-muted">{addressError}</p>}
      </div>
      <label className="block text-base font-semibold text-navy">Nearby landmark <span className="font-normal text-muted">(optional)</span>
        <input className={input} maxLength={200} value={landmark} disabled={disabled} onChange={event => setLandmark(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        {!showMap && <button type="button" className={control} disabled={disabled} onClick={() => setShowMap(true)}>Choose on map</button>}
        <button type="button" className={control} disabled={disabled || locating} onClick={requestGps}>{locating ? 'Finding your location…' : 'Find my device location'}</button>
        {point && <button type="button" className={control} disabled={disabled} onClick={() => setPoint(null)}>Use address only</button>}
      </div>
      {gpsError && <p role="status" className="text-sm text-muted">{gpsError}</p>}
      {device && <div className="space-y-2 text-sm text-muted">
        <p role="status">Green marker: current device location{Number.isFinite(device.accuracy) ? ` (accuracy ±${Math.round(device.accuracy)} m)` : ''}.
          {device.accuracy > 100 && ' GPS accuracy is low. Check the address and adjust the pin before confirming.'}</p>
        <button type="button" className={control} disabled={disabled} onClick={() => setPoint({
          latitude: device.latitude, longitude: device.longitude, source: 'GPS', confirmed: false,
        })}>Place service pin at device location</button>
      </div>}
      {showMap && <ServiceMap serviceArea={serviceArea} point={point} device={device} onPick={pick} disabled={disabled} />}
      <div id="pin-choice" tabIndex={-1} aria-describedby={pinValidation ? "request-error" : undefined} className="flex scroll-mt-24 flex-wrap items-center gap-2 text-sm text-muted" aria-live="polite">
        {point?.confirmed ? 'Service pin confirmed.' : point ? 'Blue marker: review your service pin.' : 'Without a pin, we’ll use your written address.'}
        {point && !point.confirmed && <button type="button" className={control} disabled={disabled || !address.trim() || !serviceArea}
          onClick={() => setPoint({ ...point, confirmed: true })}>Confirm service pin</button>}
      </div>
      {pinValidation}
    </section>
  );
}
