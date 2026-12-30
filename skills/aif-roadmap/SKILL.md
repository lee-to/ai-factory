---
name: aif-roadmap
description: Create or update a roadmap with milestones, or build domain-driven specifications and sequence ROADMAP.md. Use when user says "roadmap", "project plan", "milestones", "what to build next", or "specify requirements".
argument-hint: "[regular | ultra | init | context <slug> | update [<target>] | supersede <target> | promote | accept [<target>] | roadmap-sync | spec-check | audit | status | check | vision]"
allowed-tools: Read Write Edit Glob Grep Bash(git *) Bash(mkdir *) Bash(shasum -a 256 *) Bash(sha256sum *) Bash(node */aif-roadmap/scripts/roadmap.mjs *) Bash(ai-factory audit-artifacts *) Bash(ai-factory spec *) Skill AskUserQuestion Questions
disable-model-invocation: true
---

# Roadmap — Strategic Planning & Ultra Domain Specifications

Create and maintain a strategic project roadmap (`paths.roadmap`, default: `.ai-factory/ROADMAP.md`), or use `ultra` mode to author modular Domain-Driven Specifications (`paths.specs/*`) and derive `ROADMAP.md` milestones in delivery order from them.

**This skill never implements application code and never writes implementation plans.**

## Runtime-aware questions

Apply this contract whenever the workflow asks the user to decide:

- `AskUserQuestion` and `Questions` below describe the intended interaction, not a required tool name. Use only a question tool actually exposed and permitted in the current session/mode, with its advertised schema. Do not guess aliases, probe unavailable tools, or assume `questionnaire` exists. A frontmatter entry alone does not make a tool available.
- Ask one focused question at a time with clearly labelled options. Batch independent questions only if the actual tool schema supports it; respect its field names, limits, and selection semantics. For open-ended input, use native free-text support or plain text if the schema cannot represent the question. Use the resolved UI language.
- If no usable question tool exists (or it reports unavailable in this mode), ask the same question in plain text with numbered options and allow a free-text answer. Pause work that depends on that answer; independent read-only investigation may continue. Missing UI does not make the session autonomous.
- An empty/cancelled response, a preselected option, or elapsed time is not an answer or approval. Reuse an answer already given in the session instead of asking again.
- In a subagent/background run or explicit non-interactive mode (including `HANDOFF_MODE=1`), do not prompt the user directly. Use declared defaults only for optional preferences within the authorized scope and report assumptions. If a required decision, approval, or material scope/behavior choice remains unresolved, stop dependent work and return the missing decision and options to the parent/caller using its existing blocked/failure contract. Never invent consent or select a new scope to avoid blocking.

This delivery policy applies to this skill and its linked references. Preserve workflow-specific question scope, required confirmations, approval boundaries, and blocked-result rules.

## Shared project skill-context

Before mode routing or work, read existing files relative to the current project root in this order (reuse them if already loaded):

1. `.ai-factory/skill-context/global-skill-context.md` — all bundled skills.
2. `.ai-factory/skill-context/aif-roadmap/SKILL.md` — this skill.

Missing files are skipped; an existing unreadable file stops dependent work with its path.
Precedence: individual > build (when applicable) > global > skill defaults; retain non-conflicting instructions and check all outputs against the effective rules.
These layers customize workflow; they do not replace the project's rules/architecture hierarchy or relax explicit requirements, ownership, scope, safety/privacy, validation, or approval boundaries. Report conflicts with those boundaries instead of overriding them.
`global` is a project-local layer, not home-directory configuration. Custom/extension skills do not automatically use it.

## Selective reference loading

Resolve reference paths beside this installed entrypoint, including flat workflows. Read a reference in full only when its stated condition applies, before the dependent step; do not preload all references. If a selected reference is missing or unreadable, STOP before that step and report its path. The entrypoint dispatch and hard boundaries apply to every reference. Project skill-context overrides and managed extension injections retain their existing precedence. Keep managed `aif-ext` blocks in the entrypoint; never move them into references.

---

## Step 0: Load Project Context

**FIRST:** Read `.ai-factory/config.yaml` if it exists to resolve:
- **Command default:** `workflow.roadmap_mode` (`regular` by default; allowed: `regular`, `ultra`). An absent value uses `regular`; an invalid value/type emits `WARN [config] invalid workflow.roadmap_mode; falling back to regular` and uses `regular`.
- **Workflow:** `workflow.spec_policy` (`optional` | `recommended` | `required`; default `optional`; unknown/invalid values fail closed with a configuration error).
- **Paths:** `paths.description`, `paths.architecture`, `paths.rules_file`, `paths.roadmap`, `paths.research`, `paths.specs` (default: `.ai-factory/specs/`), `paths.rules`, `paths.plan`, `paths.plans`, and `paths.archive`; derive `research_bundles_dir = <parent directory of paths.research>/research/`.
- **Language:**
  - `language.ui` (default `en`) — all user-facing questions, summaries, and next-step guidance
  - `language.artifacts` (fallback `language.ui`, then `en`) — generated/updated `ROADMAP.md` and `paths.specs/*`
  - `language.technical_terms` (`keep` | `translate` | `mixed`, default `keep`)

If `config.yaml` doesn't exist, use defaults: `.ai-factory/` for all artifact paths, `roadmap_mode: regular`, `spec_policy: optional`, `language.ui: en`, `language.artifacts: en`, `language.technical_terms: keep`.

