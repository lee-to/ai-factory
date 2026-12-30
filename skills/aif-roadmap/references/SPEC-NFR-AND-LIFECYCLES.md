# Proactive Hidden Requirements, Lifecycles, and Cross-Cutting NFRs

Use this checklist during `/aif-roadmap ultra init`, `/aif-roadmap ultra context <slug>`, and `/aif-roadmap ultra check` to surface requirements that are commonly missed until late review or production incidents.

## 1. Entity Lifecycles & State Machines

For every stateful entity in a context, explicitly specify:
1. **Enumerated States:** Every valid state name (no implicit "other" states).
2. **Allowed Transitions:** `From State → To State | Trigger | Precondition / Guard | Side Effects | Emitted Event`.
3. **Explicitly Forbidden Transitions:** Transitions that MUST fail (e.g., `Completed → Draft`, `Cancelled → Paid`) and the expected error code/outcome (`409 Conflict`, domain error).
4. **Initial & Terminal States:** Exact entry state on creation and whether terminal states are truly immutable.

## 2. Deletion, Archiving, and Snapshot Policies

Never leave deletion implicit. For every primary entity specify:
- **Deletion mode:** `hard delete` vs `soft delete` (`deleted_at`) vs `archive` (`status = archived`) vs `forbidden` (immutable ledger/audit).
- **Referential impact:** What happens to child records and cross-context references (cascade, restrict with error, anonymize PII, or keep historical snapshot).
- **Snapshot rules:** Which fields must be copied as an immutable snapshot at a business milestone (e.g., invoice line items, price at order time, active policy/spec version at approval) so later edits to master data do not retroactively alter history.
- **Uniqueness & re-creation:** Can a deleted/archived identifier (email, slug, SKU) be reused? How do unique constraints interact with soft-delete?

## 3. Concurrency, Race Conditions, and Idempotency

Probe every state-changing or resource-allocating flow:
- **Concurrent updates:** Optimistic locking (`version` / `updated_at` check returning `409`), pessimistic row lock (`SELECT ... FOR UPDATE`), or atomic conditional update.
- **Double-submit / retries:** Idempotency keys for creation, payments, webhooks, and external callbacks; safe deduplication window.
- **Quota / inventory / balance checks:** Enforce atomic decrement or constraint inside the same transaction (no check-then-act TOCTOU gap).
- **Background jobs / webhooks:** Out-of-order delivery, duplicate delivery, partial failure recovery, dead-letter handling.

## 4. Cross-Cutting NFR Checklist (`00-overview.md` + Context Overrides)

Verify every category below and record either concrete numbers/rules or an explicit `N/A — <reason>` (never leave blank):

| Category | Concrete Decisions Required |
|---|---|
| **Authentication & Sessions** | Auth mechanism (session cookie / JWT / API key / OAuth), token/session TTL (idle + absolute), refresh/revocation rules, password policy, MFA if any. |
| **Authorization & Tenancy** | Role/permission matrix, ownership checks (IDOR prevention on every resource endpoint), tenant isolation boundary. |
| **Security & Input Hygiene** | Schema validation at every trust boundary, file upload limits (MIME/extension allowlist, max bytes, storage isolation), XSS/CSRF/SQLi rules, **secret/PII redaction in logs and client-safe errors** (never expose stack traces or internal errors to UI). **Early Security Gate rule:** mark contexts introducing user input, forms, uploads, or auth for immediate `/aif-security-checklist` execution on their first delivery milestone. |
| **Rate Limiting & Abuse Protection** | Per-IP / per-user / per-key limits on auth, mutations, expensive queries, and public endpoints; `429` response behavior and retry-after. |
| **Pagination & List Limits (ALL Lists)** | **Mandatory for every list/search/export endpoint and UI table:** default page size, hard maximum `limit` (e.g. default `20`, max `100`), pagination style (cursor vs offset), deterministic default sort order (with tie-breaker like `id`), empty-list behavior. Unbounded `SELECT *` / unpaginated lists are forbidden unless explicitly capped with a documented static bound. |
| **Validation & Limits** | String min/max lengths, numeric bounds/precision (e.g., integer minor units for money, never float), timezone/UTC storage, charset/normalization. |
| **Observability & Audit** | Structured logging levels, correlation/request IDs, immutable audit log requirements for sensitive actions (who, what, when, before/after). |
| **Availability, Performance & Quotas** | Latency/timeout budgets for sync operations, external API timeouts/circuit breakers, retry backoff policy, max payload/batch sizes. |
