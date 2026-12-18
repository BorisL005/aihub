# AI Hub

Personal tracker app (receipts, workouts, car maintenance) built by AI agents under one human owner. Monorepo.

## Read first
- `ARCHITECTURE.md` - frozen decisions with rationale. Do not re-litigate them; escalate gaps to the owner instead.
- Relevant skill in `.claude/skills/` before touching its area (Java -> spring-conventions).

## Layout
- `backend/` - Java 21, Spring Boot 4.1, jOOQ, Flyway, Spring AI 2.0 (Maven)
- `mobile/` - Expo app (TypeScript)
- `api/openapi.yaml` - the client-backend contract; TS client is generated from it. An endpoint not in the spec does not exist.
- `design/` - DESIGN-SYSTEM.md (owner-set §Aesthetic direction is binding) + per-ticket canvas sources
- `deploy/` - docker-compose.yml, cloud-init, Caddyfile (the entire IaC)
- `evals/` - extraction eval sets and agent behavior scenarios
- `.claude/agents/` - po, designer, dev, reviewer, qa (dev covers mobile & backend; it runs in the main session via /implement and /fix-findings, or as a subagent inside a workflow)

## Branch & PR flow (gitflow, simplified)
- Two protected branches: `develop` (integration, default) and `master` (production). PR-only, no direct pushes.
- Feature branches: `KAN-<n>-short-slug`, from `develop`, PR back into `develop`, squash merge.
- Release: a PR `develop -> master` (merge commit, not squash), opened by the owner. On merge CI tags `vX.Y` and runs the prod deploy job, which waits on the gated `production` environment.
- Hotfix: branch from `master`, PR into `master`; **immediately after merging, back-merge `master -> develop`** - skipping this silently reverts the hotfix on the next release. Never skip.
- Environments: every merge to `develop` auto-deploys to staging; `master` is production. Expo channels: `preview` -> staging URL, `production` -> prod.
- Pipeline per PR: dev agent opens PR (`.github/pull_request_template.md` fully filled) and gets CI green -> reviewer agent with a CLEAN context (fresh session or fresh subagent that authored none of the code) posts verdict -> dev agent fixes findings, at most 3 review rounds, then the deadlock is the owner's -> qa agent executes and posts report -> human owner approves and merges.
- QA may modify test paths only (`backend/src/test`, `mobile/**/__tests__`, `e2e`, `evals`). Reviewer modifies nothing.

## Standing rules (apply to every change)
1. Tenant isolation lives in code only (no RLS): every query on tenant data filters by user_id from the JWT, with a test proving cross-user access fails. See spring-conventions.
2. Jira ticket (KAN-*) is the sole context carrier between agents. Work from the ticket; write results back to it.
3. Any endpoint change updates `api/openapi.yaml` in the same PR.
4. Every LLM call is logged to llm_calls; prompts live in versioned resource files, never string literals.
5. Human owner gates: PR approval and the production deploy environment. Never merge or deploy without them.

## Commands
- Backend: `cd backend && ./mvnw test` (unit tests, no containers); `cd backend && ./mvnw verify` (full suite, Testcontainers needs Docker running - the dev role leaves this to CI, see `.claude/agents/dev.md`)
- Mobile: `cd mobile && npx expo start`; checks: `cd mobile && npm run typecheck && npm test`
- Board: `/po-sync`; new ticket: `/new-ticket <idea>`; design: `/design-ticket KAN-n`; implement: `/implement KAN-n`; fix review/QA findings: `/fix-findings <pr>`; review: `/review <pr>`; QA: `/qa <pr>`

## Known environment quirks
- On this workstation, plain `npm install`/`npm ci` in `mobile/` hangs or times out: DNS resolves `registry.npmjs.org` to IPv6-only addresses and IPv6 to it resets immediately here. Fix: prefix with `NODE_OPTIONS=--dns-result-order=ipv4first` (e.g. `NODE_OPTIONS=--dns-result-order=ipv4first npm ci`). Not an npm registry flakiness issue - don't just retry.