**Preserve machine-readable tokens across all artifact languages (`regular` & `ultra` specs):**
- `ROADMAP.md` section and linkage tokens: `## Milestones`, `## Completed`, `(Specs: ...)`, `depends on` (when expressing dependencies cleanly alongside prose)
- `<!-- aif:spec-mode:modular -->` marker in `00-overview.md` and `<NN>-<context>.md`, plus section anchors (`<!-- aif:section:contexts-map -->`, `<!-- aif:section:scope-register -->`, `<!-- aif:section:changelog -->`, `<!-- aif:section:extensions -->`, `<!-- aif:section:acceptance-criteria -->`, `<!-- aif:section:open-questions -->`, `<!-- aif:section:references -->`)
- YAML frontmatter keys/enums for `ai-factory audit-artifacts`: `id`, `type: spec`, `status` (`draft`, `accepted`, `superseded`), `owners`, `version`, `updated`, `depends_on`, `affects`, `supersedes`, `overrides`
- Requirement/AC IDs (`SPEC-<CTX>-CAP-NNN`, `SPEC-<CTX>-REQ-NNN`, `SPEC-<CTX>-NFR-NNN`, `SPEC-<CTX>-INV-NNN`, `SPEC-<CTX>-EXT-NNN`, `SPEC-<CTX>-AC-NNN`, `SPEC-APP-NFR-NNN`)
- Anchor table column order (CLI parses localized headers positionally): Master Scope Register — 7 columns, Layer 3 — 6 columns, Acceptance Criteria — 5 columns; Bounded Contexts Map starts with `#`, `Context ID`, `Spec File`
- Scope status tags: `[MVP]`, `[Backlog + extension point]`, `[Backlog]`, `[Out of Scope]`, and AC category `Extension-Contract`
- EARS keywords (`THE SYSTEM SHALL`, `WHEN`, `IF`, `THEN`, `WHILE`, `WHERE`) and `Given` / `When` / `Then` labels (keep uppercase/canonical tokens intact; write domain clauses in `artifact_language`)

**Read context artifacts (read-only) if present:**
- Resolved `paths.description` — initial product summary and tech stack (treat as a starting draft in `ultra`, not complete behavioral scope)
- Resolved `paths.architecture` — technical stack, chosen pattern, and module rules. In `ultra`, the declared pattern, variant, module boundaries, and dependency rules are **authoritative structural constraints** for context design; only example/template folders with no implementing domain code are unverified hypotheses (they suggest, but do not dictate, bounded contexts)
- Resolved rules hierarchy (`paths.rules_file`, `rules.base`, relevant `rules.<area>`)
- **Optionally read research sources:** the configured `paths.research` file and clearly topic-matching active direct child bundles under `research_bundles_dir`, including every bundle returned by a delegated `/aif-explore` run in this session. Recognize a bundle as active only when its `INDEX.md` contains `<!-- aif:research-mode:ultra -->` exactly once, declares `Status: active`, and links its `RESEARCH.md` from `## Artifact Index`. Use each bundle's Active Summary for strategic context, read its `## Roadmap Handoff` section when present (see [Research delegation and handoff](references/SPEC-RESEARCH-HANDOFF.md)), and read optional C4/ADR/dependency artifacts only for rationale.

**Read `.ai-factory/skill-context/aif-roadmap/SKILL.md`** — MANDATORY if the file exists; apply rules to all outputs and check before saving.

When `paths.specs` exists, run `ai-factory spec status --json` (preferred when available) as the authoritative source for `is_active_spec` (field `active`) and the active context list. If the CLI is unavailable, inspect `<paths.specs>/00-overview.md` directly and note that the CLI probe was skipped.

---

## Step 1: Route Mode

**Deterministic routing helper (preferred when available):** resolve `scripts/roadmap.mjs` beside this installed entrypoint and pipe JSON (`{ args, roadmap_mode, is_active_spec, has_overview, has_roadmap, has_backlog, handoff_mode }`) to `node "<scripts>/roadmap.mjs" route`. Use its returned `{ mode, subcommand, dry_run, target, notes, blockers, required_outputs }`. If `scripts/roadmap.mjs` is unavailable (for example, flat-workflow installs such as Kilo Code where `scripts/` is not copied), apply the routing rules below manually and state that the manual fallback was used. The same manual fallback covers `checkpoint validate|resume` (field and layer-order rules in [Checkpoint schema](references/SPEC-CHECKPOINTS.md)) and `context allocate` (manual algorithm in Mode U2 step 0b).

Parse leading mode and subcommand from `$ARGUMENTS`:

- First strip a standalone `--dry-run` token and remember it for this run: it is a global flag, never a subcommand, `<target>`, `<slug>`, or notes text. Every writing mode below honors it by stopping before any write (including `.drafts/` checkpoints).

