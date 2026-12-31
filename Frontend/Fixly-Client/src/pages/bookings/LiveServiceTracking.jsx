import { useMemo } from 'react';
import ServiceMap from '../../components/location/ServiceMap.jsx';
import { savedServicePoint } from '../../utils/serviceLocation.js';
import { useLiveBookingLocation } from '../../hooks/useLiveBookingLocation.js';

const motion = 'motion-safe:transition motion-safe:enabled:active:scale-[.98]';
const action = `min-h-10 rounded-lg border border-line px-4 py-2 text-sm font-semibold text-navy hover:bg-navy-light disabled:opacity-50 ${motion}`;

const connectionLabels = {
  connecting: 'Connecting to live tracking…',
  reconnecting: 'Reconnecting to live tracking…',
  disconnected: 'Live connection disconnected. Recent positions are marked as last known.',
  denied: 'Live location access is unavailable.',
};

function ParticipantStatus({ person, self, disconnected }) {
  const label = person.role === 'PROVIDER' ? 'Provider' : 'Customer';
  const spot = person.position;
  return (
    <li className="space-y-1">
      <p className="flex items-center gap-2 font-semibold text-navy">
        <span aria-hidden="true" className={`grid size-6 place-items-center rounded-full text-xs text-white
          ${person.role === 'PROVIDER' ? 'bg-brand' : 'bg-teal-700'}`}>{label[0]}</span>
        {label}{person.role === self && ' (you)'}
      </p>
      <p className="text-muted">{spot ? <>
        {person.stale || disconnected ? 'Last known' : 'Live'} · ±{Math.round(spot.accuracy)} m
        {spot.accuracy > 100 && ' · Low accuracy'} · <time dateTime={new Date(spot.capturedAt).toISOString()}>
          {new Date(spot.capturedAt).toLocaleTimeString([], { timeZone: 'Asia/Karachi', hour: 'numeric', minute: '2-digit', second: '2-digit' })}
        </time>
      </> : person.sharing ? 'Location temporarily unavailable. Waiting for a fresh reading.' : 'Sharing paused'}</p>
    </li>
  );
}

export default function LiveServiceTracking({ booking, role, refreshing, userId, transport }) {
  const { request } = booking;
  const { live, eligible, connection, feedback, active, stopping, start, stop, retry, route } =
    useLiveBookingLocation(role, booking.id, refreshing, userId, transport);
  const point = useMemo(() => savedServicePoint(request), [request]);
  const self = live.find(person => person.role === role.toUpperCase());
  const disconnected = connection !== 'connected';
  const approximateProvider = live.some(person => person.role === 'PROVIDER' && !person.stale && person.position?.accuracy > 100);
  const markers = disconnected ? live.map(person => ({ ...person, stale: true })) : live;
  const visibleRoute = disconnected ? null : route;
  const tracking = { participants: markers, route: visibleRoute, followRole: role === 'provider' ? self?.role ?? 'PROVIDER' : 'PROVIDER' };

  return (
    <section aria-labelledby="live-service-map" className="min-w-0 space-y-4 rounded-xl border border-line bg-white p-4 shadow-2xs sm:p-5">
      <div className="space-y-1">
        <h2 id="live-service-map" className="text-lg font-bold text-navy">Service map</h2>
        {connectionLabels[connection] && <p role="status" className="text-sm text-muted">{connectionLabels[connection]}</p>}
        {eligible === false && connection !== 'denied' && <p role="status" className="text-sm text-muted">Location sharing is unavailable for this booking.</p>}
      </div>
      <ServiceMap serviceArea={request.serviceArea} point={point} tracking={tracking} />
      <div className="grid gap-4 border-b border-line pb-4 text-sm sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <h3 className="font-semibold text-navy">Confirmed service destination</h3>
          {request.detailedAddress && <p className="wrap-break-word">{request.detailedAddress}</p>}
          {request.landmark && <p className="wrap-break-word">Landmark: {request.landmark}</p>}
          {!point && <p className="text-muted">{role === 'customer' ? 'Without a saved destination pin, the road route and arrival estimate are unavailable.' : 'No map pin was saved for this address.'}</p>}
        </div>
        <div className="min-w-0 space-y-1">
          <h3 className="font-semibold text-navy">Road route to destination</h3>
          {visibleRoute ? <p>{(visibleRoute.distanceMetres / 1000).toFixed(1)} km · about {Math.max(1, Math.ceil(visibleRoute.durationSeconds / 60))} min
            <span className="block text-muted">Estimated travel time without live traffic</span></p>
            : <p className="text-muted">{!disconnected && approximateProvider
              ? 'Road route and ETA need a more accurate provider location (100 m or better).'
              : 'Road route and ETA unavailable.'}</p>}
        </div>
      </div>
      <ul className="grid gap-3 text-sm sm:grid-cols-2" aria-label="Shared positions">
        {live.map(person => <ParticipantStatus key={person.role} person={person} self={role.toUpperCase()} disconnected={disconnected} />)}
      </ul>
      {eligible && <div className="space-y-2 text-sm">
        <p id="location-sharing-context" className="text-muted">Fixly asks for device location permission to show your position to the {role === 'provider' ? 'assigned customer' : 'assigned provider'}. You can stop sharing anytime.</p>
        {active || self?.sharing || stopping
          ? <button type="button" className={action} disabled={stopping} onClick={() => void stop()}>{stopping ? 'Stopping…' : 'Stop Sharing'}</button>
          : <button type="button" className={action} aria-describedby="location-sharing-context" onClick={() => void start()}>Share My Location</button>}
        {retry && <button type="button" className={`${action} ml-2`} onClick={retry}>Retry Location</button>}
      </div>}
      {feedback && <p role="status" className="text-sm text-muted">{feedback}</p>}
    </section>
  );
}
