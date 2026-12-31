import { useMemo } from 'react';
import ServiceMap from '../../components/location/ServiceMap.jsx';
import { useLiveBookingLocation } from '../../hooks/useLiveBookingLocation.js';
import { savedServicePoint } from '../../utils/serviceLocation.js';

const panel = 'min-w-0 rounded-xl border border-line bg-white p-4 sm:p-5';
const action = 'min-h-11 rounded-lg border border-navy/40 px-4 font-semibold text-navy hover:bg-page disabled:opacity-50';
const departure = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', hour12: true });
const arrival = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });

function mapMessage(location, provider, point, route) {
  const { eligible, connection, snapshotError } = location;
  if (connection === 'denied' || eligible === false) return 'Live tracking is unavailable for this booking.';
  if (connection === 'connecting') return 'Connecting to tracking…';
  if (connection !== 'connected' || snapshotError) {
    const message = snapshotError ? 'Location updates are unavailable.' :
      connection === 'reconnecting' ? 'Reconnecting to tracking…' : 'Tracking is offline.';
    return provider?.position ? `${message} Showing the provider’s last known location.` : message;
  }
  if (eligible == null) return 'Checking location availability…';
  if (provider?.stale && provider.position) return 'Showing the provider’s last known location. Waiting for an update.';
  if (!provider?.position) {
    const availability = provider?.sharing ? 'Waiting for the provider’s location.' : 'The provider isn’t sharing a location.';
    return point ? availability : `${availability} No destination pin is saved for routing.`;
  }
  if (!point) return provider.position.accuracy > 100
    ? 'Approximate provider location. A route needs a saved destination pin.'
    : 'Provider location available. A route needs a saved destination pin.';
  if (provider.position.accuracy > 100) return 'Approximate provider location. A more precise reading is needed for a route.';
  return route ? 'Live provider location' : 'Live provider location. A road route is currently unavailable.';
}

function MyLocation({ location, self }) {
  const { eligible, active, stopping, start, stop, retry, feedback, connection, snapshotError } = location;
  const sharing = active || self?.sharing || stopping;
  const current = connection === 'connected' && !snapshotError;
  const fresh = current && self?.sharing && self.position && !self.stale;
  const canShare = eligible && self && current;
  let status = 'Not sharing';
  if (stopping) status = 'Stopping sharing…';
  else if (sharing && !current) status = 'Location updates interrupted';
  else if (fresh) status = self.position.accuracy > 100 ? 'Sharing approximate location' : 'Sharing location';
  else if (self?.stale && self.position) status = 'Last known location only';
  else if (sharing) status = 'Waiting for a location update';
  else if (!canShare) status = 'Sharing unavailable';

  const redundant = feedback === 'Sharing your location.' || feedback?.startsWith('Sharing an approximate location') ||
    feedback === 'Location sharing stopped.' || feedback === 'Location sharing is unavailable for this booking.';
  const notice = redundant ? '' : feedback?.replace('Share My Location', 'Share location');
  return (
    <section className="space-y-1 border-t border-line pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-navy">My location</h3>
          <p role="status" className="text-muted">{status}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {sharing ? <button type="button" className={action} disabled={stopping} onClick={() => void stop()}>
            {stopping ? 'Stopping…' : 'Stop sharing'}
          </button> : canShare && <button type="button" className={action} aria-describedby="location-sharing-context"
            onClick={() => void start()}>Share location</button>}
          {retry && !stopping && current && (!fresh || notice || self.position.accuracy > 100) &&
            <button type="button" className={action} onClick={retry}>Retry</button>}
        </div>
      </div>
      {(canShare || sharing) && <p id="location-sharing-context" className="text-muted">Your assigned provider can see your location while you share it.</p>}
      {notice && <p role="status" className="text-muted">{notice}</p>}
    </section>
  );
}

function RouteEstimate({ route }) {
  const eta = new Date(route.calculatedAt + route.durationSeconds * 1000);
  const sameDay = new Date(route.calculatedAt).toDateString() === eta.toDateString();
  const distance = route.distanceMetres < 1000 ? `${Math.round(route.distanceMetres)} m` : `${(route.distanceMetres / 1000).toFixed(1)} km`;
  return (
    <div>
      <p className="text-muted">Estimated arrival</p>
      <p className="text-lg font-bold tabular-nums text-navy">
        <time dateTime={eta.toISOString()}>{(sameDay ? arrival : departure).format(eta)}</time> · {distance} away
      </p>
      <p className="text-xs text-muted">Road estimate without live traffic</p>
    </div>
  );
}

export default function CustomerJourney({ booking, userId, refreshing, children }) {
  const location = useLiveBookingLocation('customer', booking.id, refreshing, userId);
  const { live, eligible, connection, snapshotError, route } = location;
  const point = useMemo(() => savedServicePoint(booking.request), [booking.request]);
  const current = connection === 'connected' && !snapshotError;
  const participants = eligible && connection !== 'denied' ? live.map(person => ({
    ...person, position: person.sharing ? person.position : null, stale: person.stale || !current,
  })) : [];
  const provider = participants.find(person => person.role === 'PROVIDER');
  const self = participants.find(person => person.role === 'CUSTOMER');
  // A customer's shared position is never the destination for the road estimate.
  const visibleRoute = point && provider?.position && !provider.stale && provider.position.accuracy <= 100 &&
    Number.isFinite(route?.distanceMetres) && route.distanceMetres >= 0 &&
    Number.isFinite(route.durationSeconds) && route.durationSeconds >= 0 && Number.isFinite(route.calculatedAt) &&
    route.geometry?.coordinates?.length >= 2 ? route : null;
  const tracking = { participants, route: visibleRoute, followRole: 'PROVIDER', customerJourney: true };
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section aria-labelledby="live-service-map" className={`${panel} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1 basis-52">
            <h2 id="live-service-map" className="text-lg font-bold text-navy">{provider?.position ? 'Journey map' : 'Service area map'}</h2>
            <p role="status" className="text-muted">{mapMessage(location, provider, point, visibleRoute)}</p>
          </div>
          {visibleRoute && <RouteEstimate route={visibleRoute} />}
        </div>
        <ServiceMap serviceArea={booking.request.serviceArea} point={point} tracking={tracking} />
        <MyLocation location={location} self={self} />
      </section>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}