- Leading `regular` token → strip `regular` and enter **Regular Mode** (overrides `workflow.roadmap_mode: ultra` for this run).
- Leading `ultra` token → strip `ultra` and enter **Ultra Mode** (overrides `workflow.roadmap_mode: regular` for this run).
- Exact `check` (without leading `ultra`) → enter **Regular Mode 3: Check Progress** (codebase scan against `ROADMAP.md` milestones; when active `paths.specs` exists, note `/aif-roadmap spec-check` if spec audit is also desired). `check` followed by extra tokens is ambiguous (e.g. a typo like `check progress`): ask whether Regular Mode 3 was intended or the text is roadmap notes — never silently treat it as either.
- Leading spec subcommand without `ultra` (`context <slug>`, `update`, `supersede`, `promote`, `spec-check`, `audit`, `accept [<target>]`, `roadmap-sync`, `status`) → automatically route into **Ultra Mode** when `is_active_spec` is true (`<paths.specs>/00-overview.md` exists with BOTH `<!-- aif:spec-mode:modular -->` once outside fenced code blocks and frontmatter AND valid YAML frontmatter `type: spec`) or `workflow.roadmap_mode: ultra`. A no-argument subcommand (`check`, `spec-check`, `audit`, `status`, `roadmap-sync`) followed by free text gets a confirmation question instead of silently ignoring the text. When `is_active_spec` is false and `workflow.roadmap_mode: regular`:
  - A lone keyword token (`status`, `audit`, `spec-check`, `promote`, `supersede`, `context`, `accept`, `roadmap-sync`) → report that no active specs exist in `paths.specs` and offer `/aif-roadmap ultra init` (or stop without mutating files);
  - Keyword plus free text (`audit logging for admin actions`, `accept payments via Stripe`) → treat the whole input as **Regular Mode** notes (pre-ultra behavior), never as an ultra command;
  - `update` → fall back to **Regular Mode** (Mode 1 if `paths.roadmap` is missing, Mode 2 otherwise) and treat the remainder as the requested `ROADMAP.md` changes, preserving pre-ultra behavior; ultra updates require `ultra update` or active specs;
  - `init` without leading `ultra` → treat as free-text vision in **Regular Mode** unless `workflow.roadmap_mode: ultra` (or ask if the user meant `/aif-roadmap ultra init`).
  - `vision` without leading `ultra` → treat as free-text vision in **Regular Mode** (just like `init`) unless `workflow.roadmap_mode: ultra`.
- `--dry-run` on any writing mode (`check`, Regular Mode 1–3, and Ultra `init`, `context`, `update`, `supersede`, `promote`, `accept`, `roadmap-sync`) → run the read-only analysis and interactive questions, do NOT write or update `.drafts/` checkpoints, show any planned research prompts, `/aif-explore` invocations, and expected bundle paths (when research delegation applies) together with the exact planned file writes, `SPEC-*` changes, and `ROADMAP.md` diff (or list of `[x]` marks for `check`), and STOP without writing.
- No leading `regular`, `ultra`, or spec subcommand:
  - Resolve from `workflow.roadmap_mode` (`regular` by default; `ultra` enters **Ultra Mode**).

### Regular Mode Routing
Read in full before proceeding: [Regular roadmap procedures](references/ROADMAP-REGULAR.md).
- If `check` was entered from Step 1 → run Regular Mode 3: Check Progress (requires `paths.roadmap` to exist).
- If `paths.specs` already has active specs (`is_active_spec`: `00-overview.md` has `<!-- aif:spec-mode:modular -->` once and valid frontmatter `type: spec`), read them read-only (honoring `accepted` contracts, flagging `draft` contexts as provisional, ignoring `superseded`) so `ROADMAP.md` milestones stay aligned with `[MVP]`, extension points, domino order, `[Out of Scope]` exclusions, `[Backlog]` deferral, and early `/aif-security-checklist` notes.
- Otherwise run Regular Mode 1 (Create) if `paths.roadmap` is missing, or Regular Mode 2 (Update) if it exists.

### Ultra Mode Routing (`/aif-roadmap ultra ...` or auto-routed spec subcommands)
Parse subcommand from the remainder after optional `ultra`:
- `init [topic/vision]` → **Mode U1: Initialize Spec Overview, Context Map & Sequenced `ROADMAP.md`**
- `context <slug> [notes]` → **Mode U2: 3-Layer Context Specification & Sync `ROADMAP.md`**
- `update <target> [change]` → **Mode U3: Controlled Spec Update & Sync `ROADMAP.md`** (`<target>` is a context slug e.g. `billing`, spec filename `02-billing.md`, `SPEC-*` ID, or `overview`; free text resolves to matching context or asks to disambiguate)
- `supersede <target> [replacement]` → **Mode U3: Controlled Spec Update & Sync `ROADMAP.md`** using the supersede protocol (§1.4 of the update/audit reference): retire an active context or rule in favor of a replacement, never dropping history
- `promote [notes]` (or `update` without `<target>` when `[Backlog]` / `[Backlog + extension point]` items exist) → **Mode U6: Interactive Backlog Promotion & Sync `ROADMAP.md`**
- `update` without `<target>` when no backlog items exist → report that no promotable backlog items remain and ask which `<target>` (`overview` or context slug) to update via Mode U3
- `check`, `spec-check`, or `audit` → **Mode U4: Read-Only Spec Consistency & Drift Audit**
- `status` → **Mode U5: Read-Only Coverage & Scope Summary**
- `accept [<target>]` → **Mode U7: Lifecycle Acceptance (`draft` → `accepted`)**
- `roadmap-sync` → **Mode U8: Idempotent `ROADMAP.md` Regeneration**
- No explicit subcommand:
  - If `<paths.specs>/00-overview.md` does not exist → **Mode U1 (`init`)** using remaining `$ARGUMENTS` as `[topic/vision]`.
  - If `<paths.specs>/00-overview.md` exists with `status: draft` and `paths.roadmap` has no milestones → the previous `init` was interrupted before roadmap generation: offer to **finalize** it via Mode U1 step 0 (resume check) rather than asking for a new action.
  - If `<paths.specs>/00-overview.md` exists and remaining `$ARGUMENTS` contains free-text topic/notes → preserve text and ask whether to treat it as `context <slug>`, `update <target>`, `promote`, or a fresh `init` re-baseline.
  - If `<paths.specs>/00-overview.md` exists and remaining `$ARGUMENTS` is empty → ask user which action to perform (`context`, `promote`, `update`, `spec-check`, `audit`, `accept`, `roadmap-sync`, `status`).

