### Step 5: Completion

**Handoff sync (manual mode ONLY — skip entirely when `HANDOFF_MODE` is `1`):** If a Handoff task ID was extracted from the plan annotation AND `HANDOFF_MODE` is NOT `1`:
1. Call `handoff_push_plan` with `{ taskId: <id>, planContent: <final updated plan text> }`; serialize the complete bundle for ultra.
2. If `HANDOFF_SKIP_REVIEW` is `1`: call `handoff_sync_status` with `{ taskId: <id>, newStatus: "done", sourceTimestamp: "<current UTC time in ISO 8601 format>", direction: "aif_to_handoff", paused: false }`.
3. Otherwise: call `handoff_sync_status` with `{ taskId: <id>, newStatus: "review", sourceTimestamp: "<current UTC time in ISO 8601 format>", direction: "aif_to_handoff", paused: true }`.

When all tasks are done:

```
## Implementation Complete

All 8 tasks completed.

Branch: feature/product-search
Plan artifact: .ai-factory/plans/feature-product-search.md

Files modified:
- src/services/search.ts (created)
- src/api/products/search.ts (created)
- src/types/search.ts (created)
Documentation: updated existing docs | created docs/<feature-slug>.md | skipped by user | warn-only (Docs: no/unset)

What's next?

1. 🔍 /aif-verify @<plan artifact path> — Verify nothing was missed (recommended)
2. 💾 /aif-commit @<plan artifact path> — Commit the changes directly
Render both suggestions with the explicit artifact path so verification and commit grouping target the same plan instead of a branch-stem plan (required for full-stay and fast plans; harmless and still explicit for branch-stem plans).
```

**Check ROADMAP.md progress:**

If the resolved roadmap artifact exists:

1. Read it. Recognize clear localized equivalents of the plan's Roadmap Linkage, primary milestone and additional-milestone labels; ambiguous matches stay open for owner review.
   1.1. If the plan entrypoint includes `## Roadmap Linkage`, consider every non-`none` `Milestone:` and `Also completes:` entry; preserve quoted names/IDs, including embedded commas. Never reduce a group to its first milestone.
2. Check each linked unchecked milestone independently against the completed work; when no linkage exists, check for supported milestone matches
3. Mark a milestone `[x]` and add it to the Completed table with today's date only when its own scope is fully satisfied; finishing all plan tasks alone does not prove every linked milestone complete
4. Tell the user which milestones were marked done and which remain open; ambiguous/partial matches stay open with `WARN [roadmap]` and owner review

### Context Maintenance (Artifacts)

Only do this step when there is something concrete to capture.

**DESCRIPTION.md (allowed in this command):**

- If this plan introduced new dependencies/integrations or changed the stack, update the resolved description artifact with factual deltas only.
- Do not rewrite unrelated sections.

**ARCHITECTURE.md + AGENTS.md (allowed in this command):**

- If new modules/layers/folders were added (or dependency rules changed), update the resolved architecture artifact to reflect the new structure and constraints.
- If you maintain `AGENTS.md` structure maps or entry points, refresh them only when they are now incorrect.

**ROADMAP.md (allowed, limited):**

- This command may mark milestone completion when evidence is clear.
- If milestone mapping is ambiguous, emit `WARN [roadmap]` and suggest `/aif-roadmap check`.
- Keep `paths.specs` strictly read-only.

**Spec feedback (read-only, when active specs or `## Spec Context` govern this work):**

1. Re-run the read-only comparison: prefer `ai-factory spec status --json` / `ai-factory spec trace --json` (or the manual pin/scope check from discovery when the CLI is unavailable).
2. If implementation revealed a missing or changed rule, a justified deviation, or a new extension seam, do NOT edit `paths.specs`: report the affected `SPEC-*` IDs and recommend `/aif-roadmap ultra update <target>` so the owner records it with a version bump and changelog entry.
3. If a roadmap milestone was marked `[x]`, or milestone order/scope may have changed, recommend `/aif-roadmap roadmap-sync` to keep `ROADMAP.md` derived from the specs.
4. Add those follow-ups to the "What's next?" list only when they apply; never block completion on them.

**RULES.md (NOT allowed in this command):**

- Never edit the resolved `paths.rules_file` artifact from `/aif-implement`.
- If you discovered repeatable conventions/pitfalls during implementation, propose up to 3 candidate rules and ask the user to add them via `/aif-rules`.
- Do not invoke `/aif-rules` automatically (it is user-invoked).

If candidate rules exist:

```
AskUserQuestion: Capture new project rules in the resolved RULES.md artifact?

Options:
1. Yes — output `/aif-rules ...` commands (recommended)
2. No — skip
```

**Documentation policy checkpoint (after completion, before plan cleanup):**

