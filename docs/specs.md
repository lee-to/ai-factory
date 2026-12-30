[← Development Workflow](workflow.md) · [Back to README](../README.md) · [Research →](research.md)

# Domain-Driven Technical Specifications

`/aif-roadmap ultra` creates, updates, and checks structured product specifications in `paths.specs` (default: `.ai-factory/specs/`) alongside `paths.roadmap` (`ROADMAP.md`). It closes the gap between high-level project context (`DESCRIPTION.md`) and milestone-specific plans (`paths.plans/`).

## Artifact Separation

| Artifact | Purpose | Lifetime | Owner |
|----------|---------|----------|-------|
| `.ai-factory/DESCRIPTION.md` | High-level project overview, stack, short feature summary | Project-wide summary | `/aif` |
| `paths.specs/` (`00-overview.md`, `<NN>-<context>.md`) | Authoritative domain glossary, bounded contexts, behavioral contracts (EARS), state machines, NFRs, and `[MVP]` / `[Backlog]` / `[Out of Scope]` boundaries | Long-lived product spec | `/aif-roadmap ultra` |
| `paths.research` / `research/<slug>/` | Per-milestone technical investigation, codebase reconnaissance, hypotheses, ADRs | Task / milestone scoped | `/aif-explore` |
| `paths.plan`, `paths.plans/` | Executable step-by-step tasks referencing committed spec/research revisions | Feature / branch scoped | `/aif-plan` |

## Commands

```text
/aif-roadmap ultra                  # Full interactive Domain-Driven Specification + sequenced ROADMAP.md
/aif-roadmap ultra init             # Initialize 00-overview.md, first contexts, and ROADMAP.md
/aif-roadmap context <name>         # Add/deepen bounded context (auto-routed once 00-overview.md exists; or `ultra context <name>`)
/aif-roadmap promote                # Interactively promote [Backlog] / [Backlog + extension point] items to active scope + ROADMAP.md
/aif-roadmap update [target]        # Propose spec amendments via Change Log + revision bump (`--dry-run` previews writes)
/aif-roadmap supersede <target>     # Retire a context/rule in favor of its replacement, preserving history and active-plan drift
/aif-roadmap accept [target]        # Confirm draft → accepted lifecycle after review (owner approval; `--dry-run` previews)
/aif-roadmap roadmap-sync           # Idempotently rebuild ROADMAP.md ordering from specs, preserving [x] history
/aif-roadmap spec-check             # Audit EARS/GWT format and cross-context consistency (uses `spec check`, `spec trace --strict --json`, `audit-artifacts`)
/aif-roadmap status                 # Read-only coverage summary built from `spec status --json`
```

### Deterministic Helper (`roadmap.mjs`) and Checkpoints

`/aif-roadmap` ships a zero-dependency ESM helper at `skills/aif-roadmap/scripts/roadmap.mjs` (installed alongside the skill entrypoint; flat-workflow installs such as Kilo Code copy only `references/`, so the skill falls back to applying the rules manually when the script is absent):
- `route`: reads `{ args, roadmap_mode, is_active_spec, has_overview, has_roadmap, has_backlog, handoff_mode }` on stdin and emits the deterministic `{ mode, subcommand, dry_run, target, notes, blockers, required_outputs }` decision. Without active specs and `roadmap_mode: regular`, a spec keyword followed by free text (`audit logging ...`, `accept payments ...`) stays Regular Mode notes — only a lone keyword or an explicit `ultra` prefix routes to Ultra; `check` plus extra tokens and no-argument ultra subcommands (`spec-check`, `audit`, `status`, `roadmap-sync`) followed by free text return a confirmation blocker instead of silently ignoring the text.
- `checkpoint validate <file>` / `checkpoint resume <file>`: validates `.drafts/*.json` against `schema_version: 1` (documented in `skills/aif-roadmap/references/SPEC-CHECKPOINTS.md`) before resuming or deleting a session checkpoint. The checkpoint is session state only; a `status: draft` `00-overview.md` written before `ROADMAP.md` is the artifact draft — an interrupted `init` in that state offers finalize/resume rather than a fresh action.
- `context allocate <specsDir> <slug>`: allocates the next free `<NN>-<slug>.md` without reusing numbers from `superseded` files, enforcing lowercase `[a-z0-9-]`, case-insensitive slug/`id` uniqueness, context-code uniqueness derived from `SPEC-<CTX>-*` tokens (explicit `--context-code` override on collision), symlinked spec files, and reserved `app`/`APP`.