- Every Ultra subcommand that reads specifications (`context`, `update`, `supersede`, `promote`, `accept`, `roadmap-sync`, `check`/`spec-check`/`audit`, `status`) requires `<paths.specs>/00-overview.md`; when it is missing, offer `/aif-roadmap ultra init` and STOP instead of reading a nonexistent overview.

In `HANDOFF_MODE=1` or subagent runs:
- Ultra `check`/`spec-check`/`audit`, `status`, and `roadmap-sync --dry-run` may run read-only.
- Ultra `init`, `context`, `update`, `supersede`, `promote`, `accept`, and writing `roadmap-sync` require interactive user product decisions or explicit approval — never invent product scope, presets, `[MVP]`/`[Out of Scope]` choices, or lifecycle acceptance autonomously. Stop and return unresolved material decisions to the caller.

---

## Legacy `paths.specs` Safety Check (MANDATORY before any write in Ultra Mode)

Historical AI Factory versions documented `paths.specs` as a legacy directory for archived plans (now owned by `paths.archive`). Before creating or modifying files in `paths.specs`:

0. **CLI preflight (preferred when available):** run `ai-factory spec check --dir <paths.specs> --json` and use its exact findings as the authoritative file list: `spec-inactive-dir` (only unmarked legacy files), `spec-invalid-frontmatter` (modular marker but broken/non-spec YAML), `spec-unmarked-file` (legacy markdown), `spec-path-escape` / `spec-broken-symlink` (unsafe paths). If `paths.specs` does not exist yet, skip the CLI preflight (an explicit `--dir` must point at an existing directory) and treat the legacy check as empty. Fall back to the manual `Glob` inspection below only when the CLI is unavailable or exits with an unexpected error, and say which path was taken.
1. `Glob` all `*.md` files inside `paths.specs` (ignore the internal `.drafts/` checkpoint directory, which stores non-markdown session state).
2. If files exist that do not satisfy `is_active_spec` (missing `<!-- aif:spec-mode:modular -->` once outside fenced blocks OR missing valid `type: spec` frontmatter — e.g., legacy implementation plans, notes, or partially marked files):
   - Do **NOT** overwrite, delete, or automatically move those legacy files.
   - Report the exact paths found and ask the user whether to:
     1. Keep them untouched and write new spec files alongside (only if filenames do not collide with `00-overview.md` or `<NN>-<context>.md`),
     2. Stop so the user can move/archive them via `/aif-archive` or manually first, or
     3. Configure a different `paths.specs` directory in `.ai-factory/config.yaml`.
   - In non-interactive / `HANDOFF_MODE=1`, STOP and return the legacy-collision blocker.

---

## Ultra Mode Procedures (Selective Reference Loading)

### Mode U1: Initialize Overview, Context Map & `ROADMAP.md` (`ultra [init]`)
Read in full before starting:
1. [3-layer methodology](references/SPEC-METHODOLOGY.md)
2. [NFR and lifecycle checklist](references/SPEC-NFR-AND-LIFECYCLES.md)
3. [Spec file templates](references/SPEC-TEMPLATES.md)
4. [Research delegation and handoff](references/SPEC-RESEARCH-HANDOFF.md)

