## Ticket
KAN-<n>: <title>

## Summary
What changed and why, in 2-5 lines.

## Acceptance criteria -> tests
Every AC from the ticket, AC-S included. One row each.

| AC | Test (class#method, or file > test name) |
|---|---|
| AC-1 | |
| AC-S | |

## Verification
- CI run on the head commit: <link or run id>. Anything that needs containers is proven by CI, never by a local run.
- Evals (LLM tickets): metrics against the ticket's thresholds and the eval-set size - or "not an LLM ticket".

## Checklist
- [ ] Scope: nothing from the ticket's Out of scope list is in this diff
- [ ] Tenant data: every new or changed query filters by user_id from the JWT, with a cross-user test (or: no tenant data touched)
- [ ] Endpoint changes are in `api/openapi.yaml` in this PR (or: no endpoint changes)
- [ ] Flyway: new migrations only, no applied migration edited (or: no schema changes)
- [ ] Every LLM call is logged to `llm_calls`; prompts live in versioned resource files (or: no LLM calls)
- [ ] UI matches the ticket's canvas and `design/DESIGN-SYSTEM.md` (or: no UI)

## Open questions / deviations
Anything the reviewer or the owner must rule on. "None" if none.
