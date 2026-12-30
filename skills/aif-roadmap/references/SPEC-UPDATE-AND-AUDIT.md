# Controlled Spec Update and Consistency Audit

Use this reference for `/aif-roadmap [ultra] update [<target>]`, `/aif-roadmap [ultra] supersede <target>`, `/aif-roadmap [ultra] promote`, `/aif-roadmap [ultra] accept [<target>]`, `/aif-roadmap [ultra] roadmap-sync`, `/aif-roadmap spec-check` (`audit`, `ultra check`), and `/aif-roadmap [ultra] status`.

## 1. Controlled Update Protocol (`update`)

Specification changes mid-project must never silently invalidate active work. Follow these steps strictly:

1. **Locate and Read Full Spec Scope:**
   - Read `<paths.specs>/00-overview.md` and all `<NN>-*.md` context files.
   - Read `paths.roadmap` (if present) and scan active plans (`paths.plan`, `paths.plans/*.md`, `paths.plans/*/index.md`) in read-only mode to find any `## Spec Context` or `SPEC-*` IDs affected by the change.
2. **Impact & Domino Analysis:**
   - Classify the requested change and its downstream impact (never blindly invalidate an entire active plan on `spec-drift`; re-evaluate only the affected `SPEC-*` IDs and tasks):
     - **Clarification (non-breaking):** resolves ambiguity without changing existing `accepted` behavior (no task replanning required);
     - **Behavioral change / Extension promotion:** alters an existing `REQ`/`INV`/`NFR`, state transition, data model, or moves an item between `[Out of Scope]` / `[Backlog]` / `[MVP]` (re-evaluate affected tasks, architecture/interfaces, and tests);
     - **Superseding change:** replaces an earlier rule (`status: superseded` with valid `supersedes` target and explicit changelog deprecation; audit active tasks and implemented code against the replacement).
   - **Dependency-closure check:** across `update`, adding/modifying a bounded context, and `supersede` (as well as `promote`), verify no `accepted` capability or context depends on an unpromoted `[Backlog]` capability or `superseded` context without an explicit migration path.
   - Check every sibling context for domino effects (shared entities, events, deletion rules, NFR overrides).
   - Check `paths.roadmap` milestones and every active plan referencing the affected files/IDs.
3. **Explicit User Confirmation & Lifecycle Approval (Mandatory):**
   - Present a concise Impact Summary:
     - Modified spec files and `SPEC-*` IDs;
     - Domino impacts on sibling contexts;
     - Affected milestones in `paths.roadmap` (if any);
     - Active plans whose `## Spec Context` SHA256 will drift (`WARN [spec-drift]`).
   - Ask for explicit confirmation before writing. Specification completeness (`Open Questions` empty and checks passing) is distinct from user approval: never transition `draft → accepted` without explicit user/owner confirmation, and record the confirming role/session in `Spec Changelog`. In `HANDOFF_MODE=1` or non-interactive runs, do **NOT** execute spec mutations — return the proposed impact as a blocker for human/spec-team decision. With `--dry-run`, stop after the Impact Summary and write nothing.
4. **Apply Update Atomically (Staging & Recovery):**
   - Prepare and validate all modified contents first (`<NN>-<context>.md`, `00-overview.md`, and `paths.roadmap` if affected), checking ID uniqueness and cross-context consistency before writing.
   - Read existing `paths.roadmap` before editing it so `[x]` milestones and `## Completed` history are never lost.
   - Bump `version` and `updated` on **every** modified `<NN>-<context>.md` as well as `00-overview.md` (Glossary, Domino table, Scope Register, `affects` links when contexts are added or superseded, `version` bump, `updated` date, `Spec Changelog`).
   - Write the coherent set (`<NN>-*.md` → `00-overview.md` → `paths.roadmap`) and re-run `spec-check` (`ai-factory spec check` if available). If a partial write error occurs midway, restore prior file contents from the pre-edit snapshot or STOP with the exact list of written vs unwritten files.
   - Do **NOT** edit `paths.plan` or `paths.plans/*` from `/aif-roadmap`. Output the exact follow-up commands (`/aif-improve` or `/aif-plan` rebase) for affected active plans.

## 1.1 Interactive Backlog Promotion (`promote`)

When running `/aif-roadmap [ultra] promote` (or `update` with no `<target>` when backlog items exist):

