# Session Checkpoint Schema (`.drafts/*.json`)

Schema for resumable `/aif-roadmap` session state stored under `<paths.specs>/.drafts/overview.json` (Mode U1) and `<paths.specs>/.drafts/<slug>.json` (Mode U2). Do not place `.md` files inside `.drafts/`.

This checkpoint is **session state only** — it is not the spec artifact. Mode U1 also writes a `status: draft` `00-overview.md` artifact draft before `ROADMAP.md` exists; resume logic must distinguish "only `.drafts/*.json` exists" (resume confirmed decisions) from "draft overview written but roadmap missing" (offer finalize: regenerate `ROADMAP.md`, then delete the checkpoint).

Before resuming a checkpoint and before deleting it after successful finalization, validate it read-only with:

```text
node "<scripts>/roadmap.mjs" checkpoint validate <file>
node "<scripts>/roadmap.mjs" checkpoint resume <file>
```

Delete a validated checkpoint with the confined helper (it refuses paths outside `.drafts/` and invalid checkpoints):

```text
node "<scripts>/roadmap.mjs" checkpoint delete <file>
```

If the helper script is unavailable (for example, flat-workflow installs such as Kilo Code), validate the fields below manually before resuming or deleting. Never overwrite or delete an invalid or foreign JSON file.

## Fields (`schema_version: 1`)

| Field | Type | Required | Description |
|---|---|---|---|
| `schema_version` | `1` (literal number) | Yes | Format version. Reject any other value. |
| `mode` | `"overview"` \| `"context"` | Yes | `"overview"` for `overview.json`, `"context"` for `<slug>.json`. |
| `slug` | `string` (non-empty) | Yes | `"overview"` for Mode U1, or the bounded context slug for Mode U2. |
| `layer` | `string` | Yes | Last confirmed stage (must be valid for `mode`, see below). |
| `decisions` | `array` | Yes | Confirmed decision objects/entries recorded so far. |
| `open_questions` | `string[]` | Yes | Remaining unresolved questions blocking completion. |
| `updated` | `string` (`YYYY-MM-DD`) | Yes | ISO date of the last checkpoint write. |
| `research` | `object` | Optional | Present in Mode U1 once research variants are selected (see `SPEC-RESEARCH-HANDOFF.md` §6): `{ selected_prompts: array, bundles: string[], completed: boolean }`. |

## Layer Order

- **`mode: "overview"`:** `research` → `positioning` → `glossary-contexts` → `cross-cutting` → `finalize`
- **`mode: "context"`:** `layer-1` → `layer-2` → `layer-3` → `lifecycles` → `formalize`

## Lifecycle Rules

- Never write or delete checkpoints when `--dry-run` is active.
- On resume, show confirmed `decisions`, any pending `research` runs (`completed: false`), and the first unresolved `open_questions` entry or next layer.
- Delete `<paths.specs>/.drafts/<name>.json` only after target spec files and `ROADMAP.md` have been written successfully and the checkpoint validates.