For controlled updates (`update`, `promote`, and `supersede`), `/aif-roadmap` runs `ai-factory spec impact <target> --json` first so `affected*` references feed directly into the Impact Summary.

### Legacy `paths.specs` Safety Check

AI Factory 2.x previously documented `paths.specs` as an unused placeholder for archived plans. Before writing to `paths.specs`, `/aif-roadmap ultra` inspects existing files (preferring exact `ai-factory spec check --dir <paths.specs> --json` findings when the CLI is available, with manual inspection as fallback):
- Active Domain-Driven Specification artifacts require **both** `<!-- aif:spec-mode:modular -->` (once outside fenced code blocks and frontmatter) **and** valid YAML frontmatter `type: spec` (`is_active_spec`), with a valid `status` (`draft`, `accepted`, or `superseded`) and section anchors (`<!-- aif:section:... -->`).
- `status` governs downstream authority: `accepted` is binding, `draft` triggers `WARN [spec-draft]` (blocking under `workflow.spec_policy: required`), and `superseded` is historical-only.
- Unmarked markdown files (such as legacy archived plans) trigger a stop in `/aif-roadmap ultra` and ask the user whether to preserve them untouched alongside, relocate/archive them first, or configure a different `paths.specs` directory — `/aif-roadmap ultra` never overwrites or deletes unrecognized files. When `paths.specs` contains only unmarked legacy files with no active specs, `ai-factory spec check` treats the spec suite as inactive (`WARN [spec-inactive-dir]`, or `FAIL` under `workflow.spec_policy: required`). A file that carries the modular marker but has invalid or non-spec YAML frontmatter is a broken spec, not a legacy file, and fails as `FAIL [spec-invalid-frontmatter]`.

### Supersede Direction

A retired specification keeps history readable through `supersedes` frontmatter. Two directions are accepted by `ai-factory spec check`, but never mix them for one pair:

- **Documented direction:** the replacement declares `supersedes: [<old artifact id>]`, and the retired artifact gets `status: superseded` (see `docs/plan-files.md`).
- **Legacy inverse:** the retired artifact itself declares `supersedes` naming the artifact it replaces. Existing projects and older fixtures use this form; the CLI validates its targets exactly like the documented direction (they must exist and must not be self-references).

A superseded artifact with no link in either direction fails `spec-invalid-supersedes`.

For a **single-rule supersede** (`/aif-roadmap supersede <SPEC-ID>`), the retired requirement line keeps its ID and gains a `[Superseded by SPEC-<CTX>-REQ-NNN]` marker. `ai-factory spec check`, `spec trace`, and pin/impact consumers recognize the marker: the retired declaration classifies as historical (no `spec-orphan-requirement` warning, excluded from trace coverage and orphan checks, `spec-superseded-link` for stale references), while the replacement becomes the only active contract.

The marker target must be an **active** `REQ`/`INV`/`NFR` declaration — never the marker's own ID, never another superseded/historical ID, and never an unknown or non-requirement ID. Violations fail `spec-invalid-supersedes`, and every consumer (`spec check`, `spec trace`, `spec pin`, `spec impact`) resolves markers through the same shared model: an invalid marker does not silently retire the ID.

### Spec Changelog Contract (`## Spec Changelog`)

The normalized `SHA256` excludes only a **structured** changelog. The exclusion is structural: contract or normative-looking text written inside a well-formed changelog entry is not separately detected, so keep requirement text out of `## Spec Changelog` - edits to it will not surface as pin drift:

- A line is a changelog entry when it is a bullet starting with a version-like number or a date (`- 1.2.0: ...`, `- v1.2.0 ...`, `- [1.2.0] ...`, `- 2026-12-15 ...`, `- 15.12.2026 ...`) with indented continuation lines, a table whose rows carry a version or a date (a header row followed by a separator is skipped), comments/markers, blank lines, or horizontal rules.
- Anything else - free-form prose, subsections, or `SPEC-*` declarations - stays inside the normalized hash and is reported by `ai-factory spec check` as `spec-changelog-unexpected-content`.
- A `<!-- aif:section:changelog -->` marker alone never excludes a section: recognition is anchor-only (a heading named `## Changelog`, translated or not, is not matched by name), the marker must belong to a `##` section (inline on the heading or immediately around it, never after prose or inside a normative subsection), and the content must still read as a structured changelog. Anything else stays inside the normalized hash and is reported by `ai-factory spec check` as `spec-changelog-unexpected-content`.