1. **Collect Backlog Inventory:** Scan `00-overview.md` (`Master Scope Register`) and all `<NN>-*.md` files for items tagged `[Backlog + extension point]` or `[Backlog]`. If none exist, report that no promotable backlog items remain and stop (if invoked via `update` without `<target>`, ask which `<target>` (`overview` or `<slug>`) to update via Mode U3).
2. **Select Next Wave & Check Dependency Closure:** Display items grouped by context, showing their `CAP` / `EXT` IDs and cross-context dependencies. Let the user pick which items to promote via `AskUserQuestion` (multi-select when supported, or numbered selection). **Dependency-closure rule:** do NOT promote a capability if any required `depends_on` capability or context remains unpromoted in `[Backlog]` — detect the missing dependencies and ask the user to (a) include them in the same wave, (b) anchor on an existing active contract, or (c) skip that item. In `HANDOFF_MODE=1`, stop and return the candidate list instead of choosing scope autonomously.
3. **Promote & Complete Contracts:** Run Steps 2–4 of the Controlled Update Protocol (`update`) for the selected items (with `--dry-run`, stop after presenting the promotion wave, dependency closure, and planned writes):
   - Promote chosen items to `[MVP]` (active delivery wave) and assign `Target Milestone` in `00-overview.md`;
   - Replace/expand reserved extension-point stubs with complete EARS `REQ`/`INV`/`NFR` rules and `Given / When / Then` `AC` criteria in each affected `<NN>-<context>.md`, updating `Linked Reqs`;
   - Bump `version` and `updated` on every modified `<NN>-<context>.md` and `00-overview.md` (`version`, `updated`, `Spec Changelog`), and add/order the new `- [ ]` milestones in `paths.roadmap` (`ROADMAP.md`) while keeping completed `[x]` milestones and `## Completed` intact.

## 1.2 Lifecycle Acceptance (`accept`)

Completeness is not approval. Transition `draft → accepted` only with an explicit human/owner decision:

1. **Resolve the target:** `overview` (`00-overview.md`), a context slug / `<NN>-<slug>.md`, a `SPEC-*` ID (resolve it to its owning file), or `all` (overview + every active context). Ask when omitted.
2. **Preflight:** the target must be `draft` (report and stop if already `accepted`; refuse `superseded`). Run `ai-factory spec check` (or the Mode U4 manual audit) and list remaining `Open Questions`, blocking `FAIL`s, and `WARN`s for the target.
3. **Gate:** do not accept with blocking findings or open questions unless the user explicitly overrides with a documented rationale.
4. **Propose:** show the exact transition(s), files, `version` bump, and `Spec Changelog` row (author/session, date, rationale). Ask for explicit confirmation.
5. **Apply atomically:** set `status: accepted`, bump `version` and `updated`, append the changelog row, and update the `00-overview.md` Bounded Contexts Map status for accepted contexts. Do not reorder milestones or change scope here. `status` participates in the normalized hash, so report affected pinned plans (`WARN [spec-drift]`) and recommend re-pinning them.
6. **Non-interactive:** in `HANDOFF_MODE=1` or subagent runs, return the proposed transition as a blocker; never accept autonomously. `--dry-run` stops after step 4.

## 1.3 Idempotent `ROADMAP.md` Regeneration (`roadmap-sync`)

Re-derive `paths.roadmap` from the specs without losing history:

1. Read `00-overview.md`, all active `<NN>-*.md`, and the current `paths.roadmap`.
2. Build the desired sequence per [ROADMAP format](ROADMAP-FORMAT.md): `[MVP]` capabilities ordered by `Target Milestone`, cross-context `depends_on`/domino order, extension seams, and early security notes; exclude `[Out of Scope]` and unpromoted `[Backlog]`.
3. Match current milestones by `(Specs: ...)` IDs first, then normalized title. Preserve every `[x]` milestone and `## Completed` row verbatim; report unmatched completed entries instead of deleting them.
4. Show the exact diff. If empty, report that the roadmap is in sync and write nothing.
5. Require explicit confirmation before writing; `--dry-run` or `HANDOFF_MODE=1` stops after the diff.

## 1.4 Explicit Supersede (`supersede <target>`)

Use when an active context or single rule is replaced instead of edited. History must remain readable and the replacement must become the only active contract.

Choose one of two paths:

