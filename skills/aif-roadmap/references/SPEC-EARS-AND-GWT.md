# EARS Requirements and Given/When/Then Acceptance Criteria

Use this reference when formalizing requirements in `<NN>-<context>.md` and auditing specifications in `/aif-roadmap ultra check` or `/aif-roadmap ultra update`.

## 1. Stable Requirement & AC Identifiers

Every product capability, normative rule, and acceptance criterion must have a project-unique, immutable ID:

- `SPEC-<CTX>-CAP-NNN` — Product capability in scope triage (`Layer 3` and `Master Scope Register`), carrying `[MVP]`, `[Backlog + extension point]`, `[Backlog]`, or `[Out of Scope]`
- `SPEC-<CTX>-REQ-NNN` — Functional behavioral requirement (EARS)
- `SPEC-<CTX>-INV-NNN` — Domain invariant or state-machine constraint (always holds)
- `SPEC-<CTX>-NFR-NNN` — Context-specific non-functional requirement
- `SPEC-APP-<KIND>-NNN` — Cross-cutting requirement in `00-overview.md`; `APP` is the whole-application context and `NFR` is the baseline kind (e.g., `SPEC-APP-NFR-001`, `SPEC-APP-INV-001`). APP requirements are global: every bounded context must follow them unless that context states an explicit override. The APP context owns its own ACs (`SPEC-APP-AC-NNN`) in the overview Acceptance Criteria table.
- `SPEC-<CTX>-EXT-NNN` — `[Backlog + extension point]` contract **exclusively** (stub/port/event/column reserved in MVP; never used for `[MVP]`, `[Backlog]`, or `[Out of Scope]` capabilities)
- `SPEC-<CTX>-AC-NNN` — Verifiable Acceptance Criterion (`Given / When / Then`)

Rules:
- Use concise uppercase ASCII context codes (`APP`, `AUTH`, `BILLING`, `ORDERS`, `CATALOG`) and keep topic segments (e.g. `SEC`, `PAGE`, `RATE`) uppercase ASCII. `APP` is reserved for whole-application requirements and must never be declared as a bounded context.
- A context that departs from a global APP requirement lists it in `overrides:` frontmatter (e.g. `overrides: [SPEC-APP-NFR-001]`) for a full override: the override applies to that context only, every other context keeps following the global rule, and the pinned plan records the overridden IDs. A partial override needs no frontmatter: a context AC that verifies the global requirement narrows or extends it while the global requirement stays in force.
- Mark reference-only appendices (coverage, trace matrices, ID lists) with `<!-- aif:section:references -->` so their IDs are never treated as declarations, regardless of heading language.
- Never renumber or reuse deleted IDs. If a requirement or capability is removed, mark it `Deprecated` / `Superseded` in the changelog and keep IDs monotonic.
- Every `SPEC-<CTX>-CAP-NNN` tagged `[MVP]` MUST link explicitly via `Linked Reqs` to at least one `REQ`/`INV`/`NFR` and at least one `AC`.
- Every `SPEC-<CTX>-CAP-NNN` tagged `[Backlog + extension point]` MUST link explicitly via `Linked Reqs` to a `SPEC-<CTX>-EXT-NNN` contract and an `Extension-Contract` `AC`.
- In `## Spec Context` and traceability tables, list explicit `SPEC-*` IDs rather than compressed ranges (e.g., `SPEC-AUTH-REQ-001, SPEC-AUTH-REQ-002` instead of `SPEC-AUTH-REQ-001..005`), because deprecated gaps make ranges ambiguous.

## 2. EARS Notation (Easy Approach to Requirements Syntax)

Every behavioral requirement MUST follow one of the five EARS patterns. Keep the EARS keywords uppercase (`THE SYSTEM SHALL`, `WHEN`, `IF`, `THEN`, `WHILE`, `WHERE`) regardless of `language.artifacts` so parsers and reviewers recognize obligation levels unambiguously:

1. **Ubiquitous (always active):**
   `THE SYSTEM SHALL <system response>.`
   *Example:* `THE SYSTEM SHALL enforce a maximum page limit of 100 items on GET /api/orders.`
2. **Event-driven (triggered by action/event):**
   `WHEN <trigger event>, THE SYSTEM SHALL <system response>.`
   *Example:* `WHEN a user submits a duplicate idempotency key within 24 hours, THE SYSTEM SHALL return the original stored response without creating a second order.`
3. **Unwanted behavior / Conditional exception:**
   `IF <unwanted condition or error state>, THEN THE SYSTEM SHALL <system response>.`
   *Example:* `IF an order is in state Cancelled or Completed, THEN THE SYSTEM SHALL reject transition requests to Paid with error code ORDER_INVALID_TRANSITION (HTTP 409).`
4. **State-driven (while in a specific state):**
   `WHILE <system/entity state>, THE SYSTEM SHALL <system response>.`
   *Example:* `WHILE an account is in status Suspended, THE SYSTEM SHALL reject write mutations while permitting read-only billing history access.`
5. **Optional feature / Preset-scoped:**
   `WHERE <preset, role, or feature flag applies>, THE SYSTEM SHALL <system response>.`
   *Example:* `WHERE the Team preset is active, THE SYSTEM SHALL require workspace_id scope on every project query.`

### Anti-Vagueness Rules (Mandatory Check)
Reject and rewrite any requirement containing unmeasurable words without concrete criteria:
- Forbidden alone: *"fast", "quickly", "correctly", "properly", "securely", "user-friendly", "as needed", "handle errors", "etc."*.
- Replace with exact observables: HTTP/domain status, error code, exact bound/limit, state transition, emitted event, or persisted field.
- Preserve RFC 2119 obligation clarity: `SHALL` = mandatory; never mix mandatory rules with optional hints in the same ID.

## 3. Acceptance Criteria (`Given / When / Then`)

Every `SPEC-<CTX>-AC-NNN` links back to one or more `REQ`/`INV`/`NFR`/`EXT` IDs and specifies:

- **Linked IDs:** e.g., `SPEC-ORDERS-REQ-004, SPEC-ORDERS-INV-002`
- **Category:** `Positive` | `Negative` | `Boundary` | `Concurrency` | `Security` | `Extension-Contract`
- **Scenario:**
  - **Given** `<exact preconditions, state, user role, seed data>`
  - **When** `<exact action, API call, UI step, or concurrent trigger>`
  - **Then** `<exact observable outcome: status, response shape, DB state, side effects, UI message>`
- **Verification Method:** `unit` | `integration` | `e2e` | `qa-manual` | `qa-agent` | `security-audit` | `static`

Ensure every context covers:
1. All `[MVP]` happy paths (`Positive`);
2. Forbidden state transitions, auth/ownership rejections, and validation errors (`Negative`);
3. Pagination bounds (`limit=0`, `limit>max`, empty list), min/max field lengths, empty states (`Boundary`);
4. Parallel/duplicate requests where applicable (`Concurrency`);
5. Contract check for any `[Backlog + extension point]` stub (`Extension-Contract`).
