[← Subagents](subagents.md) · [Back to README](../README.md) · [Quality Gates →](quality-gates.md)

# Core Skills

**Config-aware skills read `.ai-factory/config.yaml` at startup** to resolve paths, language settings, workflow preferences, and rules hierarchy.

The current config-aware set is `/aif`, `/aif-plan`, `/aif-implement`, `/aif-verify`, `/aif-commit`, `/aif-review`, `/aif-rules-check`, `/aif-roadmap`, `/aif-explore`, `/aif-loop`, `/aif-rules`, `/aif-architecture`, `/aif-docs`, `/aif-fix`, `/aif-improve`, `/aif-evolve`, `/aif-skills-audit`, `/aif-quality-setup`, `/aif-transfer`, `/aif-reference`, `/aif-distillation`, `/aif-security-checklist`, `/aif-qa`, `/aif-qa-check`, `/aif-archive`, and `/aif-warmup`.

`/aif` is also the primary writer for `config.yaml`: the initial file comes from the commented template, and setup reruns update only managed keys while preserving comments, unrelated manual edits, and `rules.<area>` entries owned by `/aif-rules`.

Config-agnostic built-ins in the current model: `/aif-best-practices`, `/aif-build-automation`, `/aif-ci`, `/aif-dockerize`, `/aif-grounded`, and `/aif-skill-generator`.

Other skills are intentionally config-agnostic for now and rely on repository context, explicit arguments, or fixed non-configurable paths such as `skill-context`. See [Configuration](configuration.md) for the current schema and its limits.

## Questions Across Runtimes

`AskUserQuestion` and `Questions` in workflow examples describe a user decision;
they do not promise that either tool exists. Use a question tool only when the
current session exposes and permits it, following its actual schema and mode
restrictions. Do not guess tool aliases or assume `questionnaire` is portable.
A review report's **Questions** section is ordinary report content.

Ask one focused question at a time with labelled options, in `language.ui` when
configured. Native batching is allowed only for independent questions when the
tool supports it. Open-ended input uses native free-text support or plain text
when the schema cannot represent it.

If no usable tool exists, ask the same question as plain text
with numbered choices and accept a free-text answer. Pause actions that depend
on the answer; independent read-only investigation can continue. An unavailable
UI does not mean the session is autonomous.

Cancellation, an empty response, a preselected option, and elapsed time are not
answers or approvals. Reuse decisions already supplied in the conversation.

Background workers and subagents return questions to their parent rather than
prompting the user. Explicit non-interactive workflows use their declared
defaults for optional preferences and report assumptions. Required approvals
and material scope/behavior choices remain blockers when unresolved; existing
blocked-result and quality-gate formats are preserved.

