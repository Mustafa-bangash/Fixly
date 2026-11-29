# Fixly OSRM

This Compose project runs OSRM for Fixly’s existing live booking routes. It serves the car profile over Multi-Level Dijkstra (MLD) and binds to `127.0.0.1:5001`. Fixly’s backend continues to authorize requests and send only coordinates to OSRM. If the router is down, live location sharing continues and road routes and ETA are unavailable.

## Requirements and data source

- Use Linux with Bash, standard Linux utilities including `flock`, `curl`, Docker Engine, and Docker Compose v2. The image is Project OSRM’s stable **v6.0.0**, pinned to its registry index digest. The publisher lists Linux amd64 and arm64 builds. [Release](https://github.com/Project-OSRM/osrm-backend/releases/tag/v6.0.0) · [Container manifest](https://github.com/Project-OSRM/osrm-backend/pkgs/container/osrm-backend/399470569?tag=v6.0.0)
- Geofabrik lists the OpenStreetMap Pakistan PBF at about **151 MB** and offers no separate Islamabad–Rawalpindi extract on that page. The Pakistan extract covers both cities and surrounding connecting roads without cutting the graph at a city boundary. For new downloads, the scripts fetch the HTTPS checksum sidecar first, cap the PBF at 512 MiB, verify Geofabrik’s MD5, and record SHA-256 and the image reference in each release’s `build-info.txt`. [Geofabrik Pakistan downloads and data license](https://download.geofabrik.de/asia/pakistan.html)
- Keep **at least 8 GiB free** on the data filesystem before building, plus Docker image space on Docker’s filesystem. This is a planning allowance for staging and intermediate files. Builds are limited to **4 CPUs, 4 threads and 6 GiB RAM with no extra swap**. Serving and candidate checks each have a 2 CPU / 2 GiB limit. Allow roughly 10 GiB for simultaneous Fixly OSRM containers and extra memory for the host and other applications. Build duration and peak disk/memory usage still need measurement on the target host.
- Keep the checkout and `data/` on a local Linux filesystem that supports symlinks, hard links and advisory locks. To use another disk, mount it at `infrastructure/osrm/data` before setup.

## First run and day-to-day use

From the repository root:

```sh
cd infrastructure/osrm
docker info
docker compose config --quiet
docker buildx imagetools inspect "$(docker compose config --images)"
ss -ltn 'sport = :5001'
./setup.sh
docker compose ps
```

The manifest command requires Docker’s Buildx plugin. Check for a `linux/amd64` manifest on the target Ubuntu host. The port check should show no listener before first setup. Setup runs `osrm-extract` using `/opt/car.lua`, then `osrm-partition` and `osrm-customize`. It saves the completed graph and runs `osrm-routed` directly in a temporary container using an ephemeral loopback port. Host-side `curl` checks the real public-points route before activation and again on port 5001 after Compose starts the service. Before either router starts, setup sets every regular `pakistan.osrm*` file in the selected release to mode `0644`. This lets the capability-restricted router read graphs generated with mode `0700`. The pinned image runs only native OSRM commands. [OSRM v6.0.0 image build](https://github.com/Project-OSRM/osrm-backend/blob/v6.0.0/docker/Dockerfile-debian)

Set the existing variable in `Backend/.env` and restart the backend through its usual launch command:

```dotenv
BOOKING_OSRM_URL=http://127.0.0.1:5001
```

- Start or resume with `./setup.sh`. Once a release is active, this uses the prepared graph without contacting Geofabrik or preprocessing.
- Stop with `docker compose stop osrm`. The graph remains on disk.
- Restart with `docker compose restart osrm`. The existing container definition references a prepared release. Only the OSRM router starts when the container restarts. The restart policy also restores the service after daemon restarts unless it was explicitly stopped.
- Check route readiness with `./verify.sh`. Use `docker compose ps` for container state and `docker compose logs --tail=100 osrm` for startup diagnostics. Route readiness runs on the host. Docker’s restart policy applies when the process exits.

## Verify a real route and restart

With the Node.js runtime already used by Fixly, run from `infrastructure/osrm`. The route connects roads near Pakistan Monument in Islamabad and the Press Club in Rawalpindi. The script checks positive distance and estimated duration, bounded snapping and valid GeoJSON coordinates. It prints metrics calculated by the local graph. [Pakistan Monument on OpenStreetMap](https://www.openstreetmap.org/node/4662888047) · [Punjab Information Technology Board Rawalpindi site coordinates](https://pitb.gov.pk/system/files/PQ-SC-RWP-03OCT23.pdf)

```sh
./verify.sh --restart
```

Run `./verify.sh` for a route check without restarting the service. If the endpoint is unreachable or returns no usable route, the script reports the loopback endpoint and exits before invoking the JSON validator.

## Data updates and rollback

```sh
./update-data.sh
./update-data.sh --rollback
```

Run the update when you want newer roads. The update compares the current upstream checksum and reuses a matching prepared graph. The build lock serializes setup, update and rollback. A checked PBF is cached for build retries. Completed graphs are retained even when candidate startup, candidate readiness or activation fails. Permission repair also applies to cached releases, the active release and rollbacks. It changes file modes in place without rebuilding graph data. On failure, setup prints the candidate’s logs and container exit status before removing that candidate. During first-time recovery, plain `./setup.sh` tries the newest completed graph for the pinned image, then the newest checksum-verified cached PBF, before reaching out to Geofabrik. With an active release, retry a failed update with `./update-data.sh` or the same dated snapshot override. During a new build the serving graph remains in use. After the candidate passes, Compose recreates the service with the candidate’s immutable directory mounted read-only. Expect a brief routing interruption at cutover. If readiness fails during cutover, the script attempts to restart the former release. The `data/current` pointer moves only after the new router passes the host route probe, and `data/previous` records the prior release for rollback. After an interrupted cutover, run `./setup.sh` to reconcile to the recorded active release.

To start from a specific dated Geofabrik snapshot, use `OSRM_PBF=pakistan-YYMMDD.osm.pbf ./update-data.sh` with a filename listed by Geofabrik. With no active release the same override works with `./setup.sh`. Retain the verified PBF and build metadata for reproducibility because Geofabrik can expire older snapshots. Data and temporary artifacts live under ignored `data/`. Builds keep older release directories and cached PBFs. Review disk use periodically and retire archived data only after confirming the active and previous release, their source files and backups.

## Team onboarding and deployment

- **Linux development** uses the commands above. **Windows development** uses Docker Desktop in Linux container mode with WSL 2 integration enabled for the team member’s distro. Place the checkout in the distro’s Linux filesystem, such as `~/projects/Fixly`, and run both setup and the backend inside that distro. Keep script files in LF format and allow enough WSL memory and disk for preprocessing. [Docker Desktop WSL 2 setup](https://docs.docker.com/desktop/features/wsl/)
- **Shared development** can run Fixly’s backend and OSRM on the same private development server. Set the server backend’s `BOOKING_OSRM_URL` to the loopback URL. A developer running a local backend can use an authorized SSH tunnel and keep the same URL: `ssh -N -L 127.0.0.1:5001:127.0.0.1:5001 user@dev-host`. Keep port 5001 local on each machine.
- **Production** can run one centrally managed OSRM service with persistent storage. Co-locate it with the backend when practical. For separate hosts or multiple backend nodes, put a private TLS reverse proxy on the router host, forward to its loopback OSRM port and restrict ingress to authorized backend hosts using private networking and firewall rules. Set each backend’s `BOOKING_OSRM_URL` to that private HTTPS origin. Disable request-path access logs in the proxy and OSRM because route URLs carry coordinates. Monitor health, data age and disk space. Back up the selected releases, source data and metadata, and verify the route after rollout. Plan image upgrades as separate deployments with fresh graphs and retain the old image and graph pair for version rollback.

## Troubleshooting and limitations

| Symptom | Check |
| --- | --- |
| Docker permission denied | Run the scripts in a host shell with existing Docker access. On WSL, check integration for the current distro. |
| Bind error on 5001 | Check `ss -ltn 'sport = :5001'` and `docker compose ps` for the listener. |
| Source checksum mismatch | Retry after Geofabrik finishes publishing the PBF and sidecar. A dated snapshot can avoid the moving latest URL. |
| Build exits or reports low disk | Check free space on the data and Docker filesystems. Exit 137 can indicate the memory limit or a host OOM. Check host and Docker Desktop memory availability before retrying. |
| Candidate reports `Permission denied` for a graph file | Rerun `./setup.sh` to repair the selected graph in place. Check file ownership if the host cannot apply mode `0644`. |
| Route readiness fails | Inspect `docker compose ps` and `docker compose logs --tail=100 osrm`. Verify the mounted release is intact and was built for the pinned image. After a regression, use rollback. |
| Booking shows position without ETA | Check the backend URL and the router probe first. A stale or inaccurate fix, missing destination pin or lack of a matching road can also leave the ETA unavailable. |

The car profile estimates travel duration from mapped roads and speeds. Live traffic and temporary closures are unavailable unless reflected in source data. Routes outside the Pakistan extract or across its boundary may be unavailable. OpenStreetMap attribution and ODbL terms apply. [OpenStreetMap copyright and license](https://www.openstreetmap.org/copyright)

## Recover from the earlier Bash error

The old candidate ran `bash -euc` in the image after preprocessing, and its cleanup deleted the staged graph when Bash exited with code 127. The old Compose health check also used `timeout` and Bash inside the image. Run `./setup.sh` again. If the old cleanup removed the graph, setup rebuilds once from the cached PBF. If a completed release is already on disk, setup reuses it. Then run `./verify.sh --restart`. If a diagnostic container is using port 5001, remove it manually before starting the Compose service.

## Verification status

The host confirmed preprocessing and a diagnostic route after changing graph files to mode `0644`. With the 2 GiB limit, read-only mounts and all capabilities dropped, OSRM returned `Ok`, **19,715.3 m** and **1,285.9 s**. The permanent fix passed Compose validation, Bash syntax checks and the Docker/HTTP-stubbed suite, including mode normalization, graph reuse, rollback and diagnostics before removal. Run the suite with `python3 infrastructure/osrm/test-runtime.py` from the repository root. The implementation sandbox denied Docker socket access, so starting the permanent Compose service and verifying its restart remain host steps.
