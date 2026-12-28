# `ROADMAP.md` Format and Update Rules

Single source of truth for `paths.roadmap` (default: `.ai-factory/ROADMAP.md`) in regular and ultra modes. Regular mode uses the base form; ultra mode adds spec references.

## Template

```markdown
# Project Roadmap

> <project vision - one-liner from DESCRIPTION.md or user input>

## Milestones

- [ ] **Milestone Name** - short description of what this achieves
- [ ] **Milestone Name** - short description; depends on Milestone Name
- [x] **Milestone Name** - already done (verified)

## Completed

| Milestone | Date |
|-----------|------|
| Milestone Name | YYYY-MM-DD |
```

Ultra mode appends the covering IDs to each milestone: `- [ ] **Milestone Name** - deliverable summary (Specs: `SPEC-<CTX>-CAP-001`, `SPEC-<CTX>-EXT-001`)`.

## Authoring Rules

- Each milestone is a **high-level goal**, not a granular task (that is `/aif-plan`).
- 5-15 milestones is the sweet spot: fewer is too vague, more is too granular.
- Order by dependency and delivery sequence (dependencies first).
- Mark verified completed work as `[x]` and add it to the `## Completed` table with today's date.
- Regular mode aligns with active specs read-only when they exist. Ultra mode derives the order from `[MVP]` capabilities, `Target Milestone`, cross-context domino order, `[Backlog + extension point]` seams, and early `/aif-security-checklist` notes.
- Never put `[Out of Scope]` items or unpromoted `[Backlog]` items into active `- [ ]` milestones.

## Preservation and Update Rules

- Always read the current `paths.roadmap` before modifying it.
- `ROADMAP.md` is the source of truth for milestone history: never reopen a `[x]` milestone and never drop a `## Completed` row. `/aif-archive --roadmap` removes `[x]` lines while keeping `## Completed`; rows in `## Completed` count as finished work, so `roadmap-sync` and Mode U1 must not re-add them as `- [ ]`.
- Match existing milestones by `(Specs: ...)` IDs first, then by normalized title; report unmatched completed milestones instead of deleting them.
- Confirm removals with the user before editing.
- Regeneration (`roadmap-sync`) is idempotent: when the derived sequence equals the current file, report "already in sync" and write nothing.
