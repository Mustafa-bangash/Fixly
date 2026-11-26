"""OSRM script regressions with stubbed Docker and HTTP. Run with Python 3."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import textwrap
import unittest


class RuntimeTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        root = Path(work.name)
        self.osrm = root / "osrm"
        self.osrm.mkdir()
        for script in Path(__file__).resolve().parent.glob("*.sh"):
            shutil.copy2(script, self.osrm)
        self.bin = root / "bin"
        self.bin.mkdir()
        self.log = root / "calls"
        self.env = dict(os.environ, PATH=f"{self.bin}:{os.environ['PATH']}", LOG=str(self.log))
        self.env.pop("OSRM_PBF", None)
        self.stub("docker", r'''
            case "$1/$2" in
              info/--format) echo linux/x86_64 ;;
              compose/config) echo 'osrm:v6.0.0@sha256:test' ;;
              compose/up)
                echo "up ${OSRM_DATASET_DIR##*/}" >> "$LOG"
                [[ -s "$OSRM_DATASET_DIR/pakistan.osrm.mldgr" ]]
                [[ $(stat -c %a "$OSRM_DATASET_DIR/pakistan.osrm.mldgr") == 644 ]]
                [[ ${OSRM_DATASET_DIR##*/} != "${FAIL_ACTIVATION:-never}" ]]
                ;;
              run/*|create/*)
                action=$1
                while [[ $1 != osrm:v6.0.0@sha256:test ]]; do
                  case $1 in
                    type=bind,src=*,dst=/routing*) mount=${1#type=bind,src=}; mount=${mount%%,dst=/routing*} ;;
                    127.0.0.1::5000) loopback=1 ;;
                  esac
                  shift
                done
                shift
                echo "$1" >> "$LOG"
                case $1 in
                  osrm-extract|osrm-partition) [[ $action == run ]] ;;
                  osrm-customize)
                    [[ $action == run ]]
                    printf graph > "$mount/pakistan.osrm.mldgr"
                    printf geometry > "$mount/pakistan.osrm.geometry"
                    chmod 700 "$mount"/pakistan.osrm*
                    ;;
                  osrm-routed)
                    [[ $action == create && ${loopback:-} == 1 ]]
                    [[ $(stat -c %a "$mount/pakistan.osrm.mldgr") == 644 ]]
                    [[ $(stat -c %a "$mount/pakistan.osrm.geometry") == 644 ]]
                    echo candidate-id
                    ;;
                  *) echo "Unsupported image executable: $1" >&2; exit 127 ;;
                esac
                ;;
              start/candidate-id)
                if [[ ${FAIL_CANDIDATE:-0} == 1 ]]; then exit 127; fi
                ;;
              port/candidate-id)
                if [[ ${FAIL_CANDIDATE:-0} == 2 ]]; then exit 1; fi
                echo 127.0.0.1:42001
                ;;
              inspect/--format)
                echo inspected >> "$LOG"
                echo 'State: exited, exit code: 126'
                ;;
              logs/candidate-id)
                echo logs >> "$LOG"
                echo 'Permission denied' >&2
                ;;
              stop/candidate-id) echo stopped >> "$LOG" ;;
              rm/candidate-id|rm/-f) echo removed >> "$LOG" ;;
              *) exit 2 ;;
            esac
        ''')
        self.stub("curl", r'''
            for arg; do
              case $arg in https://*|http://*) url=$arg ;; esac
              if [[ ${output_next:-0} == 1 ]]; then output=$arg; output_next=0; fi
              if [[ $arg == -o ]]; then output_next=1; fi
            done
            case $url in
              https://*.md5)
                echo sidecar >> "$LOG"
                printf '%s  pakistan-latest.osm.pbf\n' "$(printf '%s' "$SNAPSHOT" | md5sum | cut -d' ' -f1)" > "$output"
                ;;
              https://*)
                echo download >> "$LOG"
                printf '%s' "$SNAPSHOT" > "$output"
                ;;
              http://127.0.0.1:*)
                echo "probe ${url%%/route/*}" >> "$LOG"
                if [[ ${FAIL_HTTP:-0} == 1 ]]; then exit 7; fi
                echo '{"code":"Ok","routes":[{"geometry":{"type":"LineString"}}]}'
                ;;
              *) exit 2 ;;
            esac
        ''')
        self.stub("df", "printf 'Filesystem 1024-blocks Used Available Capacity Mounted\nmock 99999999 0 99999999 0%% /\n'")

    def stub(self, name, script):
        path = self.bin / name
        path.write_text("#!/bin/bash\nset -eu\n" + textwrap.dedent(script) + "\n")
        path.chmod(0o755)

    def script(self, *args, status=0, **settings):
        result = subprocess.run(
            args, cwd=self.osrm, env={**self.env, "SNAPSHOT": "first", **settings},
            capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(result.returncode, status, result.stdout + result.stderr)
        return result

    def calls(self):
        return self.log.read_text().splitlines()

    def current(self):
        return (self.osrm / "data/current").readlink()

    def test_cached_pbf_and_completed_graph_survive_candidate_failure(self):
        data = self.osrm / "data"
        (data / "sources").mkdir(parents=True)
        checksum = hashlib.md5(b"first").hexdigest()
        (data / "sources" / f"{checksum}.osm.pbf").write_bytes(b"first")
        result = self.script("./setup.sh", status=1, FAIL_CANDIDATE="1")
        self.assertIn("Prepared graph retained", result.stderr)
        self.assertIn("exit code: 126", result.stderr)
        self.assertIn("Permission denied", result.stderr)
        self.assertEqual(self.calls()[-3:], ["inspected", "logs", "removed"])
        graph = data / f"releases/test-{checksum}/pakistan.osrm.mldgr"
        self.assertEqual(graph.stat().st_mode & 0o777, 0o644)
        graph.chmod(0o700)
        self.assertFalse((data / "current").exists())
        self.script("./setup.sh")
        self.assertNotIn("sidecar", self.calls())
        self.assertNotIn("download", self.calls())
        self.assertEqual(self.calls().count("osrm-customize"), 1)
        self.assertIn("probe http://127.0.0.1:42001", self.calls())
        self.assertIn("probe http://127.0.0.1:5001", self.calls())
        graph.chmod(0o700)
        self.script("./setup.sh")
        self.assertEqual(graph.stat().st_mode & 0o777, 0o644)
        self.assertEqual(self.calls().count("osrm-customize"), 1)
        self.assertEqual(self.calls().count("osrm-routed"), 2)

    def test_candidate_exit_before_port_discovery_captures_diagnostics(self):
        result = self.script("./setup.sh", status=1, FAIL_CANDIDATE="2")
        self.assertIn("Could not read the OSRM candidate port", result.stderr)
        self.assertIn("exit code: 126", result.stderr)
        self.assertIn("Permission denied", result.stderr)
        self.assertEqual(self.calls()[-3:], ["inspected", "logs", "removed"])

    def test_update_failure_restores_active_release_and_rollback(self):
        self.script("./setup.sh")
        first = self.current()
        checksum = hashlib.md5(b"second").hexdigest()
        second = f"test-{checksum}"
        result = self.script("./update-data.sh", status=1, SNAPSHOT="second", FAIL_ACTIVATION=second)
        self.assertIn("Restoring", result.stderr)
        self.assertEqual(self.current(), first)
        self.assertIn(f"up {first.name}", self.calls()[-2:])
        graph = self.osrm / f"data/releases/{second}/pakistan.osrm.mldgr"
        graph.chmod(0o700)
        self.script("./update-data.sh", SNAPSHOT="second")
        self.assertEqual(graph.stat().st_mode & 0o777, 0o644)
        self.assertEqual(self.current().name, second)
        self.assertEqual(self.calls().count("osrm-customize"), 2)
        old_graph = self.osrm / "data" / first / "pakistan.osrm.mldgr"
        old_graph.chmod(0o700)
        self.script("./update-data.sh", "--rollback")
        self.assertEqual(old_graph.stat().st_mode & 0o777, 0o644)
        self.assertEqual(self.current(), first)

    def test_verify_connection_failure_skips_json_parser(self):
        self.stub("node", 'echo "node invoked" >> "$LOG"; exit 99')
        result = self.script("./verify.sh", status=1, FAIL_HTTP="1")
        self.assertIn("No valid OSRM route from http://127.0.0.1:5001", result.stderr)
        self.assertNotIn("node invoked", self.calls())

    def test_compose_uses_native_router(self):
        compose = Path(__file__).with_name("compose.yaml").read_text()
        self.assertIn('command: ["osrm-routed",', compose)
        self.assertIn('"127.0.0.1:5001:5000"', compose)
        self.assertNotIn("healthcheck:", compose)
        self.assertNotIn("probe.sh", compose)


if __name__ == "__main__":
    unittest.main()
