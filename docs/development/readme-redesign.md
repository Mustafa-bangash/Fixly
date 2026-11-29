# README redesign

The [root README](../../README.md) now introduces Fixly's bidding model, documents the customer and provider marketplace, and separates the implemented Admin API from the mock Admin browser app. The architecture and lifecycle diagrams cover REST, Socket.IO, PostgreSQL access, media delivery, OSRM routing and the development journey preview.

The setup guide covers independent dependency installs, local PostgreSQL, environment placeholders, Prisma migrations and seeds, optional Admin API provisioning, optional OSRM and HTTPS testing from a phone. Stack versions come from the three lockfiles, with runtime prerequisites and the pinned OSRM image identified separately. React Native and Expo are listed as planned. Team and academic attribution is reserved for verified details.

## Verification

- Read the root branch reference directly from `.git/HEAD` and confirmed `docs/readme-redesign`.
- Cross-checked the repository tree, dependency versions, environment variable names, scripts and ports against package manifests, lockfiles, Vite configuration and environment examples.
- Checked both diagrams against the route mounts, Prisma schema, Admin database configuration, journey gates, image services and OSRM Compose setup.
- Checked relative paths and heading anchors, Markdown fences and tables, and Bash syntax in documented command blocks. The setup checks did not provision a database, run deployments or contact configured services.
- Ran Prisma validation with a placeholder connection URL and the client HTTPS-mode configuration test. Both passed.
- Recorded the maintainer's physical Android confirmation for before-repair inline capture, preview persistence and successful **Start Job**. After-repair evidence and review camera acceptance remain pending. [Evidence form state and acceptance](evidence-form-state-fix.md)

Changes are documentation-only. No Git commands were run.