Workflow:
0. **Resume check:** two distinct state mechanisms must not be confused:
   - `<paths.specs>/.drafts/overview.json` — the **session checkpoint** (confirmed decisions so far, per [Checkpoint schema](references/SPEC-CHECKPOINTS.md)).
   - `<paths.specs>/00-overview.md` with `status: draft` — the **artifact draft** written at step 6 before `ROADMAP.md` exists (step 8).

   If `.drafts/overview.json` exists from an interrupted session, validate it with `node "<scripts>/roadmap.mjs" checkpoint validate` (per [Checkpoint schema](references/SPEC-CHECKPOINTS.md); without the helper, apply that reference's manual field and layer-order validation), show its confirmed decisions (including any completed `research` prompts and bundles), and ask whether to resume from the first unresolved decision, restart, or discard it. `.drafts/` stores internal `.json` checkpoint state only.

   If `00-overview.md` exists with `status: draft` and `paths.roadmap` has no milestones yet, the previous `init` was interrupted between the artifact draft (step 6) and roadmap generation (step 8): offer to **finalize** (keep the draft, regenerate `ROADMAP.md`, delete the checkpoint) or **restart** — do not treat the draft as a completed overview and do not re-run discovery from scratch without asking.
1. Run the Legacy `paths.specs` Safety Check.
   **Re-baseline guard:** when `00-overview.md` already exists and is active, `init` is a re-baseline, not a fresh start. A `status: draft` overview left by an interrupted `init` (step 0 resume check) is NOT a re-baseline — offer finalize/resume instead. Read the existing overview and contexts first, present an impact summary (contexts kept/added/removed, `[MVP]`/`[Backlog]`/`[Out of Scope]` changes, `accepted → draft` reopenings, roadmap milestones preserved or reordered), and require explicit confirmation. Prefer `update` for incremental changes. On approval, preserve `[x]` roadmap history and accepted contracts unless the owner explicitly reopens them, bump `version`/`updated` on every rewritten file, and add `Spec Changelog` entries. Never overwrite accepted specification content without explicit confirmation.
2. **Evidence & Hypothesis Audit:** Read `$ARGUMENTS`, `DESCRIPTION.md`, `ARCHITECTURE.md`, `RESEARCH.md` (if present), and any active research bundle from Step 0 (including its `## Roadmap Handoff` when present, per [Research delegation and handoff](references/SPEC-RESEARCH-HANDOFF.md)); inspect existing code if not greenfield. Separate **verified domain code** from **setup drafts/starter boilerplate** so early guesses never lock product design.
3. **Intent & Scope Gate (when the topic is broad or benchmark-anchored, e.g., "competitor to X"):**
   - Before running deep market benchmarking, ask 1 focused question to clarify product ambition: (a) modern-stack replacement preserving incumbent ergonomics, (b) category-wide next-gen platform, or (c) focused vertical/niche solution.
4. **Research Completeness Offer & Delegated Research:** After step 3, follow [Research delegation and handoff](references/SPEC-RESEARCH-HANDOFF.md): ask whether research is needed for completeness (even when topic-matching research exists); when accepted, generate 3–5 tailored research prompt variants from `$ARGUMENTS`, the audit context, the Intent & Scope Gate answer, and the system profile, let the user add custom prompt(s) (refining each user input into a research-ready prompt aligned with the context and letting the user confirm the refined version or keep their original wording), let them select **1 to all** variants, and delegate each selected variant to installed `/aif-explore` in explicit `ultra` mode via a real supported skill mechanism that can invoke it (`Skill` when exposed and permitted). If automatic invocation is unavailable or rejected (including user-only `/aif-explore`), show the exact runtime command and complete brief for the user to run, then continue with returned bundles or existing context. Validate each returned active bundle and consume its `## Roadmap Handoff` and Active Summary. On decline or when the user continues with existing context, record consumed Step 0 bundle links in `Research Sources`, or `N/A` when no research bundle was consumed. With `--dry-run`, ask read-only and show planned `/aif-explore` invocations and expected bundle paths. In `HANDOFF_MODE=1`/subagents, return the offer and generated candidate variants as unresolved decisions/blockers.
5. **Adaptive Domain Discovery, Benchmarking & Positioning (before context design):**
   - **Full Benchmarking (broad/greenfield or analog-anchored products):** Use evidence from delegated `/aif-explore` research bundles (`## Roadmap Handoff` and Active Summary) or existing active research; when needed, perform structured comparative analysis offline. Apply the **Anti-Anchoring Rule** (never clone one analog 1-to-1; compare **3–4 modern archetypes** and build a **System Requirements & Solution Options Matrix**).
   - **Fast-Track Discovery (when scope/positioning is already clear):** When the user supplies detailed requirements, existing or delegated research already settled system choices, or the project is a focused internal tool / CLI / library without market competition, skip external competitor matrices (record `N/A — focused/user-specified scope` in `00-overview.md`) and jump directly to confirming remaining boundaries and topology.
   - Ask only unresolved **positioning questions** along separated axes — audience & differentiator, **delivery & tenancy model**, **deployment & scaling topology**, extensibility boundary, and **operational complexity budget** (reuse evidenced answers already present in `$ARGUMENTS`/research; batch independent axes only if the active question tool supports it per `Runtime-aware questions`). Flag incompatible expectations immediately and propose compromises.
6. **Propose Bounded Contexts & Glossary:** Derive contexts from confirmed positioning, paradigm, system decisions, verified codebase, research handoff candidates (present as proposals and confirm with the user), and the declared architecture; confirm boundaries + glossary one decision at a time. **Incremental checkpoint:** once positioning, glossary, and contexts are confirmed, save a `status: draft` checkpoint of `<paths.specs>/00-overview.md` so session interruption cannot lose confirmed decisions. This is the **artifact draft**, distinct from the `.drafts/overview.json` **session checkpoint** (step "Session checkpoint" below): the draft is the spec file itself and is written before `ROADMAP.md`; an interrupted run resumes via the step-0 resume check, which distinguishes "draft written, roadmap missing" (offer finalize) from "only `.drafts/overview.json`" (resume decisions). Example folders with no implementing domain code never override the declared pattern. If agreed contexts or research `### Architecture Conflicts` diverge from the declared `ARCHITECTURE.md` pattern or module rules, do not rewrite architecture from this skill: present the conflict and ask the user to either fit the specification to the architecture or explicitly re-run `/aif-architecture` first; if they choose the architecture change, STOP before writing specs.
7. **Cross-Cutting Requirements:** Confirm concrete rules for auth/sessions, authorization, security/validation, rate limiting, **pagination & limits in all list endpoints/views**, deletion/archiving/snapshot policies, concurrency/idempotency, and observability (applying domain-relevant system profiles such as CLI, SaaS, distributed, content, or financial; reuse evidenced `### Cross-Cutting Constraints` from research) plus any unresolved risks/questions. NFR is the baseline kind; global invariants or other app-wide rules use the same `SPEC-APP-<KIND>-NNN` section.
8. Finalize `<paths.specs>/00-overview.md` (`<!-- aif:spec-mode:modular -->`, `status: draft` until user accepts, with `Research Sources` recording consumed research bundle links or an explicit `N/A` reason) AND generate or update `paths.roadmap` (`ROADMAP.md`, reading existing `ROADMAP.md` first and using the canonical template in `SPEC-TEMPLATES.md`) in dependency order from `[MVP]` capabilities, cross-context domino ordering, `[Backlog + extension point]` seams, and early `/aif-security-checklist` notes (excluding `[Out of Scope]` and `[Backlog]` items). When resuming an interrupted `init` whose `status: draft` overview already exists, reuse the confirmed draft decisions instead of re-running discovery; the remaining work is `ROADMAP.md` generation and finalization only.
9. Offer to immediately specify the first context via Mode U2 (`/aif-roadmap ultra context <slug>`) or stop so the user can review `00-overview.md` and `ROADMAP.md`.

**Session checkpoint:** after each confirmed block (delegated research, positioning, glossary + contexts, cross-cutting requirements), write `<paths.specs>/.drafts/overview.json` conforming to [Checkpoint schema](references/SPEC-CHECKPOINTS.md) (`schema_version: 1`, `mode: "overview"`, `slug: "overview"`, `layer`, `decisions`, `open_questions`, `updated`, and `research` once variants are selected and after each validated bundle per [Research delegation and handoff](references/SPEC-RESEARCH-HANDOFF.md)). With `--dry-run`, never write or delete checkpoints. Validate with `roadmap.mjs checkpoint validate` (or the manual rules in `SPEC-CHECKPOINTS.md` when the helper is unavailable) and delete the checkpoint only after `00-overview.md` and `ROADMAP.md` are written successfully — via `roadmap.mjs checkpoint delete <file>` when the helper is available, never with a bare `rm`.

### Mode U2: 3-Layer Context Specification (`ultra context <slug>`)
Read in full before starting:
1. [3-layer methodology](references/SPEC-METHODOLOGY.md)
2. [NFR and lifecycle checklist](references/SPEC-NFR-AND-LIFECYCLES.md)
3. [EARS and GWT specification guide](references/SPEC-EARS-AND-GWT.md)
4. [Spec file templates](references/SPEC-TEMPLATES.md)
5. [Research delegation and handoff](references/SPEC-RESEARCH-HANDOFF.md) — when Step 0 found relevant research (or `00-overview.md` `Research Sources`) for this context, or when offering delegated research in Layer 1
6. [Checkpoint schema](references/SPEC-CHECKPOINTS.md)

Workflow:
0. **Resume check:** if `<paths.specs>/.drafts/<slug>.json` exists from an interrupted session, validate it with `node "<scripts>/roadmap.mjs" checkpoint validate` (without the helper, apply the manual field and layer-order rules in [Checkpoint schema](references/SPEC-CHECKPOINTS.md)), show its confirmed layer decisions, and ask whether to resume from the first unresolved layer, restart, or discard it. `.drafts/` stores internal `.json` checkpoint state (do not place `.md` files there; spec discovery flags nested markdown files).
0b. **Existing context guard:** check whether `<NN>-<slug>.md` already exists in `paths.specs`. If `status: accepted`, STOP and offer `update <slug>` (reopening requires explicit confirmation and a `Spec Changelog` entry). If `status: draft`, ask whether to run `update <slug>`, resume from checkpoint, or start fresh. When creating a new file, allocate `<NN>-<slug>.md` with `node "<scripts>/roadmap.mjs" context allocate <paths.specs> <slug>` (never reuse numbers from `superseded` files; `app` / `APP` is reserved). Without the helper, allocate manually: scan `paths.specs` for `<NN>-*.md` files (including valid symlinked spec files, matching spec discovery), take the highest leading number + 1 zero-padded to two digits, validate the slug as lowercase alphanumeric segments joined by single hyphens (`^[a-z0-9]+(-[a-z0-9]+)*$` — no leading, trailing, or doubled hyphens), set `id: spec-<slug>`, and derive the context code as the slug uppercased without hyphens (uppercase `[A-Z0-9]`, `APP` reserved) — on any slug/id/code collision with an existing spec, stop and ask for an explicit distinct value.
1. Run the Legacy `paths.specs` Safety Check. Ensure `<paths.specs>/00-overview.md` exists (if missing, run `ultra init` or confirm creating overview first). Read `00-overview.md` and only sibling `<NN>-*.md` files linked via `depends_on` or `Cross-Context Interactions` (avoid loading unrelated context files) to detect cross-context dependencies.
2. **Layer 1 (Work Model & Presets):** Reuse evidenced research handoff constraints and presets where present (if missing and needed, offer delegated research per Mode U1 / [Research delegation and handoff](references/SPEC-RESEARCH-HANDOFF.md)); present 2–4 business modes/presets from basic to advanced and get user selection. After confirmation, checkpoint confirmed decisions to `<paths.specs>/.drafts/<slug>.json` (`layer`, `decisions`, `open_questions`, `updated`).
3. **Layer 2 (Core Functionality & Domino Effect):** Use evidenced `### Solution Options` and unresolved risks from relevant research bundles; present implementation options with pros/limitations and **cross-context domino impact** on sibling contexts; confirm choices, then update the checkpoint.
4. **Layer 3 (Extensions & Scope Triage):** Classify optional capabilities as `[MVP]`, `[Backlog + extension point]` (exact MVP stub/port/event/column), `[Backlog]`, or `[Out of Scope]`; update the checkpoint.
5. **Hidden Requirements & Lifecycle Probe:** Define State Machines (states, allowed transitions + guards, **explicitly forbidden transitions**), deletion/archiving/snapshot rules, concurrency protections, and context NFRs (reuse evidenced `### Cross-Cutting Constraints` from research). Check logical consistency against sibling contexts and `00-overview.md`.
6. **Formalize:** Author EARS requirements (`SPEC-<CTX>-REQ-*`, `SPEC-<CTX>-INV-*`, `SPEC-<CTX>-NFR-*`), extension contracts (`SPEC-<CTX>-EXT-*` for `[Backlog + extension point]` items), and `Given / When / Then` acceptance criteria (`SPEC-<CTX>-AC-*`) with verification methods.
7. Keep the written status as `draft`; acceptance is a separate owner-approved step (`/aif-roadmap accept`, Mode U7). Write `<paths.specs>/<NN>-<slug>.md`, synchronize `00-overview.md` (context table, domino matrix, scope register, glossary, `affects` links), update `paths.roadmap` (`ROADMAP.md`) so milestones follow the confirmed delivery sequence, `[MVP]` scope, extension seams, and `SPEC-*` references, then delete the session checkpoint (`roadmap.mjs checkpoint delete <file>` when the helper is available). With `--dry-run`, show the exact planned file contents and roadmap diff, and stop without writing or deleting the checkpoint.

### Mode U3: Controlled Spec Update (`ultra update <target>` / `supersede <target>`)
Read in full before starting:
1. [Update and audit protocol](references/SPEC-UPDATE-AND-AUDIT.md)
2. [EARS and GWT specification guide](references/SPEC-EARS-AND-GWT.md)

Workflow:
1. Run the Legacy `paths.specs` Safety Check. Read `00-overview.md`, target context(s), `paths.roadmap`, and scan active plans (`paths.plan`, `paths.plans/*.md`, `paths.plans/*/index.md`) in read-only mode for affected `SPEC-*` IDs.
2. Run `ai-factory spec impact <target> --json` first (preferred when available) and feed its `affected*` fields into the cross-context domino & contradiction analysis and Impact Summary.
3. Present exact proposed changes, affected `SPEC-*` IDs, roadmap milestone impacts, and active plans that will hit `WARN [spec-drift]`; require **explicit user approval** before any write. With `--dry-run`, stop after this presentation and write nothing.
4. Update every modified `<NN>-<context>.md` (`version`, `updated`), `00-overview.md` (`version`, `updated`, `Spec Changelog`), and `paths.roadmap` (only if milestone sequence or `[MVP]` scope changed, reading `ROADMAP.md` first and preserving completed `[x]` history and `## Completed` table) using the transactional write/recovery flow in `SPEC-UPDATE-AND-AUDIT.md`. Never silently rewrite active plans — instruct the user to rebase via `/aif-improve` or `/aif-plan`.
5. For an explicit `supersede <target>`, follow §1.4 of `SPEC-UPDATE-AND-AUDIT.md` in addition to steps 1–4: resolve the retired artifact and its replacement, record the supersede links in frontmatter, mirror the lifecycle in `00-overview.md` and `ROADMAP.md`, and never leave the old contract active or the replacement unlinked.

### Mode U4 & U5: Read-Only Audit (`spec-check` / `audit` / `ultra check`) & Summary (`status`)
Read in full before starting:
- [Update and audit protocol](references/SPEC-UPDATE-AND-AUDIT.md)
- For `spec-check` / `audit` / `ultra check`, also read [NFR and lifecycle checklist](references/SPEC-NFR-AND-LIFECYCLES.md).

Both `spec-check` (`audit`, `ultra check`) and `status` are strictly **read-only** (no file edits). `spec-check` audits spec integrity, `[MVP]`/`[Backlog + extension point]` coverage, NFRs, vague EARS wording, `ROADMAP.md` sequence and `Target Milestone` alignment, plus `ai-factory spec check`, `ai-factory spec trace --strict --json` (authoritative traceability check), and `ai-factory audit-artifacts` metadata (explicitly reporting skipped checks rather than claiming full pass if CLI binaries are unavailable). `status` builds its summary table from `ai-factory spec status --json` (context scope counts and active-plan normalized `## Spec Context` `SHA256` drift).

The `Bash(ai-factory spec *)` grant is read-only: run only `ai-factory spec check`, `ai-factory spec hash`, `ai-factory spec status`, `ai-factory spec trace`, `ai-factory spec impact`, and `ai-factory spec pin --check`. Never run `ai-factory spec pin` without `--check`; it writes `## Spec Context` into plans, which this skill does not own.

### Mode U6: Interactive Backlog Promotion (`promote`)
Read in full before starting:
1. [Update and audit protocol](references/SPEC-UPDATE-AND-AUDIT.md)
2. [EARS and GWT specification guide](references/SPEC-EARS-AND-GWT.md)

Workflow:
1. Run the Legacy `paths.specs` Safety Check. Scan `00-overview.md` and all `<NN>-*.md` context files for `[Backlog + extension point]` and `[Backlog]` capabilities. If none exist, report that all cataloged items are already active or excluded, and stop.
2. Present a numbered list grouped by context (with `EXT` seam IDs and dependencies) and let the user select which items to promote into the next delivery wave via `AskUserQuestion` (multi-select when supported, or numbered selection).
3. Run `ai-factory spec impact <target> --json` first (preferred when available) to include `affected*` items, then perform the Mode U3 Controlled Update domino/drift check, **dependency-closure check** (`depends_on` must be active or included in the promoted wave), and Impact Summary confirmation; promote selected items to active `[MVP]` scope (with `Target Milestone`), author/refine missing EARS `REQ`/`INV` and `Given / When / Then` `AC` criteria, bump `version` and `updated` on every modified `<NN>-<context>.md` plus `00-overview.md` (`version`, `updated`, `Spec Changelog`), and add/order corresponding `- [ ]` milestones in `paths.roadmap` (`ROADMAP.md`, preserving `[x]` history and `## Completed` table). With `--dry-run`, present the promotion wave, dependency closure, and exact planned writes, then stop without writing.

### Mode U7: Lifecycle Acceptance (`accept [<target>]`)
Read in full before starting: [Update and audit protocol](references/SPEC-UPDATE-AND-AUDIT.md) (section 1.2).

Workflow:
1. Run the Legacy `paths.specs` Safety Check (read-only preflight). Resolve `<target>`: `overview`, a context slug / `<NN>-<slug>.md`, a `SPEC-*` ID, or `all`; ask when omitted or ambiguous.
2. Verify the target is active and `draft` (already `accepted` → report and stop; `superseded` → refuse). Run `ai-factory spec check` (or the Mode U4 manual audit) and list every remaining `Open Questions`, blocking `FAIL`, and `WARN` finding for the target.
3. Do not accept while blocking findings or open questions remain: route the user to `update <target>` first unless they explicitly override with a documented rationale.
4. Present the exact status transition(s), affected files, `version` bump, and the `Spec Changelog` entry (author/session, date, rationale). Require explicit user/owner confirmation; never infer approval from completeness.
5. On approval: set `status: accepted`, bump `version`/`updated`, append the changelog entry, and mirror the status in the `00-overview.md` Bounded Contexts Map when a context changes. Acceptance never changes scope or milestone order (use `roadmap-sync` if it did). Because `status` is part of the normalized spec hash, the final report must list active plans pinned to the target that will now hit `WARN [spec-drift]` and recommend re-pinning them (`/aif-improve` or the plan's pin step) before implementation continues.
6. In `HANDOFF_MODE=1` or subagent runs, never accept autonomously: return the proposed transition as a blocker for the owner. With `--dry-run`, stop after step 4.

### Mode U8: Idempotent `ROADMAP.md` Regeneration (`roadmap-sync`)
Read in full before starting: [Update and audit protocol](references/SPEC-UPDATE-AND-AUDIT.md) (section 1.3) and [ROADMAP format](references/ROADMAP-FORMAT.md).

Workflow:
1. Run the Legacy `paths.specs` Safety Check (read-only preflight). Read `00-overview.md`, all active `<NN>-*.md`, and `paths.roadmap`.
2. Compute the desired milestone sequence from `[MVP]` capabilities, `Target Milestone`, cross-context `depends_on`/domino order, extension seams, and early security notes, following `ROADMAP-FORMAT.md`. Never include `[Out of Scope]` or unpromoted `[Backlog]`.
3. Match existing milestones by `(Specs: ...)` IDs first, then by normalized title. Preserve every `[x]` milestone and `## Completed` row verbatim; never re-open completed work. Report unmatched completed milestones instead of deleting them.
4. Present the exact diff (added / reordered / retitled / unchanged). If nothing differs, report that `ROADMAP.md` is already in sync and write nothing (idempotency).
5. Require explicit confirmation before writing. With `--dry-run` or in `HANDOFF_MODE=1`, stop after the diff.

---

## Critical Rules & Artifact Ownership

1. **Ownership boundary:** `/aif-roadmap` owns `paths.roadmap` (`ROADMAP.md`) across all modes and `paths.specs/*` (`00-overview.md`, `<NN>-<context>.md`) in `ultra` mode. Downstream commands (`/aif-plan`, `/aif-improve`, `/aif-implement`, `/aif-verify`, `/aif-review`) keep `paths.specs/*` **strictly read-only**; `/aif-implement` may only mark completed `[x]` milestones in `ROADMAP.md` when evidence is clear. `/aif-archive --roadmap` removes `[x]` lines while keeping `## Completed`; rows in `## Completed` represent finished work, so `roadmap-sync` and Mode U1 must never re-add them as `- [ ]`.
2. **`ROADMAP.md` is the source of truth for milestone history:** Always read `paths.roadmap` before modifying it, preserve completed `[x]` milestones and the `## Completed` table, and confirm removals before editing.
3. **Milestones stay high-level:** `ROADMAP.md` sequences major capabilities/milestones (`5–15` items); granular implementation tasks live in `/aif-plan`.
4. **NO implementation / no plan creation:** after finalizing or updating specs and `ROADMAP.md`, recommend `/aif-plan` (or `/aif-architecture` if contexts diverged) and stop.
5. **Research delegation:** Delegate research to `/aif-explore` and follow [Research delegation and handoff](references/SPEC-RESEARCH-HANDOFF.md).