## Pre-Spec Discovery & Three-Layer Methodology

Before creating `00-overview.md` or proposing bounded contexts, `/aif-roadmap ultra init` runs an **Adaptive Domain Discovery, Benchmarking & Clarification** step:
- Audits `DESCRIPTION.md`, starter scaffolding, and speculative/example folders in `ARCHITECTURE.md` as **unverified hypotheses** rather than fixed product contexts, separating real domain code from setup drafts, while treating the declared architecture pattern, module boundaries, and dependency rules as authoritative constraints the specs must fit.
- Runs an **Intent & Scope Gate** for broad or benchmark-anchored prompts to clarify product ambition (modern-stack replacement, category-wide next-gen platform, or vertical niche) before deep benchmarking.
- Runs a **Research Completeness Offer** after the gate: asks whether research is needed, generates 3–5 tailored research prompt variants from `$ARGUMENTS`, the audit context, and the system profile, lets the user add custom prompts (refined for the research task with user confirmation to keep the refined version or original wording), and lets the user select from 1 to all variants. Each selected variant is delegated to installed `/aif-explore ultra` through a real supported skill mechanism. Conflicting bundles are surfaced to the user.
- Consumes each returned active bundle's `## Roadmap Handoff` in `RESEARCH.md` (`Positioning & Boundaries`, `Market Landscape`, `Solution Options`, `Bounded Context Candidates`, `Glossary Candidates`, `Cross-Cutting Constraints`, `Architecture Conflicts`, `Open Questions & Risks`) together with its Active Summary. Consumed relative bundle links, or an explicit `N/A — research declined by user` / `N/A — focused/user-specified scope`, are recorded in the `Research Sources` field of `00-overview.md`.
- For broad/greenfield or analog-anchored products, compares 3–4 modern implementation archetypes and competitor classes (using delegated research or structured domain analysis offline when research was declined or unavailable), capturing a **Market Landscape & Competitor Pain-Point Matrix** and a **System Requirements & Solution Options Matrix** while explicitly rejecting legacy anti-patterns (*Anti-Anchoring rule*). For focused internal tools, CLIs, or user-supplied/pre-researched scopes, **Fast-Track Discovery** skips competitive matrices (`N/A — focused/user-specified scope`) and jumps directly to unresolved boundaries and contexts.
- Clarifies only unresolved positioning axes — target audience & differentiator, separated **delivery & ownership model** vs. **deployment & scaling topology**, extensibility/isolation boundary, and operational complexity budget — running an explicit **Feasibility Check** before locking bounded contexts.
- Accepts `--dry-run` for read-only previews: asks the offer/variant questions read-only and shows planned `/aif-explore` invocations and expected bundle paths alongside planned spec/`ROADMAP.md` writes. In `HANDOFF_MODE=1`/subagent runs, unresolved research offers or generated candidate variants are returned as blockers.

Once positioning is confirmed, `/aif-roadmap ultra` decomposes the system into bounded contexts and guides the user (or product leads) through three structured layers per context without assuming deep domain jargon:

1. **Operating Model & Presets** — concrete business modes and preconfigured profiles from basic to advanced.
2. **Core Functionality** — mandatory capabilities with implementation options, trade-offs, and explicit **domino effects** across neighboring contexts.
3. **Extensible Scope Decisions** — each capability receives one explicit status:
   - `[MVP]` — included in immediate implementation;
   - `[Backlog + extension point]` — deferred implementation with an explicit MVP structural hook (interface/port, domain event, nullable column/table);
   - `[Backlog]` — deferred without MVP structural hooks;
   - `[Out of Scope]` — explicitly excluded from the project boundary.

