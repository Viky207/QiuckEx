# API Changelog

This file records every intentional change to the public HTTP API described by
`docs/openapi.json` and the runtime Swagger docs (`GET /docs`).

The backend CI OpenAPI gate compares the spec generated from a pull request
against the spec on the base branch. Removals, type changes, narrowed enums,
newly required request fields, and removed response guarantees are treated as
breaking. Pull requests with breaking changes must:

1. carry the `needs:breaking-change` label; and
2. update this file with an entry that names the affected endpoint(s), the
   migration path, and the client owners notified.

Purely additive changes do not need the label, but should still add a changelog
entry when clients are expected to adopt the new field or endpoint.

## Entry format

```markdown
## YYYY-MM-DD — Short title

- Change: `METHOD /path` — what changed
- Impact: additive | breaking (deprecation window ends YYYY-MM-DD)
- Migration: what clients should do
- Clients: frontend | mobile | third-party
```

## Entries

## 2026-12-19 — OpenAPI contract gate

- Change: CI — generated OpenAPI specs are diffed against the base branch in
  `.github/workflows/backend.yml`
- Impact: additive (no API contract changes)
- Migration: regenerate the checked-in spec with
  `pnpm --filter @quickex/backend run openapi:generate` whenever routes or DTOs
  change
- Clients: none
