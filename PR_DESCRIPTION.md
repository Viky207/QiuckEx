# Frontend: wire teams RBAC, env fail-fast, live search, and recurring payments UI (#760, #761, #762, #763)

## Summary

Four frontend issues, one commit each, in sequence:

- **Teams settings (#760):** the page now calls the live teams API with the connected wallet as the requester identity. Roles come from the backend membership record, not a hardcoded user, so non-members are viewers. Invite, role change, and removal persist via the backend and reload from the server. Removing an admin needs confirmation. 403 and 409 map to stable messages.
- **Env configuration (#761):** `lib/env.ts` is the single source for the API origin. The `VITE_API_BASE_URL` reads in bootstrap config and service are removed. Production rejects missing, invalid, or localhost API URLs and invalid networks. `getQuickexApiBase()` no longer defaults to localhost. Required env vars use literal `process.env` reads so Next.js inlines them. `lib/i18n.ts.backup` is deleted.
- **Live username search (#762):** `SearchBar` queries `GET /username/search` with a 250 ms debounce and aborts superseded requests. It has keyboard navigation (arrows, Enter, Escape) and combobox/listbox ARIA with a live region. Failures show an honest error with retry. `discoveryApi` no longer substitutes `MOCK_USERS`; backend failures surface the existing discovery error state.
- **Recurring payments UI (#763):** new `/recurring` page and `recurringApi` client for the `/links/recurring` endpoints. Users can create schedules with validation, list and filter them, view next run and cycle history, pause/resume (optimistic, with rollback), and cancel (with confirmation). The page states that each cycle is a payment link the payer signs; QuickEx never auto-debits.

## Notes for reviewers

- Tests and builds were not run for this PR. `lib/env.test.ts` is new and unexecuted. The issues ask for unit tests in #760, #762, and #763, which are not yet written.
- #762 sends `query=` rather than `q=` because the backend reads `query`.
- #760 identifies the requester with `X-User-Id` set to the connected wallet key. Confirm this matches the backend's intended identity source.
- #760 does not include a "leave team" UI; the API client method exists.
- #763 is not linked from the dashboard or nav yet.
- `getQuickexApiBase()` now returns an empty origin when production config is unusable, so requests become relative paths. `EnvGuard` should catch this first.

Closes #760
Closes #761
Closes #762
Closes #763
