export function validServiceCoordinates(point) {
  return Number.isFinite(point?.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point?.longitude) && Math.abs(point.longitude) <= 180;
}

export function savedServicePoint(request) {
  if (!validServiceCoordinates(request) || !['GPS', 'MAP_PIN'].includes(request.locationSource)) return null;
  const { latitude, longitude, locationSource } = request;
  return { latitude, longitude, source: locationSource === 'GPS' ? 'GPS' : 'MAP_PIN', confirmed: true };
}

export function serviceLocationPayload({ serviceArea, detailedAddress, landmark, point }) {
  return {
    serviceArea, detailedAddress: detailedAddress.trim(), landmark: landmark.trim() || null,
    latitude: point?.confirmed ? point.latitude : null,
    longitude: point?.confirmed ? point.longitude : null,
    locationSource: point?.confirmed ? point.source : 'MANUAL',
  };
}

export function locateDevice(geolocation, onPosition, onError) {
  let active = true;
  if (!geolocation) {
    onError('Device location is unavailable. You can select a pin or use your address.');
  } else {
    geolocation.getCurrentPosition(({ coords }) => {
      if (!active) return;
      if (!validServiceCoordinates(coords)) {
        onError('No usable GPS fix was found. Select a pin or enter your address.');
        return;
      }
      const { latitude, longitude, accuracy } = coords;
      onPosition({ latitude, longitude, accuracy });
    }, failure => {
      if (!active) return;
      onError(failure.code === 1 ? 'Location permission was denied. Select a pin or use your address.'
        : 'We couldn’t get your device location. Try again, select a pin, or use your address.');
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  }
  // getCurrentPosition cannot be cancelled by browsers. Ignore late callbacks.
  return () => { active = false; };
}