- **Single-rule supersede (default for `supersede <SPEC-ID>` without explicit file-level confirmation):**
  1. Mark the retired requirement line with `[Superseded by SPEC-<CTX>-REQ-NNN]` (keeping the original ID intact so historical references stay traceable).
  2. Keep the file's frontmatter `status` unchanged, bump `version`/`updated`, and append a row in `Spec Changelog` naming the replacement rule and rationale.
  3. Run `ai-factory spec impact <target> --json` first to list affected `CAP`/plan references in the Impact Summary.

  Marker contract (enforced by `ai-factory spec check` as `FAIL [spec-invalid-supersedes]`): the `[Superseded by SPEC-…]` target must be an **active** `REQ`/`INV`/`NFR` declaration — never the marker's own ID (self-reference), never another superseded/historical ID, and never an unknown or non-requirement ID. The same rule applies to every consumer (`spec check`, `spec trace`, `spec pin`, `spec impact`) through the shared spec model: an invalid marker does **not** silently retire the ID — the declaration stays active and the finding fails the audit.
- **File-level supersede (retiring an entire context/spec file):**

1. **Resolve the pair:** `<target>` is the retired context/file/`SPEC-*` owner; `[replacement]` is an existing context/file or is authored first via `context <slug>`. If the replacement does not exist and cannot be authored in this run, STOP and ask.
2. **Impact analysis:** run `ai-factory spec impact <target> --json` first (including its `affected*` fields in the Impact Summary), then run §1 steps 1–3 on the outgoing contract, listing every dependent context (`depends_on`, domino table), roadmap milestone, active plan pin, and AC that references the retired IDs.
3. **Write the pair atomically:**
   - Retired artifact: set `status: superseded`, bump `version`/`updated`, append a `Spec Changelog` row with the deprecation rationale.
   - Replacement: declare `supersedes: [<old artifact id>]` in frontmatter (the documented direction), bump `version`/`updated`, and add its changelog row.
   - `ai-factory spec check` also accepts the legacy inverse (the retired file names its replacement in `supersedes`); follow the direction already used in the project and never mix both in one pair.
4. **Update the registry and sequence:** remove the retired context from active `[MVP]` coverage, move its capabilities to `[Backlog]`/`[Out of Scope]` or re-link them to the replacement IDs in the Master Scope Register and Contexts Map, set the Contexts Map status to `superseded`, and run `roadmap-sync` (or update `ROADMAP.md`) so retired capabilities leave active `- [ ]` milestones while `[x]` history is preserved.
5. **Downstream:** report plans pinned to the retired artifact as `WARN [spec-superseded]` (`FAIL [spec-superseded]` under `workflow.spec_policy: required`, and `ai-factory spec pin --check` always fails on `superseded`) and instruct `/aif-improve` (or `/aif-plan`) to re-pin against the replacement.
6. **Verify:** run `ai-factory spec check` and confirm no active spec depends_on or affects the retired artifact and no active plan pins it.

## 2. Read-Only Spec Audit (`check` / `spec-check` / `audit`)

Run all checks below without modifying any file (use `ai-factory spec check --json` and `ai-factory audit-artifacts --json` when available; if CLI binaries are unavailable in the runtime, perform the markdown checks below and explicitly report which CLI checks were skipped rather than claiming a full pass). Classify findings as `FAIL` (blocking) or `WARN` (advisory):

1. **Structural & Discovery Integrity (`is_active_spec`):**
   - `00-overview.md` exists, contains `<!-- aif:spec-mode:modular -->` exactly once outside fenced code blocks and frontmatter, AND carries valid YAML frontmatter `type: spec` and valid `status` (`draft | accepted | superseded`) (`FAIL` if missing or malformed; `WARN [spec-inactive-dir]` if `paths.specs` contains only unmarked legacy files with no `00-overview.md` and no active contexts).
   - Every `<NN>-*.md` context file carries `<!-- aif:spec-mode:modular -->` + `type: spec` + valid `status` (`draft | accepted | superseded`), preserves context section anchors (`<!-- aif:section:extensions -->`, `<!-- aif:section:acceptance-criteria -->`, `<!-- aif:section:open-questions -->`, `<!-- aif:section:changelog -->`; `ai-factory spec check` deterministically validates `<!-- aif:section:scope-register -->` on `00-overview.md` and the contents of an existing `Spec Changelog` (`<!-- aif:section:changelog -->`) on active specs, while checking the remaining context anchors is part of this markdown audit), and is listed in `00-overview.md` Bounded Contexts Map (`WARN` if unindexed).
   - YAML frontmatter `id` values are unique; `depends_on` and `supersedes` (required on `status: superseded`) point to existing `id`s with no dependency cycles and no active spec depending on a `superseded` spec (`FAIL`).
