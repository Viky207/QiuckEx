# Note to maintainers: mobile contract registry path (#782)

On current `main`, `app/mobile/services/contract-registry.ts` already requests
`<backendUrl>/contracts/registry` (no `/api` prefix) and already implements
`If-None-Match`/`304` handling and stale-cache fallback; `payment-confirmation.tsx`
only passes a base URL through `useContractRegistry`. Mismatch #1 in
`CAPABILITY-MAP.md` / `BACKEND-CLIENT-CONTRACT-MAP.md` therefore looks stale and
can be closed once a maintainer confirms against a real backend (not verified here).

What this change adds: `services/contract-schema-compat.ts` fail-closed
`schemaCompatibility` check (client schema `1.0.0`), wired into
`useContractRegistry` so incompatible/corrupt ranges yield the existing
`incompatible` status with an upgrade-required message, plus unit tests
(URL, 503 stale fallback, range boundaries). The CAPABILITY-MAP rows were left
untouched to avoid conflicts with other open PRs.
