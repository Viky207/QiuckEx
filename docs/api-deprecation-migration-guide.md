# API deprecation and migration guide

QuickEx client contracts are additive by default. A change is breaking when a
client written against the previous schema can fail or silently misread data:
removed endpoints, removed request or response fields, changed parameter or
property types, removed enum values, newly required request fields, or response
fields that are no longer guaranteed. See
`docs/BACKEND-CLIENT-CONTRACT-MAP.md` for the client consumers.

## Additive changes

Add new endpoints, optional request fields, response fields, enum values, or
status codes without the `needs:breaking-change` label. Regenerate
`docs/openapi.json` with:

```bash
pnpm --filter @quickex/backend run openapi:generate
```

The backend CI job posts an informational summary of added, changed, and
deprecated endpoints in the GitHub Actions job summary.

## Deprecation process

1. Mark the operation with `@ApiOperation({ deprecated: true })` or the
   property with `@ApiProperty({ deprecated: true })`, and keep the old shape
   working.
2. Add a dated entry to `docs/API-CHANGELOG.md` describing the replacement and
   the removal date (at least one release cycle away).
3. Notify the owning frontend/mobile team from the contract map and update the
   client call sites.
4. Only after clients have migrated, remove the old shape in a PR labelled
   `needs:breaking-change` that also updates `docs/API-CHANGELOG.md`.

The OpenAPI gate fails when a breaking change is detected without both the
`needs:breaking-change` label and a changelog update. Deprecations themselves
are reported but do not fail CI.