Every bundled skill with a user-decision or exceptional clarification path embeds
this contract, so each can be installed independently. The non-interactive
`/aif-best-practices` reference has no question workflow. Skill authors can copy the shared [question-delivery
snippet](../skills/aif-skill-generator/references/BEST-PRACTICES.md#runtime-aware-questions)
into other interactive skills.

`/aif-skill-generator` applies this contract before
mode selection, including URL-based Learn Mode, and embeds it in every generated
interactive skill. Runtime-specific historical examples such as
[#62](https://github.com/lee-to/ai-factory/issues/62) do not replace the current
session's tool definitions.

The policy governs delivery, including questions in linked references; it does
not add questions or remove workflow-specific approvals. `/aif-warmup` still asks
only when the project root cannot be identified. `/aif-loop` still requires its
setup confirmations and cleanup approval; prompt-supplied values are drafts.
QA agent mode can remain interactive with its supervising user, while an actual
background/non-interactive caller receives unresolved required decisions as
blockers. Logical question batches are delivered individually when the native
tool cannot represent them. Config-agnostic skills use the conversation language
without reading configuration just for question delivery.

`scripts/test-runtime-questions.mjs` checks the bundled inventory and renders each
consumer through every built-in profile, including flat workflows. These are
instruction and rendering checks, not a claim of live native UI compatibility.

## Workflow Skills

Planning and implementation reuse existing project commands through the read-only
[command catalog](configuration.md#project-command-catalog) when available/permitted,
with bounded manifest reading as a fallback. They preserve command ID, CWD and source
revision, resolve ambiguities, and report actual execution separately from discovery.

These skills form the core development loop. See [Development Workflow](workflow.md) for the full diagram and how they connect.

`/aif`, `/aif-implement`, `/aif-verify`, and `/aif-fix` keep mode dispatch, ownership, integrity checks, and stop conditions in their entrypoints. Detailed procedures and templates live in their `references/` directories. Read each reference in full only for its stated route, before the dependent step; missing required references stop that step.

Listing/status, inline implementation, recovery, completion, and plan-first fixes do not preload unrelated procedures. Managed extension overrides remain in the entrypoint and retain their precedence; project skill-context overrides still apply to all outputs.

Reference names are distinct across these skills so flat workflow installs can share a references directory. Codex, KiloCode workflow, and Qwen installations render command invocation prefixes in Markdown references as well as the entrypoint.

The shared machine-readable gate contract and `aif-gate-result` JSON blocks retain canonical command identifiers. Helpers and data files retain their original bytes; template variables in Markdown still use the selected runtime's paths.

From the AI Factory source checkout, run `node scripts/measure-skill-entrypoints.mjs --baseline <pre-refactor-commit>` for a reproducible package instruction footprint (add `--json` for per-file evidence). It counts UTF-8 bytes/lines for each entrypoint and the full declared reference set of each route.

It excludes extension injections, project/source context, executable helpers, tokenization, and actual model behavior. Full sessions may combine routes; shorter entrypoints alone do not prove lower total context usage.

Run `npm run test:selective-references` in that checkout for installation/update and route-boundary checks.

### `/aif-swarm [start <goal> | status | pause | resume | cancel | inspect | logs] [run-id]`

Prepare and operate a bounded autonomous parallel run. Reads config-aware project
context and preserves user-owned `.ai-factory/swarm.yaml`. The skill delegates
scheduling, leases, worktrees and integration to `ai-factory swarm`; it never
creates a second native-agent scheduler. Startup needs concrete criteria, authorized
checks and tool permissions. SQLite and PostgreSQL share a versioned API for Handoff.
A passing integration, independent verifier and final owner approval are required.
See [Swarm Runtime](configuration.md#swarm-runtime) for setup and limitations.

### `/aif-warmup`
Load the essential project context before starting work:
```
/aif-warmup
```
- Reads configured DESCRIPTION, ARCHITECTURE, ROADMAP, RESEARCH, and the complete scoped rules hierarchy, plus applicable `AGENTS.md` files
- Resolves custom paths from project root and carries relevant language, git, and workflow preferences into the handoff
- Loads extra engineer-selected files or directories from `warmup.paths`; directory scans are recursive and text-only
- Summarizes active research bundles without loading unrelated supporting artifacts
- Changes nothing and stops at a self-contained handoff, making the warmed session suitable for continuing or forking

### `/aif-explore [regular|ultra] [topic or plan name]`
Explore ideas, constraints, and trade-offs before planning:
```
/aif-explore real-time collaboration
/aif-explore the auth system is getting unwieldy
/aif-explore add-auth-system
/aif-explore ultra partner order synchronization
```
- Uses a thinking-partner mode: open questions, option mapping, and ASCII visualization
- Reads project context from the resolved description, architecture, rules, and research artifacts plus active plan files when present
- Uses `language.ui` for user-facing exploration responses, `language.artifacts` for persisted `paths.research` snapshots and derived ultra bundles, and `language.technical_terms` to preserve commands, paths, identifiers, config keys, and machine-readable research metadata where required
- Does **not** implement code in this mode; when direction is clear, move to `/aif-plan`
- Can optionally persist exploration context to `paths.research` (default: `.ai-factory/RESEARCH.md`) so you can `/clear` and still feed results into `/aif-plan`
- Before presenting any persisted regular or ultra update, checks the saved research without relying on chat memory: the Active Summary must be self-contained, must not silently contradict durable research, and quoted mismatches must be resolved or made explicit in `Open questions`. Runtimes with fresh-context delegation use it; direct checking is the portable fallback.
- A leading `ultra`, `workflow.explore_mode: ultra`, or a delegated `/aif-roadmap` research brief opts into a persistent bundle; a leading `regular` overrides config. Ultra persists `<parent(paths.research)>/research/<english-topic-slug>/`. Every bundle has `INDEX.md` + compatible `RESEARCH.md`; C4 Context/Container/Component, ADR, and dependency graph files are added only when evidence meets their complexity signals.
- Accepts delegated `/aif-roadmap ultra` research briefs as explicit ultra requests, writing the selected bundle. When a brief or user request asks for it, `RESEARCH.md` includes an optional `## Roadmap Handoff` before `## Sessions` with exact evidence-backed headings (`Positioning & Boundaries`, `Market Landscape`, `Solution Options`, `Bounded Context Candidates`, `Glossary Candidates`, `Cross-Cutting Constraints`, `Architecture Conflicts`, `Open Questions & Risks`) or `N/A — <reason>`, while material conclusions also stay in the Active Summary.
- Keeps `RESEARCH.md` Active Summary as the sole planning input. In ultra mode, summary claims need self-contained supporting passages, and supporting diagrams and decisions must promote material conclusions into that summary instead of silently expanding plan scope.
- On explicit request, tracks source-linked hypothesis cards and revision-bound observations in the selected `RESEARCH.md`, preserving source conditions and redaction. Planning acceptance, implementation completion, and outcome are separate; no new command/runner or default stage. See [Optional Project Hypotheses](research.md#optional-project-hypotheses).
- Best when the problem is still fuzzy: requirements unclear, trade-offs unresolved, or you want to inspect the codebase before choosing a direction

### `/aif-plan [fast|full|full-stay|ultra] <description>`

With tests enabled and a runnable test boundary, planning recommends task-based TDD for business rules, money, security, parsers and API behavior. Layout, docs and configuration-only work generally use implementation-first. Handoff applies the recommendation to unspecified preferences. Explicit choices and project requirements take precedence.

Plans implementation for a feature or task:
```
/aif-plan Add user authentication with OAuth       # Uses config, otherwise asks which mode
/aif-plan fast Add product search API              # Quick plan, no branch
/aif-plan full Add user authentication with OAuth  # Full plan; branch is optional
/aif-plan full-stay Add OAuth login in shared checkout  # Full plan; never switches branches
/aif-plan ultra Rebuild billing around a ledger    # Exhaustive multi-file plan bundle
/aif-plan full +coupling Change receipt pricing   # Optional boundary analysis
```

`+coupling` is off by default and independent of fast/full/full-stay/ultra. In the leading
option segment, it loads the self-contained [planning methodology](../skills/aif-plan/references/COUPLING-PLAN.md)
to compare producer/consumer boundaries and alternatives with their costs inside
the ordinary plan. It does not invoke review or refactor code. Literal occurrences
after the description starts remain part of the exact Original Request:
`full Add +coupling receipt` keeps `Add +coupling receipt` and leaves the lens off.

Four modes:
- **Fast** — no git branch, saves plan to `paths.plan` (default: `.ai-factory/PLAN.md`), asks fewer questions
- **Full** — asks about testing/logging/docs policy, saves plan to `paths.plans/<branch-or-slug>.md` (or `paths.plans/<NNNN>_<branch-or-slug>.md` when `workflow.plan_id_format: sequential` is enabled — see [Plan Files](plan-files.md)), and creates a git branch only when `git.enabled=true` and `git.create_branches=true`
- **Full-stay** — the full plan flow selected with a leading `full-stay` token: same questions and artifact shape as Full, but `full_stay=true` means it never creates or switches git branches or worktrees regardless of `git.enabled`/`git.create_branches`, and the plan stem is the description slug (a `workflow.plan_id_format: sequential` prefix still applies)
- **Ultra** — uses the full-mode preferences and optional branch/worktree flow,
  but writes `paths.plans/<id>/index.md` plus one deeply specified
  `phase-NN-*.md` file per phase. It is designed for a stronger planning model
  to remove implementation ambiguity before a smaller model writes code.
  Its entrypoint contains the stable untranslated
  `<!-- aif:plan-mode:ultra -->` discovery marker.

A leading mode token overrides `workflow.plan_mode` (`ask`, `fast`, `full`,
`ultra`). `full-stay` is a leading-token-only variant of full: it runs the full
plan flow with `full_stay=true`, never creates or switches git branches or
worktrees regardless of git config, and is not a `workflow.plan_mode` value.
With the default `ask`, a call without a mode keeps the full/full-stay/fast
question (fast in non-interactive Handoff mode). Ultra is opt-in via the token
or config. See [Command defaults](config-reference.md#command-defaults).
If the description comes from a research Active Summary, keep the resolved mode
(including configured ultra) without asking for the mode again.

**Non-interactive prompts** — there is no `--no-ask` flag. A leading mode token
or `workflow.plan_mode` removes the mode question, and stating the optional
preferences in the request removes the Step 1.3 questions because an answer
already given in the session is not asked again. Declaring non-interactive
explicitly makes every optional preference fall back to its default and turns
remaining required decisions into reported blockers:

```
/aif-plan full-stay Add OAuth login.
Non-interactive: do not ask questions. Defaults: tests yes, standard logging,
docs yes, incremental commits, implementation-first, no roadmap linkage.
Do not invent scope for unresolved required decisions; report them as blockers.
```

`full-stay` also skips the branch question. `HANDOFF_MODE=1` is the formal
switch (autonomous Handoff agent: no `AskUserQuestion`, `ask` mode falls back to
fast, `blocked_external` outcome), but it enables Handoff branch and MCP
semantics. Required approvals and material scope choices still block in every
mode; see [Questions Across Runtimes](#questions-across-runtimes) and
[command defaults](config-reference.md#command-defaults).

All modes explore your codebase for patterns, create tasks with dependencies,
and include commit checkpoints for 5+ tasks. In ultra, `index.md` is the only
task-progress source; phase files own implementation detail, not checkboxes.

If the user supplied a planning request, `/aif-plan` saves it verbatim in the
plan entrypoint as `Original Request`. This block is raw source input, not
generated artifact prose; downstream plan rewrites must preserve it exactly
even when `language.artifacts` differs. It is omitted only when the plan is
created solely from `RESEARCH.md` without an explicit user request.

If a relevant configured or marked ultra-bundle `RESEARCH.md` exists, `/aif-plan` may read its `Active Summary` as optional context. It selects at most one source, never by recency alone. It includes `Research Context` only when research content influenced the generated plan.

When `paths.specs` contains active Domain-Driven Specifications (or `workflow.spec_policy` is `recommended` / `required`), `/aif-plan` enforces the No-Silent-Assumptions Gate (stopping with `ERROR [spec-gap]` / `ERROR [spec-missing]`, or `blocked_external` in `HANDOFF_MODE=1`, instead of guessing missing product rules or building unconfirmed `draft` contracts under `required` policy) and writes `## Spec Context` (deterministically via `ai-factory spec pin` / `ai-factory spec hash`) with spec paths, version, status, normalized `SHA256`, `In-Scope Requirements`, `Extension Points Reserved`, `Deferred (Backlog)`, `Excluded (Out of Scope)`, and `Overridden Global Requirements` when a pinned context overrides an APP requirement. See [Domain Specifications](specs.md).

Linked plans include the exact `Source:` path with revision metadata so downstream skills treat the embedded context as committed requirements and warn if live research or specs have drifted.

If the resolved roadmap artifact exists, `/aif-plan` may also capture a `Roadmap Linkage` section (primary milestone, any additional selected milestones, and brief rationale) to make milestone alignment explicit.

Full and ultra plans ask for commit strategy and development methodology,
including TDD granularity. Commits use either classic `## Commit Plan` groups or
explicit marked tasks according to `workflow.plan_structure`; deferred
strategies are executed only after implementation, test, and documentation work
is complete. Machine-readable settings labels stay untranslated so
`/aif-implement` can enforce TDD across localized plans.
With deferred commits and `Docs: yes`, the plan reserves a documentation task;
`/aif-implement` runs `/aif-docs` before commits and stops if its diff falls
outside the reserved group.

Plan prompts and summaries use `language.ui`; saved plan artifacts use `language.artifacts` and preserve commands, paths, branch names, identifiers, config keys, and raw errors according to `language.technical_terms`.

**Parallel mode** — work on multiple features simultaneously using `git worktree`:
```
/aif-plan full --parallel Add Stripe checkout
```
- Creates a separate working directory (`../my-project-feature-stripe-checkout`)
- Copies AI context files (`.ai-factory/`, `.claude/`, `CLAUDE.md`)
- Each feature can run in its own agent session without switching other sessions' branches

Before runtime-dependent tasks start, parallel planning uses the read-only
[`worktree-check` diagnostic](configuration.md#worktree-readiness-diagnostic) on
selected existing checkouts. Static resource conflicts and unknown configuration
require scoped owner remediation or serial runtime execution; separate worktrees
alone do not prove runtime isolation. Source editing may continue independently.

**Manage parallel features:**

```
/aif-plan --list                          # Show all active worktrees
/aif-plan --cleanup feature/stripe-checkout # Remove worktree and branch
```

All `/aif-plan` modes apply a mandatory [meaning-preservation gate](plan-files.md#meaning-preservation-in-requirement-rewrites) when turning requirements into tasks, including requirements from the user request without existing requirement artifacts. The verdict precedes presentation of the plan and any readability assessment.

### `/aif-plan-overview [@path | plan-name | --archived]`

Read-only explanation of an existing fast/full/ultra/fix plan, with its declared
file map. Automatic discovery matches implementation priority; explicit names also
search the archive and ambiguous active/archive copies require a choice.

```text
/aif-plan-overview
/aif-plan-overview @.ai-factory/plans/0007_feature-auth
/aif-plan-overview feature-auth
/aif-plan-overview --archived
```

Reads single-file plans or ultra `index.md` completely. For linked ultra phases it
reads only titles, objectives and file-change tables, not implementation bodies.
Reports supplied settings, task progress/dependencies, decisions/out-of-scope,
commits, questions and roadmap linkage without inventing missing sections.

The
optional isolated stdlib Python helper formats deduplicated planned paths, expands
literal braces, preserves phase/task/action references and collapses folder chains;
manual rendering works without Python. Globs/placeholders remain declarations.

It does not update checkboxes, sync Handoff, invoke fix, or verify execution. See
[Plan overview](plan-files.md#read-only-plan-overview).

### `/aif-roadmap-next [fast | full | ultra]`

Recommends the next scope from `ROADMAP.md`, considering dependencies, active plans
and coarse S/M/L/XL estimates (1/2/3/4+ points). Default capacity is fast=1,
full=2, ultra=3. It starts with the first ready unclaimed milestone and adds only
related ready work that fits. Oversized work is proposed alone with split/ultra
advice; incomplete dependencies are not treated as completed inside a proposal.

```text
/aif-roadmap-next
/aif-roadmap-next fast
```

Reports the proposal, existing code, exclusions, up to two alternatives and remaining
milestone statuses. `Milestone:` / `Also completes:` in active plan linkage reserve
work; completed-but-unreconciled plans, including archived plans, also prevent duplicate recommendations. It
offers finishing an unfinished plan first.

Only an explicit scope/mode/start choice
can hand off to installed `/aif-plan`; otherwise all artifacts remain read-only.
Grouped handoff carries a primary `Milestone:` and the remaining `Also completes:`
names into the new plan in every mode, preserving claims without editing existing plans.
The copyable request includes the roadmap source and an explicit ordered milestone
list, so a fresh session receives the same selection. The planner retains the full
selection; completion and verification check each linked milestone independently.

Both advisors read clear localized plan headings and labels, including task progress
and primary/additional milestone linkage in active and archived plans. Ambiguity
keeps progress/claims uncertain rather than making work ready again.

Unavailable UI uses plain-text choices; background runs return pending choices.
See [roadmap-next settings](config-reference.md#roadmap-next-defaults) for fallback
precedence, user-owned capacities and invalid-value behavior.

### `/aif-roadmap [regular|ultra|init|context <name>|promote|update [<target>]|supersede <target>|accept [<target>]|roadmap-sync|spec-check|audit|status|check|vision]`
Creates or updates a strategic project roadmap, or runs `ultra` mode to author Domain-Driven Technical Specifications in `paths.specs` and sequence `ROADMAP.md` from them:
```
/aif-roadmap                              # Analyze project and create/update roadmap (regular)
/aif-roadmap SaaS for project management  # Create roadmap from vision
/aif-roadmap check                        # Auto-scan codebase, mark done milestones
/aif-roadmap ultra                        # Interactive Domain-Driven specs + sequenced ROADMAP.md
/aif-roadmap context billing              # Add/deepen bounded context (auto-routed when 00-overview.md exists)
/aif-roadmap promote                      # Interactively promote [Backlog] items to active scope + ROADMAP.md
/aif-roadmap accept billing               # Confirm draft → accepted lifecycle after review (owner approval)
/aif-roadmap roadmap-sync                 # Idempotently rebuild ROADMAP.md ordering from specs, preserving [x] history
/aif-roadmap spec-check                   # Validate EARS/GWT format and cross-context consistency (also `ultra check` / `audit`)
/aif-roadmap update billing --dry-run      # Preview planned writes and ROADMAP.md diff without modifying files
/aif-roadmap supersede billing            # Retire a context/rule in favor of its replacement, preserving history
/aif-roadmap status                       # Read-only coverage summary and active revisions
```
- **Regular mode:** reads resolved description, architecture, and (when present) `paths.specs` read-only to align milestones with `[MVP]` capabilities, extension points, cross-context dependencies, and `[Out of Scope]` boundaries; treats `vision` (and `init` without leading `ultra`) as free-text vision in regular mode; without active specs a spec keyword followed by free text (`audit logging ...`) also stays regular notes while a lone keyword reports that no active specs exist; `check` plus extra tokens asks for confirmation instead of silently scanning; supports `check` for automated codebase progress scanning; honors `--dry-run` across Regular Mode 1–3 and `check` (showing proposed `ROADMAP.md` diff or `[x]` marks without writing)
- **Ultra mode** (leading `ultra` token, `workflow.roadmap_mode: ultra`, or automatically for `context`/`promote`/`update`/`supersede`/`spec-check`/`audit`/`accept`/`roadmap-sync`/`status` once `00-overview.md` exists; leading `regular` overrides config): decomposes the product into bounded contexts (`00-overview.md` + `<NN>-<context>.md`) with adaptive fast-track discovery for focused/pre-researched tools, protects existing contexts in `context <slug>` (`accepted` stops and offers `update <slug>`; `draft` asks update/resume/restart; new filenames are allocated via `roadmap.mjs context allocate`), runs 3-layer analysis, state machines, NFRs, EARS rules (`SPEC-<CTX>-*`), and `Given/When/Then` criteria, checks legacy files in `paths.specs` safely, supports interactive backlog promotion (`promote`), owner-approved lifecycle acceptance (`accept`), and history-preserving retirement (`supersede`, single-rule or file-level), regenerates roadmap ordering idempotently (`roadmap-sync`), and derives/syncs `ROADMAP.md` milestones in delivery order; writing modes accept `--dry-run` for a write-free preview; re-baselining an existing spec set requires explicit confirmation, no-argument subcommands (`spec-check`/`audit`/`status`/`roadmap-sync`/`check`) followed by free text ask for confirmation instead of silently ignoring it, and interrupted init/context sessions resume from `.drafts/` checkpoints validated against `references/SPEC-CHECKPOINTS.md` (a draft `00-overview.md` without `ROADMAP.md` milestones offers finalize, not a fresh action); without active specs plain `update` stays in regular mode; see [Domain Specifications](specs.md)
- **Research delegation (`ultra init`):** offers whether research is needed for completeness (even when existing topic-matching research exists), generates 3–5 tailored prompt variants from `$ARGUMENTS`, the audit context, and the system profile, lets the user add custom prompts (refined for the research task with user confirmation to use the refined prompt or keep their original wording), lets the user select 1 to all variants, and delegates each to `/aif-explore ultra` through a real skill mechanism. `/aif-roadmap` reads returned bundles and `## Roadmap Handoff`, records consumed bundle links or an `N/A` reason in `00-overview.md` `Research Sources`, and surfaces conflicting bundles. With `--dry-run` it previews planned research calls; in `HANDOFF_MODE=1`/subagents the offer and generated candidate variants remain unresolved blockers.
- Milestones are high-level goals (not granular tasks — that's `/aif-plan`)
- `/aif-implement` automatically marks roadmap milestones done when work completes

### `/aif-improve [--list] [+check|--no-check] [@plan-file-or-directory] [prompt]`
Refine an existing plan with a second iteration:
```
/aif-improve                                    # Auto-review: find gaps, missing tasks, wrong deps
/aif-improve --list                             # Show available plans only (no refinement)
/aif-improve +check                             # Validate refinements via fresh-context subagent
/aif-improve @my-custom-plan.md                 # Improve an explicit plan file
/aif-improve @.ai-factory/plans/feature-billing # Improve an ultra bundle
/aif-improve добавь валидацию и обработку ошибок # Improve based on specific feedback
```
- Plan source priority: explicit `@plan-file-or-directory`, branch-based full
  file or ultra bundle, a single named full/ultra artifact, `paths.plan`, then
  `paths.fix_plan`
- Reads `.ai-factory/config.yaml` for `paths.plan`, `paths.plans`, `paths.fix_plan`, `paths.research`, `paths.description`, `paths.patches`, `language.ui`, `language.artifacts`, and `language.technical_terms`
- `--list` mode is read-only: shows available plan files and exits
- Performs deeper codebase analysis than the initial `/aif-plan` planning
- Treats `## Original Request` as the immutable original intent / scope anchor, preserves it verbatim on every plan edit or regeneration, and does not translate it when `language.artifacts` differs
- Preserves embedded `Research Context` and `## Spec Context` as committed requirements, checks their exact `RESEARCH.md` / `paths.specs` sources for revision/`SHA256` drift (`WARN [research-drift]` / `WARN [spec-drift]`), filters `[Out of Scope]` proposals, and adds a source revision when research informs a previously unlinked plan
- Finds missing tasks (migrations, configs, middleware)
- Fixes task dependencies and descriptions
- Removes redundant tasks
- Surfaces useful-but-out-of-scope tasks in a separate "💡 Out of scope" report section (the skill does not save them anywhere — the user decides what to do with the idea)
- Shows improvement report and asks for approval before applying
- If no plan found — suggests running `/aif-plan` (feature/task) or `/aif-fix` (bugfix) first

**Mandatory meaning preservation**

- Before proposing editorial requirement rewrites and again before saving them, compare modality, conditions, negations, numbers, identifiers, links, and uncertainty with the source.
- Report the fixed `Meaning preservation:` label with `PASS`, `FAIL`, or `N/A` before readability results; localize explanations only. This gate also runs without `+check`; `--list` still only lists plans. See [requirement rewrites](plan-files.md#meaning-preservation-in-requirement-rewrites).

**Optional validation (`+check`)**
- `workflow.improve_check: true` enables validation by default; `--no-check` disables it for one invocation. Explicit flags override config; if both flags are supplied, the last one wins.
- Claude Code enforces `Read`, `Glob`, `Grep` for both explicit and configured validation.
- In Codex, run `$aif-improve @docs/orchestration/PLAN.md +check` to request validation. The skill warns before dispatch because the agent inherits session permissions and MCP access. It instructs the agent to use only the supplied plan and source excerpts. Codex does not enforce that restriction. Config alone skips validation with a warning.
- After Step 4, one fresh-context `review-validator` judges the `missing`, `improvements`, `removals`, and `out_of_scope` findings. If the role is unavailable or the Codex evidence is incomplete, the skill keeps the findings and warns without substituting another agent.
- Invented findings disappear, partially-correct ones are rewritten in place, real findings stay untouched; the `🔗 Dependency Fixes` group is recomputed against the filtered task list afterwards and is not sent to the validator
- The Step 5 Summary block gains two extra lines — `Hidden by +check: N` and `Adjusted by +check: M`; if the validator call fails entirely, no counters are printed and a single `WARN [+check]` line is appended instead
- Validation flags and the configured default are silently ignored with `--list` (no refinement to validate)

### `/aif-loop [new|resume|status|stop|list|history|clean] [task or alias]`
Runs a strict iterative Reflex Loop with phase-based execution and quality gates:
```
/aif-loop new OpenAPI 3.1 spec + DDD notes + JSON examples
/aif-loop resume
/aif-loop status
/aif-loop stop
/aif-loop list
/aif-loop history courses-api-ddd
/aif-loop clean courses-api-ddd
```
- Uses 6 phases: PLAN -> PRODUCE||PREPARE -> EVALUATE -> CRITIQUE -> REFINE (PRODUCE and PREPARE run in parallel in-process, or sequentially under auto dispatch)
- Evaluation uses weighted rules with score formula and severity levels (`fail`, `warn`, `info`)
- Optional cross-agent dispatch uses `ai-factory dispatch <phase> --json`: `noop` runs in-process; `completed` requires validating and persisting the external phase result before advancing. Non-zero exits or invalid/mismatched responses fall back in-process.
- Manual dispatch saves a phase-bound `run.json.manual_dispatch` and pauses. In the target agent, `/aif-loop resume <alias>` executes the pending phase without redispatch, validates and persists its result, then clears the handoff. Accepted PRODUCE/PREPARE output is preserved; standalone B-level PREPARE does not repeat PRODUCE.
- Persists state between sessions in `paths.evolution` (default: `.ai-factory/evolution/`):
  - `current.json` (active loop pointer to current run)
  - `<alias>/run.json` (single source of truth for current state)
  - `<alias>/history.jsonl` (append-only event log)
  - `<alias>/artifact.md` (latest artifact output)
- `list` shows all loop runs, `history` shows event timeline, `clean` removes stopped/completed/failed loop runs
- Default `max_iterations` is `4`
- Optional completed-phase time budget: `run.json.max_completed_phase_seconds` (default: none) stops the loop with `budget_exceeded` once time from completed phase segments crosses the cap. The limit is soft — checked only at phase boundaries, it never interrupts a running phase — and only completed segments count, so interrupted phases and idle time add nothing
- Before iteration 1, always explicitly confirms success criteria, max iterations, and a non-`none` time budget with the user (even if already provided in task text)
- Stop conditions follow a fixed precedence contract — `threshold_reached`, `no_major_issues`, `user_stop`, `stagnation`, `budget_exceeded`, `iteration_limit` — so completion always outranks a resource guard that trips at the same boundary
- If stopped by `iteration_limit` or `budget_exceeded` with unmet criteria, final summary includes distance-to-success (threshold gap + remaining fail-rule blockers)
- Full protocol and schemas: [Reflex Loop](loop.md), including [phase dispatch and resume](loop.md#phase-dispatch-and-resume)

### `/aif-implement`

Planning and inline implementation default to `standard` logging. The saved plan controls implementation and verification. `minimal` allows WARN/ERROR only, `standard` adds key INFO events and `verbose` enables targeted DEBUG diagnostics. Reuse project logging at useful boundaries, exclude sensitive data and avoid routine instrumentation in tests and pure functions.
Executes the plan:
```
/aif-implement        # Continue from where you left off
/aif-implement --list # Show available plans only (no execution)
/aif-implement @my-custom-plan.md # Execute using an explicit plan file
/aif-implement @.ai-factory/plans/feature-billing # Execute an ultra bundle
/aif-implement 5      # Start from task #5
/aif-implement status # Check progress
/aif-implement --without-plan add GET /healthz returning {"status":"ok"} # Inline one-shot task, no plan file
```
- **Reads skill-context first** (`.ai-factory/skill-context/aif-implement/SKILL.md`) and only uses limited recent patch fallback when needed
- Finds a plan artifact (`@path` may name a file, ultra directory, or its
  `index.md`; otherwise branch-based full/ultra, then a single named artifact,
  then `paths.plan`, then `paths.fix_plan` → redirects to `/aif-fix`)
- For ultra, reads `index.md` and the complete phase file for the active task;
  updates task progress only in `index.md`
- Treats `## Original Request` as useful original scope context while executing the task list, committed `## Spec Context`, and committed `Research Context` as the executable plan inputs
- Uses embedded `Research Context` and `## Spec Context` as committed scope, reads `paths.specs` read-only for contracts and `WARN [spec-drift]`, checks the exact legacy or bundled `RESEARCH.md` source only for revision drift, and blocks on missing product rules (`spec-gap`) or `[Out of Scope]` leakage rather than guessing
- `--list` mode is read-only: shows available plan files and exits
- `--without-plan <description>` mode (inline):
  - Executes exactly one small task from the description — no plan file created, read, or updated
  - Mutually exclusive with `@plan-file`, `status`, and task id
  - Skips `TaskList` / checkbox updates, does **not** create `FIX_PLAN.md` or `paths.patches` entries (use `/aif-fix` for bugs, not this flag)
  - Loads the same project context as regular mode (config, `DESCRIPTION.md`, `ARCHITECTURE.md`, rules, skill-context)
  - Inline changes to business logic, money, security, parsers and APIs get a focused behavioral test by default. Explicit choices and project rules take precedence. Without a harness, report a bounded reproduction or the verification gap.
  - Redirects to `/aif-plan fast <description>` when the description looks too broad for a one-shot task
  - Optional `--docs=yes|no|warn` (default: `warn`) — `yes` runs the docs checkpoint via `/aif-docs`, `no` silences the warn line, `warn` emits `WARN [docs]` only
  - Supports Handoff via `HANDOFF_TASK_ID` env var with a synthetic `- [ ] <description>` plan pushed through `handoff_push_plan`; when `HANDOFF_TASK_ID` is unset, MCP sync is skipped entirely
- Executes tasks one by one and enforces TDD test-first/pass checks when selected
- Honors incremental commit checkpoints; defers `incremental-at-end` groups and a
  `single-commit` until all implementation/test/documentation tasks are complete
- Persists each task-bound or classic commit group's exact captured change
  manifest and pre-commit `HEAD` in the plan, then binds the verified receipt
  to the commit hash so `/clear` resume can prove earlier groups independently
- Persists classic docs-only Skip/unchanged outcomes at group level and accepts
  them on resume only when the matching docs-task marker and live ownership
  check still prove the group has no changes
- Runs the required docs checkpoint before deferred commits when `Docs: yes`, then checks docs changes against the planned group
- Docs policy after completion (plan-backed modes):
  - `Docs: yes` → mandatory documentation checkpoint (update docs / create feature page / skip)
  - `Docs: no` or unset → `WARN [docs]` only (no mandatory checkpoint)
  - Docs updates are always routed through `/aif-docs`
- Offers to delete the resolved fast plan path only after the implementation change set is verifiably committed; a tracked plan is removed in a follow-up `chore: remove completed fast plan` commit that follows the same push decision. Commits already made by this plan's commit tasks count toward coverage, so an empty final index is success rather than "uncommitted"; a canceled or failed commit, or changes still outstanding, retains the plan and reports what remains. With `git.enabled = false` the offer needs no commit at all: it follows completion on both Final Step branches, verification included, with no Git command and no "uncommitted" report. A plan still needed by the completion's `/aif-commit @<plan artifact>` handoff is likewise retained, never deleted beforehand — that applies to `git.enabled = true`, where `Verify first` keeps it for the suggested commit

### `/aif-verify [--strict] [@<plan path>]`
Verifies completed implementation against the plan:
```
/aif-verify                            # Check all tasks were fully implemented
/aif-verify --strict                   # Strict mode — zero tolerance before merge
/aif-verify @.ai-factory/plans/<plan>.md  # Verify a specific full-stay plan (required: its stem does not match the branch)
/aif-verify @.ai-factory/PLAN.md          # Verify a specific fast plan (paths.plan)
```

**Optional step after `/aif-implement`** — when implementation finishes, you'll be asked if you want to verify.

- **Task completion audit** — goes through every task in the plan, uses `Glob`/`Grep`/`Read` to confirm the code actually implements each requirement. Reports `COMPLETE`, `PARTIAL`, or `NOT FOUND` per task
- **Original request context** — uses `## Original Request` as the original scope context when present, while the task list and committed `Research Context` remain the executable verification inputs
- **Research & Spec audit** — verifies against embedded `Research Context` and `## Spec Context` when present, checks their exact sources for revision/`SHA256` drift (`WARN [research-drift]` / `WARN [spec-drift]`), and runs a read-only **Spec Gate** (Spec Traceability Matrix, extension points, NFR/pagination checks, `[Out of Scope]` leakage)
- **Build & test check** — runs the project's build command, test suite, and linters on changed files
- **Consistency checks** — searches for leftover `TODO`/`FIXME`/`HACK`, undocumented environment variables, missing dependencies, plan-vs-code naming drift
- **Context gates (read-only)** — checks architecture/roadmap/rules/specs alignment before final status; missing optional roadmap/rules files are warnings
- **Git-aware diffing** — uses `git.base_branch` for branch-diff verification; no-git repositories fall back to recent commits / working tree instead of assuming `main`
- **Issue remediation** — if issues found, first suggests `/aif-fix <issue summary>` (recommended), with optional direct fix in-session
- **Follow-up suggestions** — if all green, suggests `/aif-security-checklist`, `/aif-review`, then `/aif-commit`
- **Machine-readable result** — appends a final `aif-gate-result` JSON block with `status: pass|warn|fail`, `blocking`, `blockers`, `affected_files`, and `suggested_next`
- Uses `language.ui` for prompts, verification reports, context-gate summaries, issue remediation prompts, and follow-up guidance; machine-readable JSON values stay stable

**Strict mode** (`--strict`) is recommended before merging: requires all tasks complete, build passing, tests passing, lint clean, zero TODOs in changed files, and passing architecture/rules/roadmap gates. For `feat`/`fix`/`perf`, missing roadmap milestone linkage is reported as a warning, not a failure.

### `/aif-fix [--fix-now | --plan-first] [--patch | --no-patch] [bug description]`
Bug fix with optional plan-first mode:
```
/aif-fix TypeError: Cannot read property 'name' of undefined
```
- Uses `workflow.fix_mode`: `ask` (default) offers **Fix now** or **Plan first**, `now` fixes immediately, `plan` creates a plan and stops. `--fix-now` / `--plan-first` overrides the default; existing fix plans take priority. In autonomous Handoff, only `ask` falls back to `now`.
- Reads `.ai-factory/config.yaml` for `paths.description`, `paths.architecture`, `paths.rules_file`, `paths.rules`, `paths.research`, `paths.fix_plan`, `paths.patches`, named `rules.<area>` entries, `language.ui`, `language.artifacts`, and `language.technical_terms`
- Investigates codebase to find root cause
- When a bug needs regression coverage, follows the Canonical Regression-First Policy before implementation: create or identify a regression check, handle no-regression-check or non-reproducible fallbacks, then preserve the same check for verification
- The Canonical Regression-First Policy is defined in `skills/aif-fix/SKILL.md`
- Reuses the project logger where useful. Fixes need no special log prefix. Regression checks provide verification.
- Reruns the same regression check after the fix when available, then suggests any useful extra coverage
- Creates a **self-improvement patch** in `paths.patches` (default: `.ai-factory/patches/`) after a completed fix unless `workflow.fix_patch: false` or `--no-patch` disables it. `--patch` enables it once. The last flag wins independently for mode and patch policy; overrides are not saved. Disabling patches preserves existing patches and all verification, applicable logging, Handoff, and cleanup steps.
- User-facing fix summaries use `language.ui`; `FIX_PLAN.md` and patch artifacts use `language.artifacts` while preserving existing log prefixes, commands, paths, identifiers, raw errors, and patch tags according to `language.technical_terms`

**Plan-first mode** — for complex bugs or when you want to review the approach:
```
/aif-fix --plan-first Something is broken
```
- Investigates the codebase, creates `paths.fix_plan` with analysis, fix checklist, risks
- Includes `Research Context` only when research content influenced the fix plan, records the exact legacy or bundled source revision, and checks that source only for drift before executing the plan
- Stops after creating the plan — you review it at your own pace
- When ready, run without arguments to execute the plan:
```
/aif-fix                        # Detects the configured fix plan, executes the fix, deletes only the default FIX_PLAN.md
```
- After successful execution, `/aif-fix` deletes only the default `.ai-factory/FIX_PLAN.md`; custom/non-default fix plan files are preserved.
- Plan-first never creates a completed-fix patch. Later execution resolves patch policy anew from its own flags/config. With an existing plan, `/aif-fix --no-patch` executes it and skips the patch; flags alone without a plan or description stop without writes. Invalid defaults warn and fall back independently to `ask` and `true`; `fix_patch` requires a YAML boolean.

### `/aif-evolve [skill-name|"all"] [--global]`
Self-improve skills based on project experience:
```
/aif-evolve          # Evolve project skills only
/aif-evolve fix      # Evolve only /aif-fix skill
/aif-evolve all      # Evolve project skills
/aif-evolve all --global # Only existing user-global skills
```
- Reads patches incrementally from `paths.patches` using `paths.evolutions/patch-cursor.json` (first run reads all)
- Reads `.ai-factory/config.yaml` for description, architecture, rules, patches, and evolution-log paths plus language settings; `.ai-factory/skill-context/` remains fixed
- Resolves canonical skill paths and ownership before analysis; names do not establish ownership. Extension-managed skills are warned and skipped; unknown ownership permits no writes
- Defaults to project scope; `--global` explicitly selects existing user-global skills without installation. Global built-ins are skipped; approved user-owned global edits affect all projects using that skill
- Analyzes project tech stack, conventions, and codebase patterns
- Identifies gaps in existing skills (missing guards, tech-specific pitfalls)
- Builds candidate cards with the original case, exact applicability, instruction diff, and a counterexample where the rule must not apply
- Compares current effective instructions and each candidate on the same frozen cases, retaining output evidence, extra cost, and regressions
- Records accept / narrow / refine / keep old / postpone outcomes; missing execution evidence means postpone
- Offers only exact validated `accept` revisions for user approval; checks their combination when applying several rules
- Writes approved overrides to individual skill-context; project `all` mode may use shared global/build files only after validating every consumer. All bundled skills load global → build (fix/implement/plan/verify/improve only) → individual; individual wins conflicts. See [shared context](evolve.md#shared-evolution-and-consolidation)
- Saves all outcomes, including "the new rule did not improve behavior", to `paths.evolutions` (default: `.ai-factory/evolutions/`) after apply/report-save approval
- See [Skill Evolution](evolve.md#comparing-rule-candidates) for the comparison contract and evidence requirements

### `/aif-skills-audit`

Audit the installed library before deciding what to keep, revise, or consolidate:

```text
/aif-skills-audit
/aif-skills-audit --root "/path/to/custom skills" --online
/aif-skills-audit --output ".ai-factory/skills-audit.md"
```

- Explicit opt-in; inventories built-in, extension/replacement and third-party skills across known project/user/plugin roots. Repeat `--root "<skills-dir>"` to add installed roots; unread or inaccessible entries remain coverage gaps.
- Starts with **final composition**: deployed text including injections, project overrides, applicable rules and conditional references. Distinguishes observed loads from reconstructed composition and estimates.
- Explains overlapping triggers, repeated/conflicting rules, stale links/commands and excess context with concrete source evidence.
- Every merge/removal candidate maps duties to surviving owners and explains incoming/outgoing dependencies; uncovered duties block the recommendation.
- Without usage observations, usefulness/outcomes are **not measured**, never **useless**.
- Reports in chat by default and applies no recommendations. `--output "<new-report.md>"` writes only a new report; existing files, audited roots and reserved context/config paths are protected.
- External checks are **not checked** by default. `--online` enables read-only public-link/official-documentation checks; auth failures, timeouts and rate limits mean **unknown**, not broken.
- Reads config for context paths, rules and language; works without AI Factory context and adds no config keys. Audited skills, scripts and documented commands are never executed.

Unlike `/aif-evolve`, this audits the whole installed set and produces recommendations; it neither writes overrides nor advances the evolve cursor. The [report contract](../skills/aif-skills-audit/references/aif-skills-audit/REPORT.md) defines the evidence and duty-coverage tables.

### `/aif-transfer <source-project-path> [skill-name|"all"]`
Reuse relevant fix experience from another AI Factory project without identifying it:
```
/aif-transfer /path/to/reference-project
/aif-transfer /path/to/reference-project fix
```
- Reads only the source project's AI Factory description, architecture, config, and patch files; the source stays read-only
- Predicts applicability from verified current stack, architecture, and code patterns
- Drops speculative and source-only lessons instead of adding generic rules
- Removes source paths, names, patch filenames, repository metadata, and source-only identifiers before proposals or writes
- Runs the installed `/aif-evolve` workflow in the same invocation, including its explicit approval step
- Writes no imported patches and does not advance the current evolve cursor
- Rechecks every changed current-project artifact for source identity after evolution

---

## Utility Skills

### `/aif`
Analyzes your project and sets up context:
- Scans project files to understand the codebase
- Searches [skills.sh](https://skills.sh) for relevant skills
- Generates custom skills via `/aif-skill-generator`
- Configures MCP servers
- Generates architecture document via `/aif-architecture`

When called with a description:
```
/aif project management tool with GitHub integration
```
- Creates the resolved description artifact (default: `.ai-factory/DESCRIPTION.md`) with enhanced project specification
- Creates the resolved architecture artifact (default: `.ai-factory/ARCHITECTURE.md`) with architecture decisions and guidelines
- Transforms your idea into a structured, professional description

**Does NOT implement your project** - only sets up context.

### `/aif-grounded <question or task>`
Reliability gate that prevents guessing:
```
/aif-grounded Explain how feature flags work in this codebase
/aif-grounded Update dependencies to the latest secure versions (no assumptions)
```
- Only provides a final answer if confidence is **100/100** based on evidence (repo files, command output, provided docs)
- If confidence is < 100, returns **INSUFFICIENT INFORMATION** with a concrete checklist of what’s needed to reach 100
- Forces verification for changeable facts (“latest”, “current”, version-specific behavior)
- Best when the task is already clear but the answer must be strictly verified: high-stakes questions, version-sensitive facts, or any prompt that says “no assumptions”

- Config policy: config-agnostic; this skill uses evidence sources, not `config.yaml`

#### `/aif-explore` vs `/aif-grounded`

| Skill | Use it for | Output style | If things are unclear |
|-------|------------|--------------|------------------------|
| `/aif-explore` | discovery, requirement shaping, trade-off discussion, repo investigation before planning | open-ended thinking partner | keeps exploring, reframing, and comparing options |
| `/aif-grounded` | evidence-only answers, strict verification, high-stakes or changeable facts | confidence-gated answer with explicit evidence | stops and returns `INSUFFICIENT INFORMATION` |

Typical sequence when both are useful:
1. `/aif-explore` — figure out what problem you are really solving.
2. `/aif-grounded` — verify the important claims or current-state facts.
3. `/aif-plan` — turn the clarified, verified direction into executable tasks.

For the workflow view of where these fit, see [Development Workflow](workflow.md).

### `/aif-architecture [layers | structured[-layers|-vertical] | explicit[-layers|-vertical|-flat] | microservices[-single|-monorepo] | clean | ddd | monolith | vertical] [--style=subfolders|unified] [--policy=adapt|strict]`
Generates architecture guidelines tailored to your project:
```
/aif-architecture           # Analyze project and recommend
/aif-architecture layers    # Use Layered Architecture
/aif-architecture explicit-layers # Use Explicit Architecture (Architectural Layers)
/aif-architecture explicit-vertical # Use Explicit Architecture (Vertical Slices By Entity)
/aif-architecture explicit-vertical --style=subfolders # Vertical Slices with Feature Subfolders
/aif-architecture explicit-vertical --style=unified    # Vertical Slices with Unified Multi-Action
/aif-architecture explicit-flat # Use Explicit Architecture (Flat Vertical Slice - Simplified)
/aif-architecture explicit-layers --policy=strict # Strict architecture (quarantine legacy) on existing project
/aif-architecture structured-layers # Use Structured Modules (Technical Layers)
/aif-architecture structured-vertical # Use Structured Modules (Vertical Slices By Entity)
/aif-architecture structured-vertical --policy=adapt # Adapt architecture to existing project structure
/aif-architecture structured # Asks the user which folder structure variant to use
/aif-architecture microservices-single # Use Microservices (Single Service Repository)
/aif-architecture microservices-monorepo # Use Microservices (Monorepo)
/aif-architecture microservices # Asks the user which repository structure variant to use
/aif-architecture structured --policy=adapt # Pattern + adapt policy; detects existing variant to confirm interactively
```
**Notes & Flags:**
- **Legacy aliases:** `clean`, `ddd`, `monolith`, and `vertical` map to current patterns.
- **Action organization style (`--style=subfolders|unified`):** Required for every pattern except Layered (`subfolders` = Feature Subfolders, `unified` = Unified Multi-Action; takes one value).
- **Alignment policy (`--policy=adapt|strict`):** Pre-selects the alignment policy on existing codebases when discrepancies exist (ignored as a no-op on a conforming codebase; takes one value).
- **Existing-codebase detection:** When evidence is unambiguous, the survey detects the de-facto structural variant and action style for interactive confirmation.
- **Non-interactive mode:**
  - An unresolved structural variant or action style returns `BLOCKED` (detection does not authorize a material architecture choice).
  - Any other unresolved material decision returns a `BLOCKED` payload.

**How it works:**
- Reads the resolved description artifact for project context
- Recommends architecture pattern based on team size, domain complexity, and tech stack
- Reads `.ai-factory/config.yaml` for `paths.description`, `paths.architecture`, `language.ui`, and `language.artifacts`
- Generates the resolved architecture artifact (default: `.ai-factory/ARCHITECTURE.md`) with folder structure, dependency rules, code examples
- All examples adapted to your project's language and framework
- Called automatically by `/aif` during setup, but can also be used standalone

### `/aif-docs [--web]`
Generates and maintains project documentation:
```
/aif-docs          # Generate or improve documentation
/aif-docs --web    # Also generate HTML version in docs-html/
```

**Smart detection** - adapts to your project's current state:
- **No README?** - analyzes your codebase and creates a lean README (~100 lines) as a landing page + the resolved `paths.docs` directory with topic pages
- **Long README?** - proposes splitting into a landing-page README with detailed content moved to the resolved `paths.docs` directory
- **Docs exist?** - audits for stale content, broken links, missing topics, and outdated formatting
- Reads `.ai-factory/config.yaml` for `paths.description`, `paths.architecture`, `paths.docs`, `language.ui`, and `language.artifacts`; `README.md` stays fixed, while detailed docs are written under `paths.docs`

**Scattered .md cleanup** — finds loose markdown files in your project root (CONTRIBUTING.md, ARCHITECTURE.md, SETUP.md, DEPLOYMENT.md, etc.) and proposes consolidating them into the resolved `paths.docs` directory. No more documentation scattered across 10 root-level files.

**Stays in sync with your code** — when `/aif-plan full` or `/aif-plan ultra`
asks for docs policy and you choose `Docs: yes`, `/aif-implement` shows a
mandatory docs checkpoint and routes changes through `/aif-docs`. If `Docs: no`
(or unset), `/aif-implement` emits `WARN [docs]` so potential drift is visible
without blocking the flow.

**Documentation website** — `--web` flag generates a complete static HTML site in `docs-html/` with navigation bar, dark mode support, and clean typography. Ready to host on GitHub Pages or any static hosting.

**Optional technical writing profile** — `writing.profile: simple-technical`
applies adapted RU/EN SimpleEn-RU rules only to exact files in `writing.targets`
that are already in the authorized docs scope, including runbooks. It is off by
default.

Resolve artifact language first; preserve project dictionary terms,
code, commands, and quoted errors. Meaning preservation precedes readability;
this does not validate requirement correctness or certify standards compliance.
See [Writing settings](config-reference.md#writing).

**Quality checks:**
- Every doc page in `paths.docs` gets prev/next navigation header + "See Also" cross-links
- Meaning preservation — mandatory source comparison for requirement rewrites, with a fixed `Meaning preservation: PASS` / `FAIL` verdict before readability; `N/A` only when no requirements were rewritten
- Technical review — verifies links, structure, code examples, no content loss
- Readability review — "new user eyes" checklist: is it clear, scannable, jargon-free?

### `/aif-dockerize [--audit]`
Generates, enhances, or audits Docker configuration for your project:
```
/aif-dockerize          # Auto-detect mode based on existing files
/aif-dockerize --audit  # Force audit mode on existing Docker files
```

**Three modes** (auto-detected):
1. **Generate** — no Docker files exist → interactive setup (choose DB, reverse proxy, cache), then create everything from scratch
2. **Enhance** — only local Docker exists (no production files) → audit & improve local, then create production config with deploy scripts
3. **Audit** — full Docker setup exists → run security checklist, fix gaps, add missing best practices

**Generated file structure:**
- Root: `Dockerfile`, `compose.yml`, `compose.override.yml`, `compose.production.yml`, `.dockerignore`, `.env.example` — only files Docker expects by convention
- `docker/` — service configs (angie/, postgres/, php/, redis/) — only directories that are needed
- `deploy/scripts/` — 6 production ops scripts: deploy, update, logs, health-check, rollback, backup (with tiered retention)

**Interactive setup** — when generating from scratch, asks about infrastructure: database (PostgreSQL, MySQL, MongoDB), reverse proxy (Angie preferred over Nginx, Traefik), cache (Redis, Memcached), queue (RabbitMQ).

**Security audit** — production checklist (OWASP Docker Security Cheat Sheet):
- Container isolation (read-only, no-new-privileges, cap_drop, non-root, tmpfs)
- Port exposure (no ports on infrastructure in prod, only proxy exposes 80/443)
- Network security (internal backend, no host networking, no Docker socket)
- Health checks on every service, log rotation, stdout/stderr logging
- Resource limits (CPU, memory, PIDs), secrets management, image pinning
- Over-engineering check (don't add services the code doesn't use)

After completion, suggests `/aif-build-automation` and `/aif-docs`.

Supports Go, Node.js, Python, and PHP with framework-specific configurations.

- Config policy: config-agnostic; Docker artifacts and deploy scripts are driven by repo detection and explicit infrastructure choices, not `config.yaml`

### `/aif-quality-setup [audit|setup|enhance] [paths...]`

Sets up quality checks and Git hooks from the project's actual stack and existing
configuration. Discovery comes first: manifests, runtime/framework versions,
environments, current tools/commands, hooks and CI. Then it explains suitable
options and their tradeoffs before applying the user's selected changes.

```text
/aif-quality-setup                            # Read-only audit and recommendations
/aif-quality-setup setup                       # Propose, choose, configure and verify
/aif-quality-setup enhance "./backend"         # Complement an existing setup
/aif-quality-setup audit "../api" "../worker"  # Inspect explicitly selected repositories
```

- Baseline profiles cover JS/TS, PHP, Python and Rust; mixed monorepos load every
  relevant component profile. Other stacks require evidence and a compatible recipe.
- Existing tools, scripts, prepare tasks, lockfiles and hook order are preserved.
  Versions follow target runtime/framework constraints; another stack does not gain
  a Node requirement merely to install hooks.
- Default mode is audit. Setup/enhance resolves repository/component scope, checks,
  hook manager/events, strictness and autofix. Full/partial selection and cancellation
  are supported; no writes, installs or project command execution during audit.
- Autofix starts at check-only. Fix-and-stop and fix-and-stage are separate choices
  requiring verified staging support; unrelated unstaged hunks must remain intact.
  Fresh setup selects tools and authorizes disposable validation first, then activates
  only a mode verified for the chosen versions, platform and checkout policy.
- Monorepos share repository hooks with component CWD; multirepos have independent
  context, rules, artifact language and Git preferences as well as hooks. Missing
  context in one repository never inherits a sibling's settings. Cross-repository
  invocation is an explicit choice. Without Git or with `git.enabled:false`, that
  repository receives checks-only setup.
- Native quality configs/manifests/hooks belong to this skill. Requested CI/build
  edits go through `/aif-ci` and `/aif-build-automation` using the selected commands.
  `/aif-commit` re-analyzes stopped hook changes and inspects successful auto-stage
  commits before offering push; it does not run setup automatically.
- Results distinguish configured, verified, not_run and failed per command/CWD and
  coverage. Missing required execution never counts as verified success.

Config policy: read-only context/rules/language and `git.enabled`; no new keys or
automatic report artifact. See [config consumers](config-reference.md#config-readers)
and [runtime acceptance](../skills/aif-quality-setup/tests/README.md).

### `/aif-build-automation [makefile|taskfile|justfile|mage]`
Generates or enhances build automation files:
```
/aif-build-automation              # Auto-detect or ask which tool
/aif-build-automation makefile     # Generate a Makefile
/aif-build-automation taskfile     # Generate a Taskfile.yml
/aif-build-automation justfile     # Generate a justfile
/aif-build-automation mage         # Generate a magefile.go
```

**Two modes — generate or enhance:**
- **No build file exists?** — analyzes your project and generates a complete, best-practice build file from scratch
- **Build file already exists?** — scans for gaps (missing targets, no help command, no Docker targets despite Dockerfile, missing preamble) and enhances it surgically, preserving your existing structure

**Project detection (all stacks):** The skill walks the repository in one **ordered pipeline** for every ecosystem: primary language → package manager / build entrypoints → frameworks → Docker → CI → migrations → tests → linters & formatters → monorepo signals, then builds a `PROJECT_PROFILE`. 

**Docker-aware** — when Dockerfile or docker-compose is detected:
- Generates container lifecycle targets (`docker-build`, `docker-push`, `docker-logs`)
- Separates dev vs production (`docker-dev`, `docker-prod-build`)
- Adds `infra-up`/`infra-down` for dependency services (postgres, redis)
- Creates container-exec variants (`docker-test`, `docker-lint`, `docker-shell`) for Docker-first projects

**Post-generation integration:**
- Updates README and existing docs with quick command reference
- Suggests creating `AGENTS.md` with build commands for AI agents
- Finds and updates any markdown files that already list project commands

**Stack support:** Go, Node.js, Python, PHP, `Cargo.toml` → Rust, `Gemfile` → Ruby, plus **Java/Kotlin (Gradle/Maven)** with `./gradlew` / `gradle` / `./mvnw` / `mvn` as detected.
- **PHP:** Laravel (`artisan`), Symfony (`bin/console`), Slim, CakePHP, and Composer-driven workflows when detected.
- **Node.js, Python, Go, Rust, Ruby:** framework-specific targets (e.g. Next.js, FastAPI, Gin, Axum/Actix/Rocket/Warp, `cargo`/`clippy`/`fmt`, Rails/Sinatra/Hanami, RuboCop/RSpec) per `PROJECT_PROFILE`.
- **Java/Kotlin:** Spring Boot (`bootRun`, `bootJar` / `spring-boot:run`, packaged JAR), gRPC/protobuf, Quarkus (`quarkus:dev`), Micronaut, Vert.x — from Gradle/Maven and repo layout; Liquibase/Flyway, JUnit-style tests, and JVM static analysis tie into the same pipeline as in **Project detection** above.

- Config policy: config-agnostic; build automation targets are derived from repo and tool detection, not `config.yaml`

### `/aif-ci [github|gitlab] [--enhance]`
Generates, enhances, or audits CI/CD pipeline configuration:
```
/aif-ci                   # Auto-detect platform and mode
/aif-ci github            # Generate GitHub Actions workflow
/aif-ci gitlab            # Generate GitLab CI pipeline
/aif-ci --enhance         # Force enhance mode on existing CI
```

**Three modes** (auto-detected):
1. **Generate** — no CI config exists → asks which platform (GitHub/GitLab), optional features (security, coverage, matrix), then creates pipeline from scratch
2. **Enhance** — CI exists but incomplete → analyzes gaps (missing lint/SA/security jobs), adds missing jobs
3. **Audit** — full CI setup exists → audits against best practices, reports issues, fixes gaps

**One workflow per concern** — separate files, not a monolith:
- `lint.yml` — code-style, static analysis, rector (PHPStan, ESLint, Clippy, golangci-lint)
- `tests.yml` — test suite with optional matrix builds and service containers
- `build.yml` — compilation/bundling verification
- `security.yml` — dependency audit + dependency review (composer audit, govulncheck, cargo deny)

**Per-language tools detected automatically:**
- **PHP**: PHP-CS-Fixer/Pint/PHPCS, PHPStan/Psalm, Rector, PHPUnit/Pest
- **Python**: Ruff/Black+isort+Flake8, mypy, pytest, bandit (supports both uv and pip)
- **Node.js/TypeScript**: ESLint/Prettier/Biome, tsc, Jest/Vitest
- **Go**: golangci-lint, go test, govulncheck
- **Rust**: cargo fmt, clippy, cargo test, cargo audit/deny
- **Java**: Checkstyle/PMD/SpotBugs, JUnit, OWASP (Maven and Gradle)

**CI best practices** built-in:
- Concurrency groups, `fail-fast: false`, dependency caching per language
- GitLab: `policy: pull` on downstream jobs, codequality/junit report integration, DAG with `needs:`
- GitHub: explicit `permissions`, `actions/dependency-review-action` for PR security
- Service containers (PostgreSQL, Redis) when tests need external dependencies

After completion, suggests `/aif-build-automation` and `/aif-dockerize`.

- Config policy: config-agnostic; CI generation uses repo analysis and explicit platform choices, not `config.yaml`

### `/aif-rules [rule text]`
Adds project-specific rules and conventions:
```
/aif-rules Always use DTO instead of arrays
/aif-rules                                    # Interactive — asks what to add
/aif-rules area:api                           # Create area-specific rules
```
- Rules are saved to `paths.rules_file` (default: `.ai-factory/RULES.md`) as the axioms artifact
- **Area rules:** `area:api`, `area:frontend`, `area:backend` - creates `<configured rules dir>/<area>.md` and registers it as `rules.<area>` in `.ai-factory/config.yaml`
- **Rules hierarchy:** `rules.<area>` > `rules.base` > `paths.rules_file`. If `rules.base` is omitted or config is absent, load `.ai-factory/rules/base.md` when present. An explicit `rules.base` replaces this default even if its target is missing.
- Rules are automatically loaded by `/aif-implement` before task execution
- Prompts and confirmations use `language.ui`; persisted rule artifacts use `language.artifacts` and preserve stable technical tokens according to `language.technical_terms`
- Use for coding conventions, naming rules, architectural constraints

### `/aif-commit`
Creates conventional commits:
- Analyzes staged changes
- Uses active plan `## Commit Plan` groups when available and asks whether to `Follow Commit Plan`, commit everything together, or adjust grouping in ordinary mode
- For `/aif-implement` task-bound calls, commits only the explicit commit task's dependency group and never expands it to "everything together"
- For deferred classic plans, accepts one explicitly selected group in classic-group task-bound mode and validates its group, task range, and message against the saved plan
- For ultra plans, reads the relevant phase files and maps each commit-group task through its `Files to Change` table and task specification
- Stops for user input when staged files or hunks cannot be mapped to planned commit groups
- Uses hunk-level staging for planned groups that share a file, or stops before changing staging when hunks cannot be applied confidently
- Avoids whole-file staging when there is unstaged worktree overlap with grouped files
- Preserves unrelated staged and unstaged changes; stops without changing the index if selected-group ownership is unclear
- Keeps current staged-diff behavior unchanged when no active plan grouping exists (neither classic `## Commit Plan` nor task-based commit tasks)
- Generates meaningful commit message
- Follows conventional commits format
- Runs read-only architecture/roadmap/rules gate checks before commit proposal
- Warning-first by default (no implicit strict mode)
- For `feat`/`fix`/`perf`, warns when roadmap milestone linkage is missing

### `/aif-review [PR number or URL] [+check]`

Review checks new suppressions and weakened tests for lost protection. Repeat passes verify previous fixes when evidence is available. A new Critical requires a concrete trigger and blocking impact, regardless of iteration.
Reviews staged changes or PR diffs:
```
/aif-review
/aif-review 123
/aif-review https://github.com/org/repo/pull/123
/aif-review +check                              # Validate findings via fresh-context subagent
/aif-review 123 +check
/aif-review +coupling                           # Optional architectural coupling lens
/aif-review 123 +check +coupling
```
- `+coupling` is off by default. The [coupling methodology](../skills/aif-review/references/COUPLING-REVIEW.md)
  identifies producer → shared knowledge/model/contract → consumer, cites paths
  and revisions, gives a concrete change-propagation example, and compares a
  bounded alternative with its costs. Keeping a justified dependency is valid.
  Strength/distance/volatility are qualitative; missing team/domain facts stay
  unknown. Repository separation alone does not establish a domain boundary.
- Either flag order works; only exact standalone tokens are consumed. The lens
  preserves SEVERITY.md and the existing gate, and adds no agent or dispatch.
  If validation runs explicitly or due to confidence markers, it receives the
  same methodology. Automatic validation still requires the enforced read-only
  allowlist; only explicit `+check` permits the existing warned fallback.
- For PR `+coupling +check`, the host rechecks declared additional dependencies
  in the current repository at pinned head/merge-base: at most 16 unique
  repository/commit/path identities, 1 MiB/file, 2 MiB total UTF-8 content.
  Both revisions of a file survive merging. Missing/oversized/external sources
  remain unavailable with the existing uncertainty floor; forged source metadata
  fails before validation. See [the protocol](../skills/aif-review/references/CHECK-MODE.md)
  for the declaration schema and automatic prepare/finish procedure. Other
  repositories are never accessed merely because a finding mentions them.
- `npm run test:coupling` checks synthetic examples, host contracts, offline
  packaging and installations. It does not qualify native UI or model behavior.
- Checks correctness, security, performance, and maintainability
- For API contract or producer/consumer changes, uses the [API compatibility reference](../skills/aif-review/references/API-COMPATIBILITY.md): pins old/new supported contracts and inspected consumers, checks schema and semantics separately, and records coverage gaps. Findings retain the existing severity/validation/gate contract; the reference does not authorize commands or production access.
- **Coverage-first finding stage** — the review reports every issue it finds, including uncertain and low-severity ones, instead of pre-filtering to "only important" issues; ranking and filtering happen downstream
- **Confidence markers** — an uncertain finding ends with `(confidence: low)` or `(confidence: medium)`; high confidence is the default and carries no marker. Confidence is independent of severity: the section still follows impact, so a potential merge-blocker you are unsure about is reported in "Critical Issues" with a marker
- **Confidence and dispatch** — markers trigger automatic validation subject to runtime capabilities. When automatic validation lacks an available validator with an enforced read-only allowlist, dispatch nothing. Keep confidence markers in the human report and warn that the findings are unverified. Marked Suggestions contribute `warn` without a blocker. Each marked Critical counts toward `review-validation-failed`. Preserve established blockers and context gates. With no blockers use `/aif-commit`.
- Adds read-only context-gate findings (architecture/roadmap/rules/specs) to review output
- Uses `WARN` for non-blocking context drift and `ERROR` only for explicitly blocking review criteria
- Appends a final `aif-gate-result` JSON block for Handoff/AIFHub and other orchestrators
- If you only need the rules gate, use `/aif-rules-check`

**PR sources (with or without `+check`)**
- Before reviewing, captures a source package with full base/head/merge-base SHAs and the SHA-256 of the exact reviewed diff. Additional files, including unchanged callees, types, configs and context-gate artifacts, come from the pinned tree using existing Git objects or GitHub GET APIs; the branch and working files stay unchanged.
- The bundled `references/pr-source.mjs` collector requires Node.js 18+, Git and authenticated `gh`; it prints JSON without writing artifacts. Run `snapshot <owner/repo> <PR>` to capture the diff and `context <owner/repo> <commit-SHA> <path>` for exact file versions. Set `AIF_REVIEW_DEBUG=1` for command diagnostics.
- **Review Sources** records the commit IDs, diff hash, each additional file's blob/content hashes, local discrepancies, unavailable context and freshness check. Context reads accept regular UTF-8 text up to 1 MiB; symlinks, submodules, binary content and inaccessible dependencies are explicitly excluded. Unavailable context remains a visible limitation (`warn` at minimum); actionable hypotheses keep confidence markers and follow validation.
- If the PR moves, the result states which snapshot was reviewed; it never mixes the old diff with new context. If the initial snapshot cannot be collected, PR review stops with a source error. See the full [PR source contract](../skills/aif-review/references/PR-SOURCE.md).

**Optional validation (`+check`)**
- After the review is drafted the skill dispatches a single fresh-context `review-validator` subagent — allowlisted to `Read`, `Glob`, `Grep` on Claude Code — that judges each item from "Critical Issues" and "Suggestions". In PR mode it receives the same pinned diff and source package and cannot supplement them from disk; other modes retain local read-only context. The prompt embeds the reviewed diff verbatim, so the automatic pass requires a runtime-enforced tool restriction, not a prompt instruction; when markers made the pass automatic and that agent is unavailable or its allowlist is not enforced (Codex agents have a read-only sandbox but no tool allowlist), nothing is dispatched and the capability skip rule above applies
- Explicit `+check` uses the shared executable `check-workflow.mjs` host protocol for response handling and gate rendering. `npm run test:review-check` executes controlled source/reviewer/validator recordings through that same workflow without inference or live tool fallback; see [replay tests and reports](../skills/aif-review/tests/README.md).
- Before drafting a PR review, the host independently retrieves pinned config and description through `pr-source.mjs context`. Description excerpts and their source records must match that independent result, including the path resolved from pinned config; recomputed Reviewer hashes cannot substitute for tree evidence. Unsupported excerpts stop the workflow. Each validator item needs exactly one nonempty `Reason`; malformed reasons preserve the original finding and emit a warning.
- Invented findings are dropped, partially-correct ones are rewritten in place, real findings stay untouched — except confirmed marked findings, which come back through `modify` with the confidence marker removed
- Only actionable code findings are validated: context-gate findings, commit-structure findings, "Questions", and "Positive Notes" are not — the validator judges items against the reviewed diff, which is not evidence for those classes
- The subagent can also reclassify items between the two severity levels — promote a suggestion to "Critical Issues" if the underlying behavior is actually merge-blocking, or demote a critical finding to "Suggestions" if the framing was too harsh. The two levels and the promotion/demotion rules live in `references/SEVERITY.md`
- `aif-gate-result` is recomputed after filtering — `status` is the post-filter findings merged with the unchanged context-gate result, so a failing architecture/rules/roadmap gate still forces `fail` even when no Critical Issues remain; `suggested_next` is recomputed accordingly (`/aif-commit` when there are no blockers; otherwise `/aif-fix`, or the failing gate's own command — `/aif-rules`, `/aif-architecture`, `/aif-roadmap` — when a single context gate is the sole blocker)
- A confirmed marked critical is an ordinary blocker: the marker is gone, so `status` is `fail` and `suggested_next.command` resolves to `/aif-fix`, exactly as for an unmarked critical
- **Validation failure is machine-readable** — if the pass cannot resolve a marker (the validator answers `keep` on a marked item, returns `modify` with the marker still present, gives a malformed response for it, or the dispatch fails entirely on a marked review), the gate does not fall back to a guess: `status: fail`, `blocking: true`, a `review-validation-failed` blocker next to the established ones, the unresolved findings kept in the review with their markers but **not** counted as blockers, and `suggested_next.command: null` with a reason to re-run `/aif-review +check`
- The rendered review gains a final line `Filtered: N hidden, M adjusted, K reclassified by +check`; if the validator call fails entirely, the unfiltered review is kept and a single `WARN [+check]` line is appended instead (always above the `aif-gate-result` block — that block stays the last thing in the output). For a marker-free review that keeps the pre-validation gate; for a review with markers it is the validation failure above

### `/aif-rules-check [git ref]`
Runs a standalone read-only rules compliance gate:
```
/aif-rules-check
/aif-rules-check main
```
- Reads `.ai-factory/config.yaml` for `paths.rules_file`, `paths.rules`, `paths.plan`, `paths.plans`, `language.ui`, `git.enabled`, `git.base_branch`, `rules.base`, and any named `rules.<area>`
- Resolves rules with graceful fallback: if `paths.rules_file` is omitted, it defaults to `.ai-factory/RULES.md`
- Checks staged changes, working-tree diff, or a provided git ref against the resolved rules hierarchy
- Uses human standalone verdicts: `PASS` when checked rules are satisfied, `WARN` when rules are missing/ambiguous or no changed files are available, `FAIL` only for explicit hard-rule violations tied to rule text
- Output sections: overall verdict, files checked, gate results, blocking violations, suggested fixes, suggested rule updates, and a final `aif-gate-result` JSON block
- Remains read-only; if rules need to change, route that through `/aif-rules`

- Config policy: config-aware; reads rule paths, optional active plan context, and git diff defaults from `config.yaml`

### `/aif-archive [list | --roadmap | --all | <plan-name>]`
Archives completed plans and trims closed roadmap milestones:
```
/aif-archive                    # Scan for completed plans, ask which to archive
/aif-archive list               # Show archived plans and roadmap snapshots
/aif-archive --all              # Archive all completed plans (with confirmation)
/aif-archive --roadmap          # Trim closed milestones from ROADMAP.md into a snapshot
/aif-archive 0005_feature-auth  # Archive a specific plan by name or partial stem
```
- Reads `.ai-factory/config.yaml` for `paths.plans`, `paths.archive`, `paths.plan`, `paths.fix_plan`, `paths.roadmap`, `workflow.plan_id_format`, and `language.ui`
- A plan is "completed" when all checkboxes in its entrypoint `## Tasks` section are `- [x]`
- Preserves original full filenames or ultra directory names when moving to archive
- Adds `archived: YYYY-MM-DD` to full-plan YAML frontmatter or
  `<!-- aif:archived:YYYY-MM-DD -->` after the stable marker in ultra `index.md`
- Archived plans are excluded from plan discovery by `/aif-implement`, `/aif-verify`, `/aif-improve`
- Does not touch fast plans (`paths.plan`) or fix plans (`paths.fix_plan`)
- `--roadmap` creates a dated snapshot under `paths.archive/roadmap/` and removes closed milestones from the source roadmap (with confirmation)

### `/aif-reference <url|path> [url2|path2] [--name <ref-name>] [--update]`
Creates knowledge references from external sources for AI agents:
```
/aif-reference https://zod.dev --name zod-validation
/aif-reference https://docs.astro.build/en/getting-started/ https://docs.astro.build/en/guides/content-collections/
/aif-reference ./docs/api-spec.yaml --name internal-api
/aif-reference --update --name zod-validation
/aif-reference list
/aif-reference show zod-validation
```
- Fetches URLs (with automatic sub-page crawling, up to 8 pages per source), processes local files, or searches the web interactively
- Synthesizes structured reference documents: overview, core concepts, API/interface, usage patterns, configuration, best practices, pitfalls
- Saves to `paths.references/<name>.md` with source attribution and timestamps
- Maintains an index in `paths.references/INDEX.md`
- Reads `.ai-factory/config.yaml` for `paths.references`, `paths.rules_file`, `language.ui`, `language.artifacts`, and `language.technical_terms`
- `--update` re-fetches sources and refreshes an existing reference
- `list` / `show <name>` / `delete <name>` for managing existing references
- References are available to all AI Factory skills — `/aif-plan`, `/aif-implement`, `/aif-grounded` can read them for domain context
- Best when AI needs knowledge it wasn't trained on: new libraries, internal APIs, project-specific specs, or rapidly changing documentation

- Config policy: config-aware; reference storage uses `paths.references`, prompts use `language.ui`, and generated reference files plus `INDEX.md` use `language.artifacts` while preserving source quotes, code examples, API signatures, URLs, paths, and raw errors according to `language.technical_terms`

### `/aif-distillation <path|url> [path|url...] [--name <skill-name>] [--path <directory>] [--update] [--redact-source-map] [--split|--split-by <strategy>]`
Distills books, documents, folders, or URLs into one reusable Agent Skill or a split set of focused skills:
```
/aif-distillation ./books/software-craft.pdf --name construction-practices
/aif-distillation ./docs/internal-platform ./examples --name platform-operator
/aif-distillation https://example.com/guide --name example-api
/aif-distillation ./new-material --name platform-operator --update
/aif-distillation ./books/code-quality.pdf --split --name code-quality
/aif-distillation ./docs/review-playbook --split-by workflow --name review
/aif-distillation ./books/decision-making.pdf --split-by goal --name decisions
/aif-distillation ./books/internal-guide.pdf --name review-guide --redact-source-map
/aif-distillation ./books/domain-driven-design.pdf --name ddd-practices --path ./distilled-skills
```
- Accepts local files, directories, and URLs, including large PDFs through a chunking helper
- Saves the distilled package in the current agent's skills directory, for example `.codex/skills/<skill-name>/` for Codex CLI
- `--path <directory>` overrides the output root, so packages are saved under `<directory>/<skill-name>/` or `<directory>/<prefix>-<child-scope>/` in split mode
- Produces a compact `SKILL.md` plus detailed `references/` and practical `examples/`
- Converts source material into workflows, heuristics, checklists, pitfalls, and examples rather than a long summary
- Preserves source kind, permitted locator, revision, known terms references, relevant notices, and export restrictions in the existing source map; distinguishes known, unknown, not-applicable, and redacted metadata without claiming redistribution permission
- Separates quoted/referenced material, interpretation, and independently authored guidance; source or terms changes supersede the prior metadata revision
- `--redact-source-map` skips `SOURCE-MAP.md` and source-map sections entirely, so exact source titles, URLs, local paths, repository paths, filenames, and link reference definitions are not written to generated files
- Redacted packages carry a neutral `Source use` section with safe metadata, restrictions, and explicit reduced public traceability; downstream handoffs preserve the same disclosure limits
- `--split` creates several focused child skills directly under the resolved output root; `--split-by auto|goal|topic|workflow|audience` controls boundary selection
- Split children always share one namespace prefix to avoid collisions: `--name` when supplied, otherwise a prefix derived from the book or primary material title
- Split child suffixes should describe user goals and actions, not source themes; examples include `refactoring-review`, `test-design`, `argument-edit`, `decision-brief`, `incident-triage`, and `practice-drill`
- For programming material, creates adapted code examples such as before/after snippets or code patterns and maps major code-facing source areas to concrete examples
- Checks existing references/examples before writing and updates matching files instead of creating duplicates
- In split update mode, matches proposed child skills against existing sibling skills and updates matching ones instead of creating near-duplicates
- Uses temporary extraction artifacts for large material and removes them after generation
- Reads `.ai-factory/config.yaml` for `language.ui`, `language.artifacts`, and `language.technical_terms`
- Best when you want a durable single skill from focused material or a toolkit of narrow skills from broad material
- Local distillation needs no registry or legal-approval gate. Publishing is a separate explicit opt-in; unresolved reuse decisions stay with the source/package owner

- Config policy: config-aware for language only; generated skill package content uses `language.artifacts`, while prompts and summaries use `language.ui`

### `/aif-skill-generator`
Generates new skills:
```
/aif-skill-generator project-api
```
- Creates SKILL.md with proper frontmatter
- Follows [Agent Skills](https://agentskills.io) specification
- Can include references, scripts, templates

**Learn Mode** — pass URLs to generate skills from real documentation:
```
/aif-skill-generator https://docs.example.com/tutorial/
/aif-skill-generator https://docs.example.com/guide https://docs.example.com/reference
/aif-skill-generator my-skill https://docs.example.com/api
```
- Fetches and deeply studies each URL
- Enriches with web search for best practices and pitfalls
- Synthesizes a structured knowledge base
- Generates a complete skill package with references from real sources
- Supports multiple URLs, mixed sources (docs + blogs), and optional skill name hint

- Config policy: config-agnostic; generated skill packages are driven by user input and source material, not `config.yaml`

### `/aif-security-checklist [category]`
Security audit based on OWASP Top 10 and best practices:
```
/aif-security-checklist                  # Full audit
/aif-security-checklist auth             # Authentication & sessions
/aif-security-checklist injection        # SQL/NoSQL/Command injection
/aif-security-checklist xss              # Cross-site scripting
/aif-security-checklist csrf             # CSRF protection
/aif-security-checklist secrets          # Secrets & credentials
/aif-security-checklist api              # API security
/aif-security-checklist infra            # Infrastructure & headers
/aif-security-checklist prompt-injection # LLM prompt injection
/aif-security-checklist race-condition   # Race conditions & TOCTOU
```

Each category includes a checklist, vulnerable/safe code examples (TypeScript, PHP), and an automated audit script. API/client checks include production-only safeguards for browser logging and normalized client-safe UI errors instead of raw exception details.

Audit outputs append a final `aif-gate-result` JSON block for full and category audits. The `ignore <item>` writer flow updates the configured security ignored-item artifact and only reports a gate result when it also performs an audit.

**Ignoring items** — if a finding is intentionally accepted, mark it as ignored:
```
/aif-security-checklist ignore no-csrf
```
- Asks for a reason, saves to `paths.security`
- Future audits skip these items but still show them in an **"Ignored Items"** section for transparency
- Review ignored items periodically — risks change over time
- Reads `.ai-factory/config.yaml` for `paths.security`, `language.ui`, `language.artifacts`, and `language.technical_terms`

- Config policy: config-aware; audit summaries use `language.ui`, persistent ignore state uses `paths.security` and `language.artifacts`, and stable IDs/status values remain unchanged under `language.technical_terms`

### `/aif-qa [--all] [change-summary | test-plan | test-cases] [<branch>]`

Three-stage QA workflow for manual testing of a feature or fix:

```
/aif-qa change-summary          # Analyze what changed on current branch
/aif-qa change-summary feat/x   # Analyze a specific branch
/aif-qa test-plan               # Create test plan (requires change-summary artifact)
/aif-qa test-cases              # Write test cases (requires test-plan artifact)
/aif-qa --all                   # Run all three stages in sequence
/aif-qa --all feat/x            # Full pipeline for a specific branch
```

Each stage builds on the previous one and saves its artifact to `paths.qa/<branch-slug>/`:

| Stage            | Artifact            | What it produces                                    |
|------------------|---------------------|-----------------------------------------------------|
| `change-summary` | `change-summary.md` | Risk-annotated summary of git changes               |
| `test-plan`      | `test-plan.md`      | Scoped test plan with types and acceptance criteria |
| `test-cases`     | `test-cases.md`     | Concrete TC-NNN scenarios with steps and test data  |

For large branches the `change-summary` stage checks commit count (>20) and diff size (>1000 lines) before proceeding — both gates ask the user how to continue rather than silently truncating. When `git.enabled=false` or git refs cannot be resolved, `/aif-qa` asks for manual change context instead of failing on git commands.

The `--all` flag runs all three stages in sequence without inter-stage prompts. If any stage fails, the pipeline stops and reports the failing stage.

- Config policy: config-aware; reads `paths.description`, `paths.architecture`, `paths.qa`, `language.ui`, `language.artifacts`, `language.technical_terms`, `git.enabled`, `git.base_branch`

### `/aif-qa-check [human | agent] [<branch>]`

Executes test cases created by `/aif-qa test-cases` and records results:

```
/aif-qa-check human          # One manual test case at a time
/aif-qa-check agent          # Agent runs browser, CLI, API, test, or file checks
/aif-qa-check human feat/x   # Use QA artifacts for a specific branch
```

Modes:

| Mode | Behavior |
|------|----------|
| `human` | Shows one `TC-NNN` case at a time, asks whether it works, checks passed cases, and records failed comments from the user after mandatory redaction of sensitive values |
| `agent` | User-only automated execution through the appropriate surface for each case: browser, CLI, API, automated tests, or file/document checks. Browser/UI cases require live browser execution, preferring the in-app Browser and falling back to Playwright MCP; non-browser cases must not be blocked just because browser automation is unavailable. Reads reusable QA agent context/history first, asks the user for missing URL, login, access, setup, route, selector, command, test filter, or fixture information before blocking recoverable cases, offers human-mode continuation only for human-verifiable blocked cases, and requires explicit authorization for unknown/production targets and destructive or external-side-effect cases |

Results are saved to `paths.qa/<branch-slug>/qa-check.md`. Passed cases are checked, failed or blocked cases stay unchecked with comments. The source `test-cases.md` remains read-only.

Current results are bound to the tested commit SHA plus working tree digest, or to a manual build/version identifier when git is unavailable, plus the full `test-cases.md` digest and per-case digests; stale results are not counted as current after the branch, dirty working tree, or source cases change. Browser evidence, command output summaries, API observations, file checks, and human-entered failure comments are redacted before they are persisted.

Browser/UI automation is saved as one dependency-free Playwright-compatible script per case under `paths.qa/<branch-slug>/browser-replay/TC-NNN.js`. A script is reusable only when its case digest, approved-target fingerprint, and last proven content digest all match.

Navigation uses a runtime-bound `AIF_BASE_URL` placeholder, so an old preview or staging target is never silently reused. New or changed scripts run once as their proof; they are not immediately run a second time, and repeating a side-effect case requires restored preconditions plus renewed authorization.

Before repair/rebinding, the original script and error are preserved under `browser-replay/history/`. Missing selectors are treated as possible product regressions unless browser evidence proves only locator mechanics changed.

After a revision, worktree, or manual build change, safe matching scripts for both prior passes and failures are replayed to verify the fix and catch regressions. Replay is the baseline rather than the only check: the agent records whether it ran or skipped one bounded exploratory pass based on concrete risk signals such as shared UI/navigation/auth/state changes, uncertain fix behavior, replay repair, or unexpected adjacent behavior. Narrow isolated fixes with directly covering successful replay skip exploration.

Credentials, tokens, cookies, and token-bearing URLs are never persisted in replay artifacts.

Agent mode also maintains `paths.qa/agent-context.md` and `paths.qa/agent-history.md` as cross-QA memory, not per-run logs.

`agent-context.md` stores curated non-sensitive facts that unblock future automated QA runs, such as stable target URLs, safe command patterns, reusable test-filter conventions, login route, test account role, seed data patterns, stable selectors, and field IDs. `agent-history.md` is append-only reusable learning for recurring blockers, user answers, resolved friction, command patterns, navigation notes, and selector discoveries.

Branch names, QA target paths, `TC-*` mappings, summary counts, assertion totals, one-off command transcripts, and plan-specific claims such as "browser automation is not required" stay in branch-specific `qa-check.md`. Secrets such as passwords, tokens, cookies, authorization headers, one-time codes, and token-bearing URLs must be redacted or omitted.

Internal deterministic checks, such as service-method outputs, cache/materialized data behavior, formula results, raw database invariants, and CLI internals, are treated as automated checks. `/aif-qa-check agent` should find and run an existing narrow test or command for them; when that test passes, the corresponding `TC-*` is marked `Passed` with the command/test evidence.

If coverage is missing, it blocks with a missing-automated-coverage note instead of asking a human to manually verify arrays or database values. Human-mode continuation is offered only for blocked cases that are actually human-verifiable.

For browser/UI cases that need login or a specific user state, `/aif-qa-check agent` must resolve a browser test identity before blocking: reuse known safe test accounts, inspect local/test fixtures, create a disposable fixture when the environment is clearly local/test and tooling is available, or ask the user which test credentials/setup to use.

Reusable test-only credentials may be saved to `agent-context.md` only with explicit user permission; production or personal credentials, cookies, sessions, and one-time codes are never persisted.

- Config policy: config-aware; reads `paths.description`, `paths.architecture`, `paths.qa`, `language.ui`, `language.artifacts`, `language.technical_terms`, `git.enabled`

## See Also

- [Development Workflow](workflow.md) — how workflow skills connect end-to-end
- [Quality Gates](quality-gates.md) - machine-readable gate summary contract
- [Reflex Loop](loop.md) — strict loop protocol for iterative quality gating
- [Plan Files](plan-files.md) — where workflow artifacts are stored
