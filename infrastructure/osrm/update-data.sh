#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  '') action=update ;;
  --rollback) action=rollback ;;
  *) printf 'Usage: %s [--rollback]\n' "$0" >&2; exit 2 ;;
esac
[[ $# -le 1 ]] || exit 2
exec "$(dirname -- "${BASH_SOURCE[0]}")/setup.sh" "$action"
