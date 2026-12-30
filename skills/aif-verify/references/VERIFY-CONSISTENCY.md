### 3.1 Plan vs Code Drift

Check for discrepancies between what the plan says and what was built:

- **Naming**: Do variable/function/endpoint names match what the plan specified?
- **File locations**: Are files where the plan said they should be?
- **API contracts**: Do endpoint paths, request/response shapes match the plan?

### 3.2 Leftover Artifacts

Search for things that should have been cleaned up:

```
Grep in CHANGED_FILES: [T][O][D][O]|[F][I][X][M][E]|HACK|[X][X][X]|TEMP|PLACEHOLDER|console\.log\(.*debug|print\(.*debug
```

Report any found — they might be intentional, but flag them.

### 3.3 Configuration & Environment

Check if the implementation introduced any new config requirements:

- New environment variables referenced but not documented
- New config files mentioned in code but not created
- Database migrations created but not documented in README/docs

```
Grep in CHANGED_FILES: process\.env\.|os\.Getenv\(|os\.environ|env\(|getenv\(|config\(
```

Cross-reference with `.env.example`, `.env.local`, README, or docs to ensure they're documented.

### 3.4 DESCRIPTION.md Sync

Check if `.ai-factory/DESCRIPTION.md` reflects the current state:

- New dependencies/libraries added during implementation → should be listed
- Architecture changes → should be reflected
- New integrations → should be documented

### 3.5 Context Gates (Architecture / Roadmap / Rules / Specs)

Apply the canonical `references/CONTEXT-GATES-AND-OWNERSHIP.md` and `references/GATE-RESULT-CONTRACT.md` loaded in Step 0.1; do not maintain a second copy of their thresholds or schema here.

Report architecture, rules, roadmap, and (when `paths.specs` or `## Spec Context` is present, or `workflow.spec_policy != optional`) spec gates explicitly:
- When `## Spec Context` is present, prefer the deterministic `ai-factory spec pin --check <plan-entrypoint>` and `ai-factory spec check --json` under native runtime permissions, mapping `issues[].state` (`drift` / `version-stale` → `WARN [spec-drift]`, `unpinned` → `WARN [spec-unpinned]`, `superseded` → spec-gap (the CI gate fails it; re-pin against the replacement spec), `dependency-pin-missing` → spec-gap (pin the transitive dependency), `draft` → `WARN [spec-draft]` or fail under `workflow.spec_policy: required`, `unverified-pin` → `WARN [spec-unpinned]` (advisory: a pin-like line preserved outside the `Specs:` region), `missing-context` / `missing` / `invalid` or any unknown state → spec-gap; note that `spec pin --check` only emits `draft` under `workflow.spec_policy: required`, so rely on `spec check --json` or pinned spec `Status:` to catch `draft` under `optional`/`recommended`). Without the full `spec pin --check` CLI (or when running hash-only verification), verify pinned `status` (`superseded` is a spec-gap; `draft` emits `WARN [spec-draft]` or fails under `workflow.spec_policy: required`) and normalized `SHA256` digests of spec files (`00-overview.md` and `<NN>-*.md` via `ai-factory spec hash`; `WARN [spec-unpinned]` if unverified or missing pin; `WARN [spec-drift]` on mismatch). In both paths, trace every `In-Scope` `SPEC-*` ID (`Spec ID → Plan Task → Code → Test/Verification`), verify `[Backlog + extension point]` stubs, and check `CHANGED_FILES` for unrequested `[Out of Scope]` or unpromoted `[Backlog]` behavior (`scope-creep`).
- Check cross-cutting NFRs from `00-overview.md` (pagination limits in list views/endpoints, deletion/archiving/snapshot rules, concurrency protections, client-safe error handling).
- Prefer the plan's `## Roadmap Linkage` (or its clear localized equivalent) where present, checking every `Milestone:` and `Also completes:` entry (including clear localized labels) independently against `ROADMAP.md` and its evidence; a completed primary milestone does not establish completion of the others. Missing context or ambiguous mapping is a warning; explicit architecture/rule/spec violations fail, clear roadmap contradictions follow the normal/strict thresholds. Missing milestone linkage remains a warning even in strict mode. Human context-gate labels remain `WARN` / `ERROR`; the final JSON uses `pass` / `warn` / `fail` and `"gate": "verify"`. Suggest `/aif-rules-check` when a standalone rules-only pass is useful, and `/aif-roadmap ultra` (with `suggested_next.command: "/aif-roadmap"`) when spec updates/clarifications are needed.

### 3.6 Context Drift (Optional Remediation)

`/aif-verify` is **read-only** for context artifacts. Do not edit or regenerate `.ai-factory/*` files here.

If you detect that a context artifact is stale, missing, or ambiguous, report it as a drift finding and provide the owner-command remediation:

- `DESCRIPTION.md` drift → suggest `/aif` (or note that `/aif-implement` should have updated it during implementation)
- `ARCHITECTURE.md` drift → suggest `/aif-architecture`
- `paths.specs` drift or gap → suggest `/aif-roadmap ultra update` or `/aif-roadmap ultra check`
- `ROADMAP.md` drift → suggest `/aif-roadmap check` (or `/aif-roadmap regular <update request>`)
- `RULES.md` drift → suggest `/aif-rules <rule text>`

Ask the user a single optional question **only if** drift was detected and fixing it now would materially improve correctness:

```
AskUserQuestion: Context drift detected. Capture updates now?

Options:
1. Yes — show the exact commands to run (recommended)
2. No — proceed without updating context
```

---