Cross-cutting checks cover:
- **State Machines**, deletion/archiving and snapshot policies, concurrency/idempotency rules, security/auth/rate-limit NFRs, and mandatory pagination/bounds on list interfaces.
- **IDs:** capabilities use `SPEC-<CTX>-CAP-NNN`, extension contracts use `SPEC-<CTX>-EXT-NNN`, requirements use `SPEC-<CTX>-REQ-NNN`, and acceptance criteria use `SPEC-<CTX>-AC-NNN`.
- **APP context:** cross-cutting requirements use the `APP` context with `NFR` as the baseline kind (`SPEC-APP-<KIND>-NNN`, e.g. `SPEC-APP-NFR-NNN`). They are global: every context follows them unless a context declares an explicit full override in its `overrides:` frontmatter (a context AC that verifies the global requirement is a partial override and keeps the global in force), and they are verified by the APP context's own acceptance criteria (`SPEC-APP-AC-NNN`) in the overview AC table.
- **Formats:** behavioral rules use **EARS** notation (`THE SYSTEM SHALL`, `WHEN ...`, `IF ... THEN ...`, `WHILE ...`, `WHERE ...`) paired with `Given / When / Then` acceptance criteria.

## Activation Policy (`workflow.spec_policy`)

Configure enforcement in `.ai-factory/config.yaml`:

| Policy | Planning Behavior when `paths.specs` is Missing | Planning Behavior when `paths.specs` is Present |
|--------|------------------------------------------------|-----------------------------------------------|
| `optional` (default) | Normal `/aif-plan` behavior, no warning or gate block | Loads active `SPEC-*`, commits `## Spec Context`, enforces No-Silent-Assumptions Gate |
| `recommended` | Emits non-blocking warning recommending `/aif-roadmap ultra`, continues planning | Same strict spec traceability and No-Silent-Assumptions enforcement |
| `required` | Blocks `full`/`ultra` planning (`ERROR [spec-missing]`; in `HANDOFF_MODE=1`, returns `handoff_outcome: blocked_external` and `blocker: spec-missing`) | Same strict spec traceability and No-Silent-Assumptions enforcement |

## Downstream Traceability (`aif-roadmap ultra → aif-plan`)

When `paths.specs` is active, specifications feed straight into the standard AI Factory planning and quality loop:

