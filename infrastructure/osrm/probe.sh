#!/usr/bin/env bash

# Sourced by setup.sh and verify.sh. Both curl and Bash run on the Docker host.
wait_for_route() {
  local port=$1 timeout=$2 deadline response url
  local ok='"code"[[:space:]]*:[[:space:]]*"Ok"'
  local geometry='"type"[[:space:]]*:[[:space:]]*"LineString"'
  deadline=$((SECONDS + timeout))
  # Pakistan Monument and Rawalpindi Press Club, in longitude,latitude order.
  url="http://127.0.0.1:$port/route/v1/driving/73.06831,33.69345;73.06340,33.60561?overview=full&geometries=geojson&steps=false&radiuses=500;500"
  while true; do
    if response=$(curl --noproxy '*' --fail --silent --max-time 4 "$url") &&
      [[ $response =~ $ok && $response =~ $geometry ]]; then
      printf '%s\n' "$response"
      return
    fi
    if (( SECONDS >= deadline )); then
      printf 'No valid OSRM route from http://127.0.0.1:%s within %s seconds. Check Docker service status and logs.\n' "$port" "$timeout" >&2
      return 1
    fi
    sleep 1
  done
}