2. **ID, Traceability & `ROADMAP.md` Alignment:**
   - No duplicate `SPEC-*` IDs across all files (`FAIL`); `SPEC-<CTX>-EXT-*` is used only for `[Backlog + extension point]` contracts, while scope rows use `SPEC-<CTX>-CAP-*`.
   - Every `[MVP]` capability links via `Linked Reqs` to at least one EARS `REQ`/`INV`/`NFR` and at least one `AC` (`FAIL`).
   - Every `[Backlog + extension point]` capability defines a concrete extension contract (`EXT` ID + interface/event/column + `Extension-Contract` `AC`) (`FAIL` if missing).
   - No item is marked `[MVP]` while contradicting an `[Out of Scope]` exclusion (`FAIL`).
   - Every `[MVP]` row's `Target Milestone` (other than `TBD`) exists in `paths.roadmap`; `ai-factory spec check` validates existence as `WARN [spec-roadmap-mismatch]` and flags roadmap `Specs:` references to undeclared IDs as `WARN [spec-unknown-link]`. It also warns `spec-milestone-dependency-order` when an explicit `depends on <Milestone>` note points at a later active milestone, and `spec-roadmap-mismatch` when a CAP's `Target Milestone` disagrees with the milestone that lists it under `(Specs: ...)`, when an unpromoted `[Backlog]`/`[Out of Scope]` CAP appears under an active `- [ ]` milestone, or when one CAP is listed under multiple milestones. Milestone **ordering** against cross-context `depends_on` is checked deterministically (`spec-milestone-dependency-order` when a context's earliest `[MVP]` milestone precedes a milestone of a context it depends on); domino order without a declared `depends_on` remains a manual audit item (`WARN` if misordered).
3. **Lifecycle & Cross-Cutting NFR Completeness:**
   - Stateful entities have both allowed AND explicitly forbidden transitions (`WARN` if forbidden transitions omitted).
   - Deletion/archiving/snapshot and concurrency/idempotency policies are defined (`WARN`/`FAIL` if stateful mutations lack them).
   - Pagination rule (`default` + `max` limit + deterministic sort) exists for list/search interfaces (`FAIL` if missing when lists exist).
   - Auth/authorization, validation, rate limiting, and error-redaction NFRs are resolved (`N/A` allowed only with rationale).
4. **EARS & Meaning Quality:**
   - `ai-factory spec check` warns `spec-vague-wording` for known unmeasurable terms and `spec-invalid-ears` when a `REQ`/`INV` lacks an EARS obligation (`THE SYSTEM SHALL`); still review the remaining prose manually for vague claims without observable criteria.
   - Ensure no `Open Questions` remain on contexts marked `status: accepted` (`FAIL` if `accepted` still has blocking open questions).
5. **Downstream Drift Check (Advisory / Policy-Gated):**
   - Compare normalized `SHA256` of normative spec files (`00-overview.md` and `<NN>-*.md`, excluding `Spec Changelog` / `<!-- aif:section:changelog -->` and volatile frontmatter metadata) against `## Spec Context` in active plans; report stale plans as `WARN [spec-drift]` (with `plans[].versionStale` recorded when only `version` changed, and enforced as `version-stale` under `spec pin --check --strict`), `[Backlog]`/`[Out of Scope]` task leakage as `FAIL [spec-scope-leak]` (a scope violation is fatal under every `workflow.spec_policy`), draft specs as `WARN [spec-draft]` (`FAIL` under `workflow.spec_policy: required`), missing/unverified `SHA256` pins as `WARN [spec-unpinned]` (`FAIL` under `required`), invalid `## Spec Context` or pin metadata as `spec-context-invalid` (unreadable plans and duplicate `## Spec Context` sections are always `FAIL`; undeclared IDs and guardrail mismatches are always `WARN`; invalid pin metadata, unparseable `## Spec Context`, and dependency-closure issues are `WARN` and become `FAIL` under `required`), and missing target files as `WARN [spec-ref-missing]` (`FAIL` under `required`).

## 3. Coverage & Status Summary (`status`)

Read-only report in `language.ui`:
- Spec location (`paths.specs`), overview version, profile, and status (`draft` / `accepted`).
- Table of contexts: `Slug | Status | [MVP] count | [Backlog + ext] count | [Backlog] count | [Out of Scope] count | Open questions`.
- Active plans linked via `## Spec Context` and whether their spec SHA256 matches current files on disk.