- **Roadmap (`ROADMAP.md`)**: `/aif-roadmap ultra` creates and updates `ROADMAP.md` milestones directly in delivery sequence from `[MVP]` capabilities, `[Backlog + extension point]` seams, cross-context domino dependencies, and `[Out of Scope]` exclusions (and `regular` `/aif-roadmap` reads `paths.specs` read-only to stay aligned).
- **Planning (`/aif-plan`, `/aif-improve`)**: Records `## Spec Context` in the plan entrypoint with spec file paths (`00-overview.md` and relevant `<NN>-<context>.md` plus transitive `depends_on`), version, status, normalized `SHA256` (via `ai-factory spec pin` or `ai-factory spec hash`, excluding `Spec Changelog` / `<!-- aif:section:changelog -->` and volatile metadata; or `SHA256: unverified` when hashing cannot run), `In-Scope Requirements`, `Extension Points Reserved`, `Deferred (Backlog)`, `Excluded (Out of Scope)`, and `Overridden Global Requirements` (without duplicating full spec prose). Missing behavioral/data/NFR rules (or `status: draft` under `workflow.spec_policy: required`) trigger `ERROR [spec-gap]` (`blocker: spec-gap` in `HANDOFF_MODE=1`) instead of silent assumptions; `/aif-improve` preserves `## Spec Context` and emits `WARN [spec-drift]` / `WARN [spec-unpinned]` if live specs changed or pins are unverified.
- **Implementation (`/aif-implement`)**: Treats plan `## Spec Context` as committed scope, reads live `paths.specs` as read-only contract context, emits `WARN [spec-drift]` if normalized spec `SHA256` changed after planning (`WARN [spec-draft]` if still `draft`), and stops on `ERROR [spec-gap]` or `[Backlog]` / `[Out of Scope]` conflicts rather than guessing. At completion it reports spec deltas and recommends `/aif-roadmap ultra update` (spec reconciliation) and `/aif-roadmap roadmap-sync` (milestone sequence) without writing specs.
- **Fix (`/aif-fix`)**: reads active specs (and a fix plan's `## Spec Context`) read-only and keeps fixes inside accepted invariants, `[Backlog]` deferral, and `[Out of Scope]` exclusions.
- **Verification & Review (`/aif-verify`, `/aif-review`)**: `/aif-verify` runs a read-only **Spec Gate** and Spec Traceability Matrix checking `SPEC-*` coverage, extension-point hooks, NFRs (including list pagination), `[Backlog]` deferral, and `[Out of Scope]` leakage; `/aif-review` cross-checks changes against `accepted` `paths.specs` invariants, NFRs, `[Backlog]` deferral, and `[Out of Scope]` exclusions in its context gates. When a gate fails due to a spec gap or drift requiring `/aif-roadmap ultra`, `aif-gate-result` routes `suggested_next.command` to `"/aif-roadmap"` with `/aif-roadmap ultra` details in `suggested_next.reason`. Deterministic CLI helpers `ai-factory spec hash|check|status|trace|pin|impact` resolve the enclosing project root from subdirectories and support `workflow.spec_policy: required` enforcement, `Target Milestone` alignment, and offline plan drift checks:
  - `spec hash` / `spec status` verify digests and print a read-only coverage summary. `spec hash --json` reports the normalization contract version (`normalization: v1`), and pinned `## Spec Context` lines record it as `Norm: v1` so a future normalization change is distinguishable from a content change.
  - `spec check` audits specifications (structure, SHA-256 pins, AC metadata, orphan requirements and extension contracts, Contexts Map entries/status, scope-register context names, `affects` integrity, frontmatter owners/version/updated, ROADMAP `Specs:` references, context `depends_on` milestone order, EARS quality such as vague wording and missing `THE SYSTEM SHALL`, plan guardrails); `--format github` emits CI annotations with `line=` when known, `--fail-on` promotes specific finding codes, and `[Backlog]`/`[Out of Scope]` task leaks are reported as `spec-scope-leak`.
  - `spec trace` builds `CAP`→`REQ`→`AC`→Plan coverage (`--format text|json|markdown|mermaid`, `--milestone <m>`, `--planned-only` for incremental milestone CI gates, milestone aggregates, and `[x]` completion state; `--strict` exits non-zero on incomplete MVP/EXT coverage, plan leaks, or trace warnings such as an empty `--milestone` filter). A `[Backlog + extension point]` capability counts as covered only when a task implements its reserved `EXT` seam or Extension-Contract AC, never from a CAP-only mention; an `[MVP]` AC counts only when it verifies one of the capability's requirements. Without `--strict` the report is advisory (exit 0) even under `workflow.spec_policy: required`; `--strict` is the CI gate. `--planned-only` hides MVP capabilities that have no plan yet from the partial-coverage gap count, but still reports unlinked capabilities (no REQ/AC) and scope leaks.
  - `spec pin` deterministically writes `## Spec Context` (`--dry-run` previews the generated block without writing); `pin --check` / `--all-plans` verifies it for CI, matching `spec check` policy by exempting standalone `PLAN.md`/`FIX_PLAN.md` and enforcing missing-context checks under `required` or `--strict` (under `recommended`, a missing `## Spec Context` stays a `spec check` warning). It refuses to drop missing, inactive, superseded, or unselected (after an explicit `--specs`/`--context` selection) `## Spec Context` references unless `--prune` is passed, rejects specs without a valid frontmatter `status`, and warns `spec-pin-missing-version` / `spec-scope-leak` instead of silently pinning fallback metadata; `Deferred (Backlog)` and `Excluded (Out of Scope)` stay overview-wide guardrails even under `--context`, are regenerated as bare `SPEC-*` lists from the Master Scope Register, and never preserve free-form annotations. Only the canonical pin/scope lines are regenerated: tasks, notes, subsections, and commented-out content inside the section are preserved after the canonical block (`WARN [spec-context-rewritten]`). A pinned spec whose transitive `depends_on` closure is not fully pinned fails `pin --check` with `dependency-pin-missing`, as does a `depends_on` id that resolves to no spec; `--all-plans` with zero active plans is an error rather than a vacuous pass.
  - `spec impact` analyzes the downstream capabilities, ACs, contexts, and plans affected by a `SPEC-*` ID, artifact ID, or context slug.

  `spec check` is an audit: pin findings are graded by `workflow.spec_policy`, and drift stays advisory (`WARN [spec-drift]`). `spec pin --check` is a CI gate: it fails on missing, unpinned, malformed, superseded, drifted, or dependency-incomplete pins; a `draft` pin fails only under `workflow.spec_policy: required`; `--strict` additionally fails on version-stale pins and plans missing `## Spec Context`. `unverified-pin` (a pin-like bullet preserved outside the `Specs:` region inside `## Spec Context`) is reported as an advisory `WARN` and never fails the gate. An explicit `--dir` must point at an existing directory, and an unknown `--fail-on` code is a CLI error rather than a warning, so a typo can never leave a gate green.

## Finding Codes (`spec check` / `--fail-on`)

`ai-factory spec check --fail-on <code>` accepts any code below (comma-separated or repeated; unknown codes are a CLI error). The machine-readable enum also lives in `schemas/spec-reports.schema.json` (`SpecFindingCode`).

**Files and structure**
- `spec-missing` - `paths.specs` does not exist.
- `spec-path-escape` - a spec file or link resolves outside the project.
- `spec-broken-symlink` - a spec symlink has no target.
- `spec-unreadable-file` - a spec file exists but cannot be read.
- `spec-invalid-overview` - `00-overview.md` lacks the modular marker or `type: spec`.
- `spec-invalid-frontmatter` - marker present but YAML is invalid, not `type: spec`, or the marker is duplicated.
- `spec-unmarked-file` - markdown in `paths.specs` without the modular marker (legacy or incomplete).
- `spec-inactive-dir` - no active modular specification exists.
- `spec-overview-missing` - context files exist without an active `00-overview.md`.
- `spec-section-missing` - the overview has no Master Scope Register, or an active non-superseded `<NN>-*.md` context inside `paths.specs` is missing a required anchor (`<!-- aif:section:extensions -->`, `acceptance-criteria`, `open-questions`, or `changelog`). External specs outside `paths.specs` and `superseded` files are exempt.
- `spec-malformed-table` - an unparseable scope/extension/AC table or row.

**Metadata and IDs**
- `spec-missing-id` - frontmatter `id` is missing.
- `spec-missing-owner` - `owners` is empty.
- `spec-invalid-metadata` - non-semver `version` or non-ISO `updated`.
- `spec-invalid-status` - missing or invalid `status`.
- `spec-invalid-affects` - `affects` references itself or repeats a target.
- `spec-duplicate-artifact-id` - the same frontmatter `id` is used by several files.
- `spec-duplicate-id` - the same `SPEC-*` ID is declared more than once.
- `spec-unknown-link` - a frontmatter, ROADMAP or context link is undeclared.
- `spec-invalid-supersedes` - `superseded` with no supersede link in either direction (on itself or on the replacement), a supersedes target that is unknown or self-referential, or a `[Superseded by SPEC-…]` marker whose target is unknown, self-referential, superseded/historical, or not an active `REQ`/`INV`/`NFR` declaration.
- `spec-invalid-override` - `overrides` references a non-APP, undeclared, or superseded global requirement, repeats a target, or is declared in `00-overview.md`.
- `spec-reserved-context` - `APP` is reserved as the whole-application context and cannot be declared as a bounded context in the Contexts Map.
- `spec-ac-context-mismatch` - an acceptance criterion's context segment disagrees with the context of the spec file that declares it.

**Changelog and open questions**
- `spec-changelog-unexpected-content` - multiple/misplaced changelog markers or non-changelog content in the changelog.
- `spec-comment-instruction` - hash-invisible text (HTML comment or excluded changelog entry) contains an agent-directed instruction such as a URL or shell command; pin drift cannot detect later edits. Move it to normative text or remove it.
- `spec-accepted-open-questions` - `status: accepted` with unresolved open questions.

**Requirement quality (EARS)**
- `spec-vague-wording` - a requirement uses unmeasurable wording ("properly", "fast", "as needed", "etc.", ...); replace it with an exact observable.
- `spec-invalid-ears` - a `REQ`/`INV` has no EARS obligation keyword (`THE SYSTEM SHALL`).

**Dependency graph**
- `spec-unknown-dependency` - `depends_on` names an unknown artifact.
- `spec-depends-on-superseded` - an active spec depends on a superseded one.
- `spec-affects-superseded` - an active spec affects a superseded one.
- `spec-dependency-cycle` - a `depends_on` cycle.

**Contexts map and links**
- `spec-context-status-mismatch` - Contexts Map status disagrees with frontmatter.
- `spec-unindexed-context` - a context file is not linked from `00-overview.md`.
- `spec-broken-link` - a link points to a missing/inactive spec or an undeclared requirement.
- `spec-superseded-link` - a link points to a superseded ID.

**Scope and acceptance criteria**
- `spec-orphan-requirement` - a requirement has no acceptance criterion.
- `spec-orphan-extension` - an extension contract is not referenced by any capability.
- `spec-invalid-ac-metadata` - an AC lacks or misuses Category / Verification Method.
- `spec-mvp-missing-links` - an `[MVP]` capability lacks an existing REQ/INV/NFR link, an existing AC link, or links only ACs that verify none of its requirements.
- `spec-ac-missing-links` - an AC links no requirement.
- `spec-ext-missing-links` - an extension capability links no `SPEC-*-EXT-*`.
- `spec-ext-missing-ac` - an extension capability has no Extension-Contract AC.
- `spec-ext-missing-contract` - an extension capability has no concrete contract.
- `spec-unknown-cap` - Layer 3 claims a capability absent from the overview register.
- `spec-cap-status-mismatch` - Layer 3 and overview scope tags disagree.
- `spec-cap-definition-mismatch` - Layer 3 linked reqs, contract or context disagree with the overview.
- `spec-duplicate-cap-owner` - one capability is claimed by several contexts.

**Roadmap**
- `spec-roadmap-mismatch` - a Target Milestone is missing from both `## Milestones` and the `## Completed` table, disagrees with `(Specs: ...)`, is listed twice, or a backlog item sits in an active milestone.
- `spec-milestone-dependency-order` - an active milestone depends on one listed later, or a context's earliest `[MVP]` milestone precedes the milestone of a context it `depends_on` (rows in `## Completed` are treated as finished and excluded from order warnings).

**Plan pins**
- `spec-context-missing` - a plan lacks `## Spec Context` under the active policy.
- `spec-context-invalid` - unparseable entries, duplicate sections, malformed metadata, undeclared tokens or missing transitive dependency pins.
- `spec-ref-missing` - a plan pins a missing or inactive spec.
- `spec-superseded` - a plan pins a superseded spec.
- `spec-unpinned` - a pin has no verified `SHA256`.
- `spec-pin-missing-version` - a pinned spec has no frontmatter `version`.
- `spec-draft` - a plan pins a `draft` spec.
- `spec-drift` - the pinned `SHA256` no longer matches the live spec.
- `spec-scope-leak` - a `[Backlog]` or `[Out of Scope]` item appears positively in a plan.

**Trace warnings (`spec trace`)**

These are advisory warnings in `SpecTraceReport.warnings`, not `spec check` finding codes:
- `spec-trace-scope-missing` - the overview has no Master Scope Register; capability coverage cannot be traced.
- `spec-trace-scope-unparseable` - the Master Scope Register has no parseable table.
- `spec-trace-milestone-empty` - a `--milestone` filter matched no capabilities.

## Implementation layout

The deterministic spec core lives in `src/core/spec/` (~20 focused modules), split by responsibility:

- **Pure parsers** — `markdown.ts` (fenced/section scanning), `ids.ts` (`SPEC-*` token extraction/validation), `declarations.ts` (declaration-site bullets and the `[Superseded by …]` marker), `scope.ts` (scope tables), `hashing.ts` (normalized `SHA256`, `Norm: v1`).
- **Model & discovery** — `project.ts` (shared spec model: statuses, ID ownership, supersede sets), `discovery.ts`/`paths.ts` (file discovery with symlink quarantine), `frontmatter.ts`, `external.ts`, `log.ts`, `types.ts`.
- **Command facades** — `check.ts` (~60 finding codes), `pin.ts`/`plan-pin.ts`/`plan-scan.ts`/`plan-context.ts` (`## Spec Context` sections in plans), `trace.ts`, `impact.ts`, `roadmap.ts`.

`src/core/spec.ts` remains the public barrel; `schemas/spec-reports.schema.json` mirrors `SPEC_FINDING_CODES` and is validated by the spec test suite.

## See Also

- [Development Workflow](workflow.md) — where `/aif-roadmap ultra` fits between setup and planning
- [Plan Files](plan-files.md) — `## Spec Context`, `## Research Context`, and traceability metadata
- [Quality Gates](quality-gates.md) — `aif-gate-result` schema and read-only context gate rules