Read the plan entrypoint setting `Docs: yes/no`.

If plan setting is `Docs: yes`:

```
AskUserQuestion: Documentation checkpoint — how should we document this feature?

Options:
1. Update existing docs (recommended) — invoke /aif-docs
2. Create a new feature doc page — invoke /aif-docs with feature-page context
3. Skip documentation
```

Handling:

- Option 1 → invoke `/aif-docs` to update README/docs based on completed work
- Option 2 → invoke `/aif-docs` with context to create `docs/<feature-slug>.md`, include sections (Summary, Usage/user-facing behavior, Configuration, API/CLI changes, Examples, Troubleshooting, See Also), and add a README docs-table link
- Option 3 → do not invoke `/aif-docs`; emit `WARN [docs] Documentation skipped by user`

If plan setting is `Docs: no` or setting is unset:

- Do **not** show a mandatory docs checkpoint prompt
- Do **not** invoke `/aif-docs` automatically
- Emit `WARN [docs] Docs policy is no/unset; skipping documentation checkpoint`

**Always include documentation outcome in the final completion output:**

- `Documentation: updated existing docs`
- `Documentation: created docs/<feature-slug>.md`
- `Documentation: skipped by user`
- `Documentation: warn-only (Docs: no/unset)`

**Handle plan artifact after completion:**

- **If the resolved fast plan path** (from `/aif-plan fast`), choose the branch from `git.enabled` first:

  - **`git.enabled = false`** — there is no commit to gate on and `git rev-parse HEAD` exits `128`, so do not run any Git command and do not require a commit. Once the plan-backed tasks are complete, offer the deletion prompt below on both Final Step branches and, on "Yes, delete it", run the `rm` only. Never report the implementation as uncommitted for lack of a commit.
  - **`git.enabled = true`** — offer deletion only on the `Skip to commit` branch, and only once the implementation change set is verifiably committed. A bare `/aif-commit` return is not success: it returns normally on `Cancel`, on a failed hook, and on an unchanged index. Resolve success from **coverage**, not freshness — count commits already created for this plan's commit tasks (their persisted `verified` receipts) together with any commit created during this run, and require a new commit only for whatever is still outstanding at the Final Step. When nothing is outstanding, an empty-index `/aif-commit` return is success even though `HEAD` did not move; do not call the implementation uncommitted in that case. On `Cancel`, a failed hook, an unusable commit, or changes still outstanding after the run: retain the plan, skip the removal procedure below, and report exactly what remains uncommitted rather than claiming the whole implementation is. A pre-commit `rm` also points the `@` argument at a missing file and breaks commit grouping.

  On the `Verify first` branch the rule depends on Git mode:

  - **`git.enabled = true`** — retain the plan: verification consumes it and the completion handoff still suggests `/aif-commit @<resolved fast plan path>`, which reads grouping from it. Deleting it there would break that command, so a retained plan is the correct outcome, not a skipped cleanup.
  - **`git.enabled = false`** — offer the deletion prompt **after** verification completes and, on "Yes, delete it", run the `rm` only. No later command reads grouping from the artifact when Git is off, so retaining it would strand the temporary plan instead of protecting anything.

  ```
  AskUserQuestion: Would you like to delete the resolved fast plan file? (It's no longer needed)

  Options:
  1. Yes, delete it
  2. No, keep it
  ```

  **Based on choice:**
    - "Yes, delete it" → run the fast-plan removal procedure below exactly once
    - "No, keep it" → leave the file as is, continue to the next step

  **Fast-plan removal procedure — one deletion step, at most one follow-up commit:**

  ```bash
  git ls-files --error-unmatch <resolved fast plan path>   # exit 0 = tracked
  rm <resolved fast plan path>
  ```

  - untracked/ignored (non-zero exit) → deletion is complete; stop
  - tracked → stage and commit only that path so the cleanup does not pull unrelated staged work:
    ```bash
    git add -A -- <resolved fast plan path>
    git commit -m "chore: remove completed fast plan" -- <resolved fast plan path>
    ```
    Then carry the push decision from the `/aif-commit` that just ran: `Push now` → push again (`git push -u origin <branch>` when the branch has no upstream, otherwise `git push`); `Skip push` → leave the cleanup commit local. If that answer is no longer in context, do not push and report the cleanup commit as local.
  - `git.enabled = false` → run the `rm` only; skip tracking, staging, and push

  Never run `rm` twice for the same decision. This procedure requires its branch's gate above to pass first: with `git.enabled = true`, never delete the plan while any part of the implementation change set is still uncommitted; with `git.enabled = false`, completed tasks are sufficient.

- **If branch-named full file or ultra bundle directory**:
    - Keep it - documents what was done
    - User can delete before merging if desired

**Check if running in a git worktree:**

Detect worktree context:

```bash
# If .git is a file (not a directory), we're in a worktree
[ -f .git ]
```

**If we ARE in a worktree**, offer to merge back and clean up:

```
You're working in a parallel worktree.

  Branch:    <current-branch>
  Worktree:  <current-directory>
  Main repo: <main-repo-path>

AskUserQuestion: Would you like to merge this branch into the configured base branch and clean up?

Options:
1. Yes, merge and clean up (recommended)
2. No, I'll handle it manually
```

**Based on choice:**

- "Yes, merge and clean up" → follow the Worktree Merge procedure below
- "No, I'll handle it manually" → show a reminder:
  ```
  To merge and clean up later:
    cd <main-repo-path>
    git merge <branch>
    /aif-plan --cleanup <branch>
  ```

#### Worktree Merge

1. **Ensure everything is committed** — check `git status`. If uncommitted changes exist, suggest `/aif-commit` first and wait.

2. **Get repository root path:**

   ```bash
   MAIN_REPO=$(git rev-parse --git-common-dir | sed 's|/\.git$||')
   BRANCH=$(git branch --show-current)
   ```

3. **Switch to the repository root:**

   ```bash
   cd "${MAIN_REPO}"
   ```

4. **Merge the branch:**

   ```bash
   git checkout <configured-base-branch>
   git pull origin <configured-base-branch>
   git merge "${BRANCH}"
   ```

   If merge conflict occurs:

   ```
   ⚠️  Merge conflict detected. Resolve manually:
     cd <main-repo-path>
     git merge --abort   # to cancel
     # or resolve conflicts and git commit
   ```

   → STOP here, do not proceed with cleanup.

5. **Remove worktree and branch (only if merge succeeded):**

   ```bash
   git worktree remove <worktree-path>
   git branch -d "${BRANCH}"
   ```

6. **Confirm:**

   ```
   ✅ Merged and cleaned up!

     Branch <branch> merged into <configured-base-branch>.
     Worktree removed.

   You're now in: <main-repo-path> (<configured-base-branch>)
   ```

→ **STOP** — worktree merged and removed, no further steps needed.

### Final Step — Verify or Commit

```
AskUserQuestion: All tasks complete. What's next?

Options:
1. Verify first — Run /aif-verify @<resolved plan artifact> to check completeness (recommended)
2. Skip to commit — Go straight to /aif-commit @<resolved plan artifact>
```

**Based on choice:**

- "Verify first" → invoke `/aif-verify @<resolved plan artifact>` with the explicit plan artifact used for this implementation (required for full-stay and fast plans; harmless and still explicit for branch-stem plans) → after it completes, continue to context cleanup below
- "Skip to commit" → **when `git.enabled = false`**, do not capture `HEAD` or require a commit: invoke `/aif-commit @<resolved plan artifact>` only if the environment supports it, otherwise continue straight to context cleanup, and treat the implementation as complete rather than uncommitted. **When `git.enabled = true`**, capture the outstanding change set and `git rev-parse HEAD`, then invoke `/aif-commit @<resolved plan artifact>` with the explicit plan artifact used for this implementation (required for full-stay and fast plans; harmless and still explicit for branch-stem plans) → after it returns, judge coverage: this plan's verified commit-task receipts plus any commit created during this run satisfy their portion, and only the change set still outstanding at this point needs a new commit. Continue to context cleanup below when nothing is outstanding, including an empty-index return that left `HEAD` unchanged; otherwise keep the plan, report precisely what is still uncommitted, and stop cleanup.
- Final Step fast-plan deletion ordering: **when `git.enabled = false`** the resolved fast plan is deletion-eligible on both Final Step branches once the plan-backed tasks are complete, and "Yes, delete it" runs the `rm` only. **When `git.enabled = true`** it is deletion-eligible only on the `Skip to commit` branch, and only after the implementation change set is verifiably committed — never before, because commit grouping reads the artifact through the `@` argument. A canceled commit, a failed hook, an unusable commit, or changes still outstanding after the run means no cleanup: retain the plan and report what remains uncommitted. An accepted deletion runs the fast-plan removal procedure once (single `rm`, one follow-up commit for a tracked path, push handled per the decision `/aif-commit` already applied); if the user keeps the plan, proceed unchanged. On the `Verify first` branch, retain the plan only when `git.enabled = true` — the completion handoff still suggests `/aif-commit @<resolved fast plan path>`, which needs it for grouping; when `git.enabled = false` nothing reads it afterwards, so offer the same deletion prompt after verification and run only the `rm`.

**Context cleanup (after verify or commit):**

Suggest the user to free up context space if needed: `/clear` (full reset) or `/compact` (compress history).

**IMPORTANT: NO summary reports, NO analysis documents, NO wrap-up tasks.**
