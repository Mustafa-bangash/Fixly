# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Warranty repair tracking

Customer and provider warranty portals link to separate claim-linked repair tracking pages. They reuse the live map/consent hook and camera/evidence form with warranty-specific transports; original booking records remain unchanged. See [Warranty repair tracking](../../docs/development/warranty-repair-tracking.md) for routes, required migrations, tests and deferred manual acceptance.

Warranty portals and tracking pages also share the participant-scoped dispute component, with server-derived eligibility and read-only provider details. Under Dispute hides lifecycle/location controls. See [Warranty dispute escalation](../../docs/development/warranty-dispute-escalation.md) for verification and deferred Admin resolution.
