#!/usr/bin/env bash
set -euo pipefail

if [[ $# -gt 1 || ( $# -eq 1 && $1 != --restart ) ]]; then
  printf 'Usage: %s [--restart]\n' "$0" >&2
  exit 2
fi
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

source ./probe.sh

verify_route() {
  local response
  response=$(wait_for_route 5001 "$1") || return 1
  node -e '
    const assert = require("node:assert/strict");
    const result = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    assert.equal(result.code, "Ok");
    assert.equal(result.waypoints.length, 2);
    assert.ok(result.waypoints.every(({ distance }) =>
      Number.isFinite(distance) && distance >= 0 && distance <= 500));
    const { distance, duration, geometry } = result.routes[0];
    assert.ok(Number.isFinite(distance) && distance > 0);
    assert.ok(Number.isFinite(duration) && duration > 0);
    assert.equal(geometry.type, "LineString");
    assert.ok(geometry.coordinates.length >= 2 && geometry.coordinates.every(point =>
      Array.isArray(point) && point.length === 2 &&
      Number.isFinite(point[0]) && Math.abs(point[0]) <= 180 &&
      Number.isFinite(point[1]) && Math.abs(point[1]) <= 90));
    console.log({ distanceMetres: distance, durationSeconds: duration, geometryPoints: geometry.coordinates.length });
  ' <<< "$response"
}
verify_route 5
if [[ ${1:-} == --restart ]]; then
  build_before=$(sha256sum data/current/build-info.txt)
  container_before=$(docker compose ps -q osrm)
  [[ -n $container_before ]]
  docker compose restart osrm
  verify_route 75
  test "$container_before" = "$(docker compose ps -q osrm)"
  test "$build_before" = "$(sha256sum data/current/build-info.txt)"
  ./setup.sh
  test "$container_before" = "$(docker compose ps -q osrm)"
  test "$build_before" = "$(sha256sum data/current/build-info.txt)"
  docker compose ps
fi
