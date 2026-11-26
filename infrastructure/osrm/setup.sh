#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
root=$PWD
data=$root/data
source ./probe.sh
source_url=https://download.geofabrik.de/asia/pakistan
pbf=${OSRM_PBF:-pakistan-latest.osm.pbf}
mode=${1:-setup}
stage=
candidate=

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

case "$mode" in
  setup|update|rollback) ;;
  *) fail "Usage: $0 [setup|update|rollback]" ;;
esac
[[ $# -le 1 ]] || fail "Expected at most one action."
[[ $pbf =~ ^pakistan-(latest|[0-9]{6})\.osm\.pbf$ ]] ||
  fail "OSRM_PBF must be pakistan-latest.osm.pbf or pakistan-YYMMDD.osm.pbf."

mkdir -p "$data/releases" "$data/sources"
exec 9>"$data/setup.lock"
flock -n 9 || fail "Another OSRM setup, update or rollback is in progress."
cleanup() {
  if [[ -n $candidate ]]; then
    docker stop "$candidate" >/dev/null 2>&1 || true
    printf 'OSRM candidate %s diagnostics:\n' "$candidate" >&2
    docker inspect --format 'State: {{.State.Status}}, exit code: {{.State.ExitCode}}, OOM killed: {{.State.OOMKilled}}, runtime error: {{.State.Error}}' "$candidate" >&2 || true
    docker logs "$candidate" >&2 || true
    docker rm -f "$candidate" >/dev/null || true
  fi
  if [[ -n $stage ]]; then rm -rf -- "$stage"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

unset OSRM_DATASET_DIR
platform=$(docker info --format '{{.OSType}}/{{.Architecture}}') ||
  fail "Docker daemon access is required. Run this command in your Docker-enabled host shell."
case "$platform" in
  linux/x86_64|linux/amd64|linux/aarch64|linux/arm64) ;;
  *) fail "Unsupported Docker daemon platform: $platform. Use Linux amd64 or arm64." ;;
esac
image=$(docker compose config --images)
image_id=${image##*@sha256:}

ready() {
  [[ -n $1 && -s $data/$1/build-info.txt && -s $data/$1/pakistan.osrm.mldgr ]]
}

normalize_graph_permissions() {
  find "$data/$1" -maxdepth 1 -type f -name 'pakistan.osrm*' ! -perm 0644 \
    -exec chmod 0644 -- {} + ||
    fail "Could not set routing files to mode 644 in data/$1. Prepared graph retained."
}

start() {
  normalize_graph_permissions "$1"
  OSRM_DATASET_DIR="$data/$1" docker compose up -d osrm &&
    wait_for_route 5001 75 >/dev/null
}

point_to() {
  local link=$1 target=$2
  ln -s -- "$target" "$stage/$link"
  mv -Tf -- "$stage/$link" "$data/$link"
}

activate() {
  local target=$1
  if [[ $target == "$current" ]]; then
    start "$current" || fail "OSRM failed readiness for $current. Inspect docker compose ps and docker compose logs osrm."
    return
  fi

  # Compose mounts the exact release directory, so a different release recreates OSRM.
  if ! start "$target"; then
    if ready "$current"; then
      printf 'Activation failed. Restoring %s.\n' "$current" >&2
      start "$current" || fail "Restore failed. Run ./setup.sh to retry the recorded release."
    fi
    fail "OSRM could not activate $target. Prepared graph retained. Inspect docker compose ps and docker compose logs osrm."
  fi
  if ready "$current"; then
    point_to previous "$current"
  fi
  point_to current "$target"
}

current=$(readlink "$data/current" || true)
if [[ $mode == setup ]] && ready "$current"; then
  printf 'Using %s.\n' "$current"
  activate "$current"
  exit
fi

stage=$(mktemp -d "$data/.stage.XXXXXXXX")
if [[ $mode == rollback ]]; then
  previous=$(readlink "$data/previous" || true)
  ready "$previous" || fail "No previous completed release is available."
  activate "$previous"
  exit
fi

fetch() {
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --retry 3 --connect-timeout 15 "$@"
}

# A plain first setup can resume an earlier run without fetching a newer snapshot.
# An explicit source or update always resolves the checksum from Geofabrik.
target=
checksum=
source_record="$source_url/$pbf"
if [[ $mode == setup && ! ${OSRM_PBF+x} ]]; then
  newest=
  for release in "$data/releases/$image_id"-*; do
    relative=${release#"$data/"}
    if ready "$relative" && [[ -z $newest || $release -nt $newest ]]; then
      newest=$release
      target=$relative
    fi
  done
  if [[ -z $target ]]; then
    newest=
    for cached in "$data/sources/"*.osm.pbf; do
      name=${cached##*/}
      md5=${name%.osm.pbf}
      [[ $md5 =~ ^[0-9a-f]{32}$ && -f $cached ]] || continue
      [[ -z $newest || $cached -nt $newest ]] || continue
      if printf '%s  %s\n' "$md5" "$cached" | md5sum --check --status; then
        newest=$cached
        checksum=$md5
      fi
    done
    if [[ -n $checksum ]]; then
      source_record="Geofabrik Pakistan (previously verified local cache)"
    fi
  fi
fi

if [[ -z $target ]]; then
  if [[ -z $checksum ]]; then
    fetch --max-time 60 --max-filesize 4096 "$source_url/$pbf.md5" -o "$stage/checksum" ||
      fail "Could not download the Geofabrik checksum for $pbf."
    read -r checksum _ < "$stage/checksum"
    [[ $checksum =~ ^[[:xdigit:]]{32}$ ]] || fail "Invalid Geofabrik MD5 sidecar."
    checksum=${checksum,,}
  fi
  target=releases/${image_id}-${checksum}
fi

if ! ready "$target"; then
  available_kib=$(df -Pk "$data" | awk 'NR == 2 {print $4}')
  (( available_kib >= 8 * 1024 * 1024 )) || fail "OSRM build requires at least 8 GiB free on the data filesystem."
  cached="$data/sources/$checksum.osm.pbf"
  if ! printf '%s  %s\n' "$checksum" "$cached" | md5sum --check --status 2>/dev/null; then
    fetch --max-time 900 --max-filesize 536870912 "$source_url/$pbf" -o "$stage/source.osm.pbf" ||
      fail "Could not download the Geofabrik extract $pbf."
    printf '%s  %s\n' "$checksum" "$stage/source.osm.pbf" | md5sum --check --status ||
      fail "Geofabrik checksum mismatch. The upstream snapshot may have changed. Retry the update."
    mv -Tf -- "$stage/source.osm.pbf" "$cached"
  fi
  printf 'Preparing graph from %s.\n' "$cached"
  sha256=$(sha256sum < "$cached")
  mkdir "$stage/build"
  # Link to the verified source so a failed build can retry without downloading it again.
  ln -- "$cached" "$stage/build/pakistan.osm.pbf"

  preprocess() {
    docker run --rm --network none --cpus 4 --memory 6g --memory-swap 6g \
      --user "$(id -u):$(id -g)" --mount "type=bind,src=$stage/build,dst=/routing" \
      "$image" "$@" || fail "OSRM preprocessing failed during $1. The verified PBF is cached for retry."
  }
  preprocess osrm-extract --threads 4 --profile /opt/car.lua /routing/pakistan.osm.pbf
  preprocess osrm-partition --threads 4 /routing/pakistan.osrm
  preprocess osrm-customize --threads 4 /routing/pakistan.osrm

  [[ -s $stage/build/pakistan.osrm.mldgr ]] ||
    fail "OSRM customization finished without a usable MLD graph."

  rm -- "$stage/build/pakistan.osm.pbf"
  printf 'source=%s\nmd5=%s\nsha256=%s\nimage=%s\nbuilt_utc=%s\n' \
    "$source_record" "$checksum" "${sha256%% *}" "$image" "$(date -u +%FT%TZ)" > "$stage/build/build-info.txt"
  mv -T -- "$stage/build" "$data/$target"
fi

# Validate the prepared release before replacing the running service. Docker owns
# the ephemeral loopback port, so this also works while port 5001 is serving traffic.
if [[ $target != "$current" ]]; then
  normalize_graph_permissions "$target"
  # Keep the container record until setup can report any startup failure.
  candidate=$(docker create --publish 127.0.0.1::5000 \
    --cpus 2 --memory 2g --memory-swap 2g --read-only --cap-drop ALL \
    --env DISABLE_ACCESS_LOGGING=1 --mount "type=bind,src=$data/$target,dst=/routing,readonly" \
    "$image" osrm-routed --algorithm mld --mmap --threads 2 --verbosity ERROR /routing/pakistan.osrm) ||
    fail "Could not create the OSRM candidate. Prepared graph retained at data/$target."
  docker start "$candidate" >/dev/null ||
    fail "Could not start the OSRM candidate. Prepared graph retained at data/$target."
  binding=$(docker port "$candidate" 5000/tcp) ||
    fail "Could not read the OSRM candidate port. Prepared graph retained at data/$target."
  [[ $binding =~ ^127\.0\.0\.1:([0-9]+)$ ]] ||
    fail "Unexpected OSRM candidate port binding: $binding."
  if ! wait_for_route "${BASH_REMATCH[1]}" 75 >/dev/null; then
    fail "The OSRM candidate failed readiness. Prepared graph retained at data/$target."
  fi
  docker stop "$candidate" >/dev/null || fail "Could not stop the OSRM candidate."
  docker rm "$candidate" >/dev/null || fail "Could not remove the OSRM candidate."
  candidate=
fi

activate "$target"
printf 'OSRM is ready at http://127.0.0.1:5001 (%s).\n' "$target"
