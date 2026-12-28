# aif-plan Domain Specification Gate & `## Spec Context`

Read this reference only when `paths.specs` contains files or `workflow.spec_policy` is `recommended` or `required`.

## 1. Active Spec Recognition (`is_active_spec`)

A specification set in `paths.specs` is active only when:
1. `<paths.specs>/00-overview.md` exists, contains `<!-- aif:spec-mode:modular -->` exactly once outside fenced code blocks and frontmatter, AND carries valid YAML frontmatter with `type: spec`.
2. Each context file `<NN>-<context>.md` carries `<!-- aif:spec-mode:modular -->` and valid YAML frontmatter `type: spec`.

Ignore unmarked markdown files in `paths.specs` (legacy archived plans).

## 2. Missing Spec Policy (`workflow.spec_policy`)

When `spec_files_found = false`:
- `optional` (default): proceed normally without warnings.
- `recommended`: for `full` or `ultra`, emit `WARN [spec-missing] No specification found in <paths.specs>; consider running /aif-roadmap ultra before full/ultra planning.` and proceed (stay silent for `fast`).
- `required`: for `full` or `ultra`:
  - interactive mode → inform the user that `workflow.spec_policy: required` requires a specification in `<paths.specs>`, offer `/aif-roadmap ultra`, and STOP;
  - `HANDOFF_MODE=1` → emit `ERROR [spec-missing]`, return `handoff_outcome: blocked_external` (`blocker: spec-missing`), and STOP without publishing `plan_ready`.

## 3. Lifecycle Status Gate (`draft` / `accepted` / `superseded`)

Inspect `status` independently on `00-overview.md` and every selected `<NN>-<context>.md` (plus transitive `depends_on` contexts). Completeness (`Open Questions: None`) is distinct from approval — only specs explicitly confirmed by the user/owner carry `status: accepted`:
- `accepted`: authoritative contract for planning.
- `draft`: working draft, NOT yet an accepted contract:
  - Under `workflow.spec_policy: required`: emit `ERROR [spec-gap]` (`spec-draft`; `handoff_outcome: blocked_external` / `blocker: spec-gap` in `HANDOFF_MODE=1`) and STOP regardless of whether `Open Questions` is empty, directing the user to review and accept the spec via `/aif-roadmap ultra`.
  - In `HANDOFF_MODE=1` (any `workflow.spec_policy`): never treat a `draft` spec as an accepted contract without explicit caller/owner confirmation passed in the handoff context; otherwise emit `ERROR [spec-gap]` (`handoff_outcome: blocked_external` / `blocker: spec-gap`) and STOP even when `Open Questions` is empty.
  - Under `optional` / `recommended` in interactive mode: emit `WARN [spec-draft]` listing the draft file(s) and open questions, and ask the user for explicit confirmation before planning against draft rules (or suggest accepting them first via `/aif-roadmap ultra`).
- `superseded`: historical only; ignore as an active requirement source and warn if explicitly referenced without its superseding replacement.

## 4. Transitive Dependencies & Scope Triage Rules

1. Read `00-overview.md` (Glossary, Cross-Cutting Requirements, Domino Matrix, Master Scope Register, Early Security Gate Trigger) and every relevant `<NN>-<context>.md`.
2. Follow `depends_on` frontmatter links and `Cross-Context Interactions` transitively so dependent context invariants and NFRs are included in `## Spec Context`.
3. Enforce the four scope categories strictly:
   - `[MVP]`: authoritative behavioral scope; map explicit `SPEC-*` IDs into `In-Scope Requirements:`.
   - `[Backlog + extension point]`: only the reserved `SPEC-<CTX>-EXT-NNN` seam (port/event/column) may be implemented; list in `Extension Points Reserved:`. Do NOT implement the deferred feature itself.
   - `[Backlog]`: deferred without MVP stubs; list in `Deferred (Backlog):` (`SPEC-<CTX>-CAP-NNN`) and forbid implementation until promoted via `/aif-roadmap promote`.
   - `[Out of Scope]`: hard exclusion; list in `Excluded (Out of Scope):` (`SPEC-<CTX>-CAP-NNN`) and reject even if mentioned in the user request.

## 5. No-Silent-Assumptions Gate & Early Security Trigger

1. **No undeclared product decisions:** Never silently invent or assume behavior changing the data model, state machine, deletion/archiving/snapshot policy, concurrency/idempotency strategy, auth/ownership rules, pagination/limits, `[Backlog]` scope, or `[Out of Scope]` boundaries.
2. **Detect spec gaps early:** If a required rule, NFR bound, or transition is missing from the active spec context:
   - interactive mode → ask a focused clarifying question or route to `/aif-roadmap ultra update` and STOP before finalizing the plan;
   - `HANDOFF_MODE=1` (and subagents) → do **NOT** prompt or guess defaults. Emit `ERROR [spec-gap]`, return `handoff_outcome: blocked_external` (`blocker: spec-gap`) listing the exact missing decisions, and STOP without publishing `plan_ready`.
3. **Early security gate trigger:** When the spec/feature introduces user input, UI forms, file uploads, or auth/sessions on an early milestone, add an explicit reminder to run `/aif-security-checklist` after implementation.

### Canonical Spec Gate Blocker Enum (Autonomous / Subagents)
When `HANDOFF_MODE=1` or a delegated subagent cannot proceed without a human/spec decision, stop without guessing and return `handoff_outcome: blocked_external` (or `blocked`) with one exact `blocker` value from the closed enum. The Handoff payload field is `handoff_outcome`; a human-readable `Status:` line may mirror it, and subagent results keep their own `status` field:
- `spec-missing`: `workflow.spec_policy: required` and active specs in `paths.specs` are absent.
- `spec-gap`: unresolved product/data/NFR rule, blocked `status: draft` spec under `workflow.spec_policy: required`, or `[Backlog]` / `[Out of Scope]` conflict.
- `requirement-conflict`: direct contradiction between authoritative sources.

## 6. Normalized `SHA256` & Writing `## Spec Context`

1. Compute the normalized `SHA256` digest of each pinned spec file (`00-overview.md`, relevant `<NN>-*.md`, and transitive `depends_on` contexts):
   - Prefer `ai-factory spec pin <plan-path>` (to generate/refresh `## Spec Context` directly; add `--prune` only when intentionally dropping references to removed, superseded, or explicitly unselected specs) or `ai-factory spec hash <file...>`.
   - Never normalize spec files "in memory" or guess digests. If `ai-factory spec hash` cannot run in the runtime, record `SHA256: unverified` and note in the plan output that deterministic spec hashing could not run (`WARN [spec-unpinned]`).
2. Write `## Spec Context` using `references/TASK-FORMAT.md` / `references/ULTRA-FORMAT.md` with exact compatibility keys:
   - `Specs:` (each file path, `Version:`, `Status:`, `SHA256:`, `Norm: v1` as emitted by `ai-factory spec pin`)
   - `In-Scope Requirements:` (explicit comma-separated `SPEC-*` IDs — never `..` ranges)
   - `Extension Points Reserved:`
   - `Deferred (Backlog):`
   - `Excluded (Out of Scope):`
   - `Overridden Global Requirements:` (emitted by `ai-factory spec pin` when a pinned context overrides an APP requirement; informational, with the owning file)
