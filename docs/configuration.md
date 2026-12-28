[← Extensions](extensions.md) · [Back to README](../README.md) · [Config Reference →](config-reference.md)

# Configuration

## Swarm Runtime

`ai-factory swarm` is an opt-in local runtime with a lead, up to five parallel
Claude/Codex workers, separate Git worktrees, verified integration and owner review.
It runs independently of Handoff. `/aif-swarm` prepares the goal/spec and delegates
to this runtime; the existing plan/implement workflow remains available.

This is a reduced local MVP. Ongoing Lead supervision/replanning, arbitrary
Runtime tool/network policy, hard in-flight token ceilings, full RFC metrics and
the proposed single-agent/static/dynamic benchmark remain open requirements.
The [remaining-requirements ledger](../skills/aif-swarm/references/SWARM-RUNTIME.md#remaining-rfc-requirements)
records these gaps; this release does not claim full RFC compliance.

SQLite is the default (`.ai-factory/swarm/state.sqlite`), with WAL and immediate
transactions on a local disk. SQLite mode requires Node.js >=22.13; PostgreSQL
mode and other CLI commands retain the package's Node.js requirement. Set
`AIF_SWARM_DATABASE_URL` to use PostgreSQL instead. Storage backends share the
same queue, idempotency, lease, event and API semantics. Switching backends does
not migrate runs. PostgreSQL does not add multi-host execution in this release.

Create an explicitly reviewed `.ai-factory/swarm.yaml`, using the
[annotated example](../skills/aif-swarm/references/swarm-spec.yaml). It requires
a goal, global acceptance criteria, concrete check argv and worker providers.
Project instructions and ignored context artifacts are captured with hashes at
creation and supplied to each role; public API snapshots expose their identities
rather than instruction contents.
Settings include lead/provider models, `approval`, `limits` and Claude
`allowedTools`. Check commands execute without a shell. The spec is user-owned;
`init`, `update` and `upgrade` do not rewrite it. No `config.yaml` keys are added.

```bash
# Default local SQLite, or select PostgreSQL through the environment
# export AIF_SWARM_DATABASE_URL=postgresql://user:password@localhost/swarm
ai-factory swarm start --spec .ai-factory/swarm.yaml
ai-factory swarm serve --port 4317

# Use another terminal while serve is running
ai-factory swarm status
ai-factory swarm inspect RUN_ID
ai-factory swarm logs RUN_ID --after 0
ai-factory swarm pause RUN_ID
ai-factory swarm resume RUN_ID
ai-factory swarm approve RUN_ID APPROVAL_ID
ai-factory swarm reject RUN_ID APPROVAL_ID
ai-factory swarm cancel RUN_ID
# After resolving a blocker, within the original retry limit:
ai-factory swarm retry RUN_ID TASK_ID --reason "Local fixture is available"
```

`start` creates a durable run; `serve` executes existing runs until stopped.
Autonomous execution currently requires POSIX for process-group cleanup.
A clean source checkout is required; the selected spec and Runtime storage are
excluded from that check, so the spec need not be committed or ignored. Project
roots and spec/context paths are canonicalized, including linked checkouts and
Windows Git paths. Only autonomous `serve` requires POSIX. Every worker gets a branch under
`aif/swarm/<run>/<task>-<attempt>`. The Runtime stages and commits worker edits; agents keep their native sandbox
permissions. Fresh worktrees need explicitly authorized bootstrap commands when
checks require dependencies; no shared services are started automatically.
Integration happens on a separate branch;
the source branch is never merged or pushed automatically. The deterministic
integration stage merges submitted worker commits and executes configured checks;
failed results return to the bounded retry queue with failure context.
Each integration attempt uses its own worktree. Failed worktrees and submitted
commit refs remain discoverable through `integration-failure` artifacts, so
generated reports cannot contaminate retries and remain available for diagnosis.
Parent completion waits for child completion. A final independent verifier checks global
criteria, then owner approval is required for `completed`.
Completion approvals are published after agents retire and remain decidable
while paused or awaiting attention; retries of the same decision are idempotent.
Rejecting final completion ends the run as `failed`; it cannot be resumed.
Start a new run for a revised goal. Rejecting an individual integration instead
blocks that task and retains the existing resolved-blocker retry path.

`approval: manual` pauses after planning and requires per-result review;
`integration` requires per-result review; `restricted-actions` permits intermediate
integration without per-result review. All policies retain final owner review
and provider permission boundaries. They do not authorize publishing, access to
secrets or external side effects. Pause stops new work; in-flight work may finish.
A worker failure pauses new work for attention while healthy in-flight workers
finish under their original leases. Their attempts are not consumed by a sibling
failure. Infrastructure failures, the run time limit, cancel and Runtime shutdown
still stop active processes.
An accepted result or blocker settles that attempt's task lease; its provider may
finish collecting usage during integration or a retry. Only a matching durable
receipt allows these agent heartbeats; active-claim fencing remains enforced.
Cancel kills managed process groups and preserves dirty worktrees and branch refs.
POSIX cleanup requires `ps` and also stops observed descendants in separate
process groups before their parent. Processes that daemonize and reparent before
inspection require separate containment; worktrees do not provide it.
Restart revokes old agent credentials, restores durable state, expires interrupted
claims and requires attention for unknown token usage. Inspect before resuming.

Handoff uses the loopback-only `/v1/swarm` API, never direct database access.
Configure distinct `AIF_SWARM_OWNER_TOKEN`, `AIF_SWARM_OPERATOR_TOKEN` and
`AIF_SWARM_VIEWER_TOKEN` values (at least 32 characters each) for backend access.
Only the owner creates runs and approves results; an operator may pause/resume/
cancel; a viewer can only read. Mutating creation/control requests require
`Idempotency-Key`. Events carry a versioned envelope and a per-run sequence;
SSE supports reconnect through `after`/`Last-Event-ID`. Closing Handoff does not
stop the Runtime. Keep the local HTTP port private; remote TLS runners and a
Handoff UI are separate work.
Scheduler discovery projects nonterminal run IDs, and approval lookup projects
the owning run ID. These paths do not load full historical state into the Runtime.
Malformed JSON request bodies return HTTP 400.

The scheduler reserves tokens before model calls and stops further work on budget
exhaustion. Missing usage telemetry is conservatively charged and requires
attention. An in-flight CLI call can exceed its reservation; a strict cross-provider
token/cost ceiling is not available. Worktrees are file separation, not security
sandboxes. Native CLI authentication/settings, hooks and check commands retain
the OS user's access. Use trusted repositories or an externally provisioned
container/VM. Raw provider traces are discarded; structured reports and events
have best-effort credential redaction. No automatic retention cleanup is included.
Set `AIF_SWARM_LOG_LEVEL=silent` to silence operational stderr logging.

See the packaged [Swarm Runtime contract](../skills/aif-swarm/references/SWARM-RUNTIME.md)
for the exact HTTP/MCP, recovery, storage and security boundaries. Run
`npm run test:swarm` for SQLite; set `AIF_SWARM_TEST_DATABASE_URL` to an isolated,
disposable PostgreSQL database to run the same contract checks against PostgreSQL.
The dedicated Node.js 24 CI job runs both backends, including the regression with
a 4.5-second pre-commit hook and a 3-second lease, plus bounded summary pages
and idempotent creation over more than 10 MB of historical run state. Tests use a deterministic
provider executable, not real model inference.

## Project Completion Hook

`ai-factory completion-hook` is an opt-in adapter for **Claude Code 2.1.318 on
macOS/Linux**, qualified against the documented synchronous `Stop` command-hook
protocol with a local fake host. Native macOS `--print` smoke tests also exercised
the installed adapter with model tools disabled: one successful verifier and one
intentional failure, each launched once. Interactive TUI behavior remains untested.
Other versions, runtimes and Windows are unsupported.

The [Claude hooks reference](https://code.claude.com/docs/en/hooks#stop) describes
`Stop` as the end of a response, with a blocking decision continuing the conversation.
It does not fire for every cancellation or host failure. Host loop limits, a missing
adapter executable, disabled hooks, or an outer hook timeout can still allow the
session to stop. **This is cooperative feedback, not a fail-closed completion or
permission boundary.** `onFailure` does not provide enforcement for `Stop`.
The native failure smoke test observed one `failed` receipt followed by eight
`recursion` receipts. Claude then ended with CLI exit `0` and a session `success`
result at its continuation limit. The failed verifier receipt remains unsuccessful;
consumers must use the existing verification gate before finalizing work.

Use the **existing, reviewed project verification entrypoint** used manually and in
CI. Do not introduce a second checklist. Command catalog discovery, an agent-authored
PASS, or a repository-provided specification does not authorize execution. Inspect
the command, its transitive scripts, lifecycle effects and configuration before
explicitly enabling it. The adapter grants no permissions or isolation: the approved
command retains the caller's environment and OS access. Choose a read-only verifier;
the adapter itself never commits, merges, publishes, auto-fixes or finalizes work.

Create a project-relative JSON specification, for example `tools/completion-hook.json`:

```json
{
  "schema_version": 1,
  "runtime": "claude",
  "version": "2.1.318",
  "host_executable": "/absolute/canonical/path/to/claude",
  "role": "required",
  "executable": "/absolute/canonical/path/to/node",
  "argv": ["tools/verify.mjs"],
  "cwd": ".",
  "source_revision": "FULL_GIT_HEAD_HASH",
  "inputs": ["tools/verify.mjs", "package.json", "package-lock.json"],
  "timeout_ms": 30000
}
```

Executable paths must be canonical absolute regular-file paths; use `realpath` to
resolve shims/symlinks first. `argv` is passed without a shell. `cwd` is the exact
project-relative verifier directory (`.` means root). `source_revision` is the full
current `git rev-parse HEAD`; dirty source files are fingerprinted at execution.
`inputs` must list the reviewed command definitions, transitive verifier scripts and
policy/configuration files, including ignored files that affect verification. This
explicit list is not a discovered dependency graph. The specification itself,
input hashes, executable bytes and observed host `--version` are pinned. Changes
require reviewing the new command/configuration and explicitly enabling again.
Exclude `.claude/settings.local.json` and adapter storage from `inputs`: enable/run
mutate them, so pinning their earlier bytes can invalidate verification.
Do not put credentials in argv/specification; receipts retain command identity.

```bash
ai-factory completion-hook enable --spec tools/completion-hook.json
ai-factory completion-hook disable
```

Enable adds one owned entry to **project-local** `.claude/settings.local.json` and
writes `.ai-factory/completion-hook/approval.json`; ordinary init/update never enable
it. Existing hooks and unrelated settings are preserved. Disable removes only the
exact owned entry and active approval, preserving receipts and user-edited hooks.
Restart Claude after changing hook settings. These commands do not modify global
agent or Git settings. Keep the local approval, attempts and receipts out of Git;
they contain local paths and command metadata. Unsupported enable returns an explicit
`unsupported` result without changing settings. A retained required hook whose
approval was disabled returns `unsupported` and requests a block; an observer
reports the same unsuccessful outcome without requesting a block.
After moving or renaming the worktree, review absolute paths in the specification
and re-enable the adapter; the existing hook and approval retain the old path.
A malformed `.ai-factory/completion-hook/approval.json` makes enable/disable stop;
restore its known-good contents before retrying. Existing hooks stay untouched when
the ownership record cannot be read.

Attempts and receipts have no automatic retention or cleanup. After the verification
workflow no longer needs the evidence, disable the adapter before manually removing
its `attempts/` and `receipts/` directories under `.ai-factory/completion-hook/`.
Keep attempt files while an approval is active so cleanup cannot reset its launch limit.

The verifier must exit zero and emit its normal final
[`aif-gate-result`](quality-gates.md) fence with `gate: "verify"`. A complete `pass`
allows stopping. A non-blocking `warn` remains a warning and allows stopping under
the existing gate policy. Blocking reports, nonzero exits (even with a PASS report),
timeouts, cancellation, missing/invalid reports and incomplete output never become
PASS. Only whitespace may follow the final complete report fence; trailing output
or a later unfinished fence makes the report invalid. The aggregate verifier owns which checks are required and whether they were
completed; the adapter does not infer per-check coverage. `role: "required"` requests
a block for unsuccessful outcomes; `role: "observer"` only reports them. An observer
failure stays a failure in its receipt and cannot satisfy a required check.

Execution is bounded to 100–120000 ms, 64 KiB combined stdout/stderr, and **one launch
per approval and host session**. `stop_hook_active`, an inherited recursion marker,
and an exclusive attempt file prevent recursive/concurrent/repeated verifier
launches. Retries require explicit re-enablement; an interrupted launch consumes its
attempt. Cancellation/timeout/output overflow kill the local process group. A hostile
program that detaches itself is outside this adapter's process-containment claim.
The outer host timeout includes 30 seconds of overhead; host termination before the
receipt is written yields missing evidence, never an authenticated success.

Each invocation writes `.ai-factory/completion-hook/receipts/UUID.json`. Schema v1
records the installed AI Factory release as `adapter_version`, approval/config digest,
exact executable/argv/CWD, executable hash, worktree root, source HEAD, Git index and
file digests, post-execution source digest, observed exit/signal,
execution outcome, report digest/status, output digests and evidence completeness.
The adapter version is release metadata; it does not pin local edits made under the
same package version. Raw output and transcripts are not retained.
`evidence_complete` describes captured execution/report evidence, not proof of every
project requirement or instruction.
The distinct outcomes include `passed`, `warning`, `failed`, `timeout`, `cancelled`,
`output_limit`, `spawn_error`, `missing_report`, `invalid_report`, `stale`, `recursion`,
`reentry`, `wrong_cwd`, `wrong_project_or_role`, `changed_command`, `invalid_event`,
`unsupported` and `error`.

Source inventory includes a digest of Git index entries (staged blob IDs, modes and
merge stages), plus Git tracked files (including deletions), non-ignored
untracked files, the specification and explicit inputs. Adapter storage and local
hook settings are excluded from the source hash to avoid self-invalidation; approval
identity/configuration are bound separately. Other ignored dependencies, external
services and environment changes are outside that inventory. Unsupported symlinks,
submodules, unreadable files or limits fail without launching: 10000 files, 8 MiB per
source file, 128 MiB total, 512 KiB source evidence, 512 MiB per executable and 1 MiB
per JSON input. A source change during verification makes the result stale.

```bash
ai-factory completion-hook inspect .ai-factory/completion-hook/receipts/UUID.json
```

Inspect recomputes current source and command/configuration pins. Later source,
HEAD, staged content, input, command or worktree changes make earlier evidence
stale. Inspecting preserved receipts after disabling the adapter returns `stale`
with the original receipt intact. Receipts created before index binding also become
stale on inspection.
It **only checks freshness**, always returning `authenticity: "not_authenticated"`: local JSON
can be edited or imported. No receipt import or acceptance path is provided. A
consumer requiring trusted execution must obtain its observation from the host and
revalidate scope/freshness; a copied receipt containing PASS is insufficient.
`/aif-verify` and the existing workflow retain verification/finalization ownership.
Extension command modules are not imported on any `completion-hook` route,
including help. Set `AIF_COMPLETION_HOOK_LOG_LEVEL=silent` to suppress progress logs;
host decisions and local receipt metadata remain available.

## Project Command Catalog

```bash
ai-factory commands
ai-factory commands . packages/api packages/web --json
ai-factory commands --mapping tools/project.json --json
```

This is a read-only catalog, not a runner. It works without an AI Factory
installation/configuration in the project. It reads only `package.json` and
`composer.json` scripts in explicitly selected directories (default: project root),
plus local package-manager evidence and an optional explicitly selected JSON mapping.

Present Make/Task/just source files are hashed without parsing or executing recipes.
No recursive workspace glob expansion, Make/Task/just execution, project imports,
plugins, lifecycle hooks or `--help` probes take place.

The CLI skips extension
command imports on this route, including its own help. Existing workflows stay intact.

For Node scripts, an explicit `packageManager` or one unambiguous local lock-file
family selects npm/pnpm/yarn/bun. Unknown managers, conflicting lock families,
unreadable evidence, unsupported script values and duplicate JSON keys remain
unresolved. An explicit manager conflicting with a lock family also stays unresolved.
Composer string/array declarations are cataloged without expanding references,
callbacks, hooks or external code. No executable/tool availability check is implied.

Both output views contain the same versioned data:

| Field | Meaning |
|-------|---------|
| `schema_version` | Currently `1` |
| `revision_sha256` | Binds all read/missing/unresolved source records, including runner evidence and supported recipe-file fingerprints |
| `commands[].id` / `name` / `kind` | Exact declaration identity, script label and package/composer/mapping source kind |
| `cwd` | Project-relative working directory (`.` for root), normalized to forward slashes |
| `source.path` / `sha256` / `pointer` | Original source location, exact byte revision and JSON pointer; unsupported names use an unresolved ordinal identity |
| `argv` | Structured invocation tokens, or `null` when unresolved/withheld; never a shell-escaped command string |
| `inputs` | Explicit mapping input **names**, or `null` when unknown; no input values are collected |
| `output_mode` | Declared `human` / `json` from a mapping, otherwise `unknown` |
| `status` / `reason` | `declared` or `unresolved`, with a bounded reason code |
| `verification` / `effects` | Always `not_run` / `unknown`; declarations cannot claim observed success |
| `sources` | Read/missing/unresolved source records, including recipe files left unparsed |
| `ambiguities` | Same-name command IDs with `selection_required: true`; no default is chosen |

Choose an exact ID and CWD, rather than a bare name such as `test`. Use project
context or ask the user when several definitions apply. Refresh after a source hash
changes, including catalog `revision_sha256`; previous selection/verification cannot
silently carry over to new bytes.

These are declaration/evidence fingerprints, not
a complete dependency graph: scripts, imports and external tools invoked by a command
still require independent inspection and execution evidence.

Execution requires its own existing authorization and observed evidence. The catalog
does not grant shell, network, production, commit or publishing access.

### Explicit Project Mappings

Point `--mapping` at an existing project-owned JSON object containing `commands`.
It can be an existing metadata file with other top-level fields; there is no default
mapping path, mandatory new config file, schema key, generated registry or config
rewrite. Example declarations for commands whose Make/Task/just/custom CLI discovery
is incomplete:

```json
{
  "commands": [
    { "name": "verify", "cwd": ".", "argv": ["make", "verify"], "inputs": ["TEST_FILTER"], "output_mode": "human" },
    { "name": "diagnostics", "cwd": "packages/api", "argv": ["node", "tools/project.mjs", "diagnose", "--json"], "output_mode": "json" }
  ]
}
```

Entries accept only `name`, `cwd`, `argv`, `inputs` and `output_mode`; they cannot
declare themselves verified or override an automatically discovered command.
Their identity includes the mapping path and array index. Existing project owners
retain ownership of their files; AI Factory only reads them when explicitly selected.

Raw npm/Composer script bodies and unrelated manifest fields are omitted, so embedded
credentials in those bodies never enter either view. Mapping invocations containing
credential/authentication markers, URLs, shell substitutions or inline evaluation
are conservatively withheld as a whole (`argv: null`), rather than partly redacted.
Command labels containing explicit credential-assignment markers are also withheld.

This is not a general secret detector: arbitrary unlabeled literals cannot be
classified. Keep literal secrets out of mappings; use runtime environment/secret
management and inspect any withheld invocation privately before authorized use.

Discovery accepts up to 32 explicit project-relative directories, 2,000 commands,
1 MiB per read source and 8 MiB total; limit/access/parse failures stay visible in
source records. It rejects traversal, absolute/drive paths, symbolic links/junctions,
non-regular sources and malformed/duplicate-key JSON.

Windows separators in relative
paths are normalized; invocation tokens are not rewritten for another OS. Workspace
directories and inherited package managers are not guessed: list directories and
provide local evidence or an explicit mapping. Unknown effects remain unknown.

## Worktree Readiness Diagnostic

```bash
# Select existing checkout directories; no Git worktree is created or discovered automatically
ai-factory worktree-check . ../project-feature --json
ai-factory worktree-check . ../project-feature --mapping tools/project.json
```

Run this before runtime-dependent work in parallel checkouts. Git worktrees separate
source files; they do not separate host ports, databases, caches or Docker resources.
The command only reads declarations and prints to stdout (human or JSON). It creates
no reports, worktrees, services, volumes or other files. Shell redirection can save an
explicitly selected report. No Make/Compose commands, package hooks, extension
imports (including on `--help`), scripts, installations, credential copies, allocation
or cleanup run. Existing configuration owners retain ownership; no settings change.

Select 1–32 existing directories, relative to the calling directory or absolute;
checkout numbers in the report follow argument order. Git metadata is not required,
so disposable synthetic checkouts can also be inspected. Defaults to the current
directory. This inspects only the selected roots, without recursive workspace scans.

The bounded Compose subset reads root `compose.yaml`, `compose.yml`,
`docker-compose.yaml`, `docker-compose.yml` and their `.override` variants:

- Literal Compose project names (or the normalized directory basename), fixed
  `container_name`, named/external volumes and networks, and implicit project-scoped
  volumes/default networks.
- Fixed host ports in short/long syntax; protocol participates in identity. Host
  IPs are conservatively ignored, so different IP bindings can still be potential
  collisions. Automatic ports, ranges and interpolated ports remain unknown.
- Short/long bind mounts and named volumes, including read-only access. Relative
  bind paths resolve lexically against their checkout. External targets are never
  opened; filesystem aliases, parent/child path overlaps and remote filesystems are
  not resolved. Backslash bind paths are unsupported in both syntaxes; Windows
  drive-letter short mounts remain unknown.
- Literal `DATABASE_URL`, `REDIS_URL` and `CACHE_URL` bindings for PostgreSQL, MySQL
  and Redis. User/password never participate in identity; host/port/database do.
  Connection routing/host aliases still produce an explicit unknown. Other
  database/cache/port/path environment bindings require explicit mappings.

Interpolation, inherited environment, aliases, invalid/duplicate-key YAML/JSON,
multiple-file Compose merging, includes/extends, unsupported service fields and
custom resource options stay unknown. Present `.env`, Make/Task/just, npm and
Composer files are identified as uninspected runtime sources, without reading their
contents. Neither `.env` nor the process environment is used for interpolation.
A mapping does not erase these unknowns.
Full stacks will commonly report `incomplete`; this is expected coverage information,
not a failed scan. Multiple Compose files are analyzed independently, so potential
collisions may include declarations that a live merge would replace or remove.
Runtime overrides such as `COMPOSE_PROJECT_NAME`, `-p` or additional `-f` files are
not inferred from the caller's environment. Inspect them separately before execution.

### Resource Mappings in an Existing Owner

`--mapping` reads the same project-relative JSON path in each selected checkout.
Reuse an existing project metadata owner, including the command catalog's mapping
file or `package.json`; no `config.yaml` key or generated registry is introduced.
Root Compose discovery filenames are rejected as mappings to preserve Compose analysis.
Other top-level fields are ignored. `runtimeResources` entries accept only `kind`,
`identity`, `access`, and optional `sharing`:

```json
{
  "runtimeResources": [
    { "kind": "database", "identity": "local-postgres/app-feature-a", "access": "read-write" },
    { "kind": "cache", "identity": "local-redis/feature-a", "access": "read-write" },
    { "kind": "host-port", "identity": "8081/tcp", "access": "read-write" },
    { "kind": "path", "identity": "../shared-fixtures", "access": "read-only", "sharing": "read-only" }
  ]
}
```

Kinds are `container`, `volume`, `network`, `compose-project`, `host-port`, `path`,
`database`, and `cache`. Identities are literal project-owner declarations. Use the
same canonical identifier for the same resource in each checkout; use distinct
database/cache identifiers only after their namespaces are explicitly configured.
Container/volume/network/project mappings use the actual literal resource name;
host ports use `NUMBER/tcp` or `NUMBER/udp`; paths resolve as bind paths do. Arbitrary
database/cache labels are owner assertions, not verified connection settings.

Sharing is permitted only for `path`, `volume`, `database` and `cache`. Every
participating checkout must declare `access: read-only` and `sharing: read-only`
for that identity, and every discovered use must be read-only. A Compose `:ro`
mount alone does not approve sharing. These declarations do not enforce read-only
access at runtime and cannot authorize a writable use or shared container/port.

Both views carry `schema_version: 1`, `revision_sha256`, `sources`, and `findings`.
Each finding has source checkout/path, line where available, exact source-byte
SHA-256 where read, and certainty (`static`, `owner-declared`, or `unknown`).
Resource IDs are opaque SHA-256 fingerprints, so raw names, paths, connection
strings, environment values and parser errors are withheld. Use source locations
for private inspection. Fingerprints are comparison identifiers, not encrypted
secret storage; keep secrets out of owner-supplied resource identities.

Finding statuses distinguish `potential-collision`, `allowed-read-only-sharing`,
`distinct` and `unknown`, with a scoped remediation. `distinct` only means no equal
static identity in another selected checkout. Summary status prioritizes potential
collisions, then incomplete coverage, then `no-static-collision`. `coverage` is
`incomplete` whenever any source/value is unknown or no supported declarations were
found. `supported-declarations` applies only to the scanned subset; **`isolation`
is always `not_verified`**. No result guarantees complete or live isolation.
Use explicit namespaces in the existing owner or run runtime-dependent work serially
when independence cannot be established; this command grants no execution permission.

Reads reject source symlinks/junctions and non-regular files, and are bounded to
1 MiB per file and 8 MiB total. Mapping paths must stay within each checkout and
cannot select environment, credential, private-key or certificate files. Source
access/parse/size failures are unknown; exceeding 2,000 resource/unknown records
rejects the diagnostic. Exit 0
means a report was produced, including collisions/incomplete coverage; exit 1 means
invalid input, unavailable checkout roots or a fatal limit failure. Consumers must
inspect `status` and `coverage`. Refresh after source, mapping or checkout changes;
uninspected source contents have no byte revision and cannot carry a prior pass.

## `.ai-factory.json`

```json
{
  "version": "2.8.0",
  "agents": [
    {
      "id": "claude",
      "skillsDir": ".claude/skills",
      "agentsDir": ".claude/agents",
      "installedSkills": ["aif", "aif-plan", "aif-improve", "aif-implement", "aif-commit", "aif-build-automation"],
      "installedAgentFiles": [
        "best-practices-sidecar.md",
        "commit-preparer.md",
        "docs-auditor.md",
        "implement-coordinator.md",
        "implement-worker.md",
        "loop-critic.md",
        "loop-evaluator.md",
        "loop-invariant-prep.md",
        "loop-orchestrator.md",
        "loop-perf-prep.md",
        "loop-planner.md",
        "loop-producer.md",
        "loop-refiner.md",
        "loop-test-prep.md",
        "plan-coordinator.md",
        "plan-polisher.md",
        "review-sidecar.md",
        "review-validator.md",
        "rules-sidecar.md",
        "security-sidecar.md"
      ],
      "mcp": {
        "github": true,
        "postgres": false,
        "filesystem": false,
        "chromeDevtools": false,
        "playwright": false
      }
    },
    {
      "id": "codex",
      "skillsDir": ".codex/skills",
      "agentsDir": ".codex/agents",
      "configFiles": ["config.toml"],
      "installedSkills": ["aif", "aif-plan", "aif-implement"],
      "installedAgentFiles": [
        "best-practices-sidecar.toml",
        "commit-preparer.toml",
        "docs-auditor.toml",
        "implement-coordinator.toml",
        "implement-worker.toml",
        "plan-coordinator.toml",
        "plan-polisher.toml",
        "review-sidecar.toml",
        "review-validator.toml",
        "security-sidecar.toml"
      ],
      "installedConfigFiles": ["config.toml"],
      "mcp": {
        "github": false,
        "postgres": false,
        "filesystem": false,
        "chromeDevtools": false,
        "playwright": false
      }
    },
    {
      "id": "codex-app",
      "skillsDir": ".agents/skills",
      "installedSkills": ["aif", "aif-plan"],
      "mcp": {
        "github": true,
        "postgres": false,
        "filesystem": true,
        "chromeDevtools": false,
        "playwright": true
      }
    },
    {
      "id": "antigravity",
      "skillsDir": ".agents/skills",
      "agentsDir": ".agents/agents",
      "installedSkills": ["aif", "aif-plan", "aif-implement", "aif-commit"],
      "installedAgentFiles": [
        "best-practices-sidecar.md",
        "commit-preparer.md",
        "docs-auditor.md",
        "implement-coordinator.md",
        "implement-worker.md",
        "plan-coordinator.md",
        "plan-polisher.md",
        "review-sidecar.md",
        "rules-sidecar.md",
        "security-sidecar.md"
      ],
      "mcp": {
        "github": true,
        "postgres": false,
        "filesystem": true,
        "chromeDevtools": false,
        "playwright": false
      }
    }
  ],
  "extensions": [
    {
      "name": "aif-ext-example",
      "source": "https://github.com/user/aif-ext-example.git",
      "version": "1.0.0"
    }
  ]
}
```

The `agents` array can include any built-in agent IDs plus runtime IDs provided by installed extensions. Each agent keeps its own `skillsDir`, installed skills list, and MCP preferences. Runtimes that support custom agent files also persist `agentsDir` and `installedAgentFiles`, so `ai-factory update` can refresh package-managed agent files alongside skills.

Optional top-level `useSymlinks` stores the project's opt-in skill sharing choice.
`skillSymlinks.links` records managed relative links to `.agents/skills/<skill>`;
`skillSymlinks.shared` records hashes of shared trees created by AI Factory for safe
cleanup. These are installation metadata, not `config.yaml` settings. Native
`skillsDir` values and render profiles stay unchanged in this mode. See
[global skills and project symlinks](getting-started.md#global-skills-and-project-symlinks).

Codex additionally persists `configFiles` / `installedConfigFiles` for managed files such as `.codex/config.toml`. Updates refresh files that still match the saved installation baseline; local modifications and untracked pre-existing config files are preserved. Codex app installs Codex-style skills into `.agents/skills` and can write MCP config to `.codex/config.toml`, but it does not define a runtime-global `agentsDir`.

AI Factory also stores internal `managedSkills`, `managedAgentFiles`, `managedConfigFiles`, and `agentFileSources` maps, omitted above for brevity. Managed entries keep source/install hashes. Skill entries may additionally carry `renderContextHash`, which detects changed template paths or shared-runtime profiles even when package source bytes are unchanged, and `rawInstalledHash`, which includes injection content, extension tool-request metadata, and exact file bytes. These fields do not change native agent/config ownership.

Kilo Code follows the same ownership checks when a runtime is deselected: only tracked workflow files matching their saved raw installation receipt are removed. Untracked or modified workflows are preserved. Installing a skill does not delete legacy directories under `.kilocode/skills/`; their names alone do not prove AI Factory ownership or authorize migration.

Removing a runtime deletes its unneeded skills only when they match the saved raw baseline as well as the normalized install hash. Modified skills and legacy entries without a raw baseline are preserved with a warning. Init, update, and upgrade issue a raw baseline only when the complete installed skill matches the rendered package source, verified registered injections, and the declared native tool requests. Unknown files, links, injection markers, or unavailable injection sources prevent a new deletion baseline, including after a skill was reinstalled.

Extensions may declare skill/runtime-scoped `toolPermissions` in their manifest.
Claude Code skill fields carry `aif-ext-tools` ownership comments; no global permission
settings or new `.ai-factory.json` permission map is created.

Updates preserve the
unowned field while its source owner and extension-native declaration stay unchanged.
Replacement removal or changed replacement defaults use the current source field
and recompose remaining requests, without retaining the previous source's grants. Other runtimes are
reported as unsupported. See [Skill Tool Permissions](extensions.md#skill-tool-permissions)
for syntax, native policy behavior, and the package-default reconciliation limit.

`agentFileSources` records bundled or extension ownership. `loadConfig()` still reads legacy Claude-only `subagentsDir`, `installedSubagents`, and `managedSubagents` keys; new saves use the universal names and backfill sources when bundled inventory or installed extension manifests provide evidence.

For Codex, see the [bundled agents and their default models](subagents.md#codex-cli-bundled-agents).

Extension-provided agent files can target non-Claude runtimes such as Codex. Those files are often bounded helper workers (for example, one-shot reviewers or plan polishers), not automatic equivalents of the bundled Claude coordinator agents. Documentation and prompts should describe those support boundaries explicitly instead of implying full parity across runtimes.

AI Factory copies those runtime-specific agent files verbatim; runtime-local keys such as `model`, `model_reasoning_effort`, `sandbox_mode`, and `developer_instructions` belong in the agent file itself rather than in `.ai-factory.json` or workflow prompts. For bounded Codex helpers, prefer read-only advisory workers unless the runtime-native agent truly owns writes to a specific artifact.

Agent-file lifecycle is now consistent across the CLI:
- Bundled `loop-*` files require `aif-loop` in the runtime's `installedSkills`. `init` and `update` (including `--force`) skip them when absent and remove previously tracked bundled loop files from disk and the `installedAgentFiles`, `agentFileSources`, and `managedAgentFiles` fields. This applies to Claude and Codex bundles; extension-owned and untracked user files are preserved. See [Subagents](subagents.md#migration-note).
- `extension add` installs the file, records `installedAgentFiles`, records `agentFileSources`, and writes fresh `managedAgentFiles` hashes immediately.
- `ai-factory update` preserves tracked extension-owned agent files even when an extension manifest is temporarily missing, warns, and skips only the source-driven drift healing that cannot be resolved safely.
- `extension remove` deletes the runtime-local file and prunes `installedAgentFiles`, `agentFileSources`, and `managedAgentFiles` together.

The optional `extensions` array tracks installed extensions by name, original source, and version. `ai-factory update` now refreshes these extensions from their saved sources before base-skill updates, and `ai-factory extension update [name] --force` refreshes them without running the full base-skill update flow.

Extension refresh uses the saved `source` field:

- npm sources are checked against the npm registry and skipped when the published version is unchanged
- GitHub sources fetch `extension.json` through the GitHub API before cloning
- local paths and non-GitHub git sources require `--force` for refresh

When GitHub-backed extension refreshes are frequent, set `GITHUB_TOKEN` to raise the GitHub API rate limit used by these checks.

### Cross-Agent Dispatch

Optional top-level fields configure phase-boundary dispatch for `/aif-loop` and the
spec-driven workflow (`/aif-implement`, `/aif-review`). `ai-factory init`, `update`,
and `upgrade` preserve these fields; they are user-owned, not managed installation state.

```json
{
  "dispatch": "manual",
  "phases": {
    "plan": { "agent": "claude-code", "model": "opus" },
    "implement": { "agent": "antigravity", "timeoutMs": 900000 }
  },
  "dispatchAgents": {
    "my-agent": { "command": "mycli --model {model} --task {prompt}", "defaultModel": "sonnet" }
  }
}
```

- `dispatch` — `manual` (default) prints instructions and never spawns anything; `auto` spawns the target CLI. Any invalid value behaves as `manual`.
- `phases.<phase>` — targets per phase. Valid phases: `plan`, `produce`, `prepare`, `evaluate`, `critique`, `refine` (aif-loop) plus `implement`, `review` (spec-driven workflow). `model` falls back to the agent's `defaultModel`; `timeoutMs` is a positive integer cap for auto spawns (default 600000).
- `dispatchAgents` — per-agent `command` / `defaultModel` overrides. Built-in dispatch ids: `claude-code`, `gemini-cli`, `antigravity`, `chatgpt-cli`, `openrouter-cli`. An agent id that resolves to an installed runtime (including extension-provided ones) maps through its `skillsCliAgent`.

`command` is an **argv template, not a shell string**: it is split on whitespace, then `{model}`, `{phase}`, `{prompt}` are substituted per token in one pass. Values remain literal, including `$$`, `$&` and placeholder-like text inside a prompt/model. Quotes and shell metacharacters have no special meaning, and paths with spaces cannot be expressed as one token; prompts always travel as a single argv element, never through a shell.

`ai-factory dispatch <phase> [--prompt <text>] [--print] [--json]` resolves one phase:

- no dispatch config or no phase entry → exit 0 with empty stdout and stderr (a fully silent no-op, so callers treat it as "continue in-process");
- manual mode or `--print` → a structured `Command:` / `Args:` block on stdout, one argv element per line, copy-safe for prompts with quotes, `$()`, or semicolons;
- auto mode → spawns the command without a shell; at `timeoutMs` the direct child is forcibly terminated with SIGKILL and the command exits 1 with a diagnostic on stderr. This is not a process-tree cleanup guarantee;
- unknown phase or agent → exit 2 with a diagnostic on stderr and empty stdout.

Those stdout rules describe the default text interface. With `--json`, stdout is
exactly one object with `schema_version: 1`, the requested `phase`, and `status`:

| Status | Meaning | Additional fields |
|---|---|---|
| `noop` | Execute the phase in-process | `reason`: `no-config` or `no-phase-entry` |
| `manual` | No child was started | `agent`, `model`, `command: {file, args}`, `instructions` |
| `completed` | The child exited successfully | Phase output still requires validation |
| `error` | Resolution or child execution failed | `reason` or `error`; non-zero exit |

Child stdout is redirected to stderr in JSON mode; it cannot impersonate a
dispatcher result. `--print --json` returns `manual` even under auto configuration.
`DEBUG_FIX=1` or `LOG_LEVEL=debug` enables `[FIX:dispatch]` diagnostics on stderr;
prompts and artifact contents are not logged.

`/aif-loop` Step 4.0 consumes the JSON interface. Non-zero exits and malformed or
mismatched responses become `phase_error` events and fall back in-process.
Manual mode records a phase-bound handoff; resume in the target agent executes it
without redispatch. See [phase dispatch and resume](loop.md#phase-dispatch-and-resume)
for result validation, state and budget handling.

## Codex Skill Directories and Migration

For Codex CLI, AI Factory selects the skill directory from the project state before the command creates any directories. Codex app keeps its `.agents/skills` default.

| Saved Codex CLI target | Project state at command start | Effective target |
|---|---|---|
| Unset or `.codex/skills` | `.agents/` exists as a directory, including an empty one | `.agents/skills` |
| Unset or `.codex/skills` | `.agents/` is absent or is an ordinary file | `.codex/skills` |
| `.agents/skills` | Directory exists or needs recreation | `.agents/skills` |
| Another project-relative path | With or without `.agents/` | Saved path |

The presence of `.codex/` does not override an existing `.agents/` directory. An empty project initialized with both CLI and app retains their separate defaults for that first command, regardless of selection order. A later update sees the app's `.agents/` directory and prepares the CLI migration. Re-init preserves saved shared or custom targets.

### Shared Content and Native Files

CLI and app can use one physical skill directory. AI Factory installs their combined required skill set once, while retaining each runtime's selections and results. Shared content uses `$aif-*`, the effective skill path, `.codex` configuration paths, and a common Codex rendering profile. A singleton keeps its own runtime metadata; sharing does not change either runtime's MCP capabilities.

Custom project paths affect project-local helper references. Home-scope references keep the runtime's normal home skill directory; a project override is not treated as a home override. CLI and app sharing a custom target use the common Codex home profile (`~/.codex/skills`); a singleton app keeps `~/.agents/skills`.

Universal can share a physical skill directory with Codex CLI or Codex app using the common Codex rendering profile and `$aif-*` examples. Universal in its own directory keeps its default profile.

Other incompatible renderers cannot share a physical directory. Nested targets, paths outside the project, unsafe links, and overlaps with native files or migration state are rejected before installed-file changes.

Only skills move. `.codex/agents/`, `.codex/config.toml`, custom native files, and their ownership records stay in place during migration. Later native updates run separately. Removing one runtime preserves skills required by the survivor and preserves `.codex/config.toml` while another runtime still uses it. Moving skills does not guarantee that Codex context-budget warnings disappear.

### Conflicts and Recovery

`init`, `update`, `upgrade`, and mutating extension commands prepare targets before ordinary installation or removal. Preflight compares actual files, including injections, with known bundled or installed extension sources and saved ownership evidence. Compatible copies can be consolidated. A package ships only its own source, so it cannot re-render a copy an older package installed. Such a copy still moves when it matches its saved `installedHash` and its injections match the current composition, but that normalized receipt records observed files and does not prove they are AI Factory's: the new render is written to the target as an ordinary update would write it, the old directory is kept with a warning for you to delete, and files absent from the new source stay in the target. Unknown files, local edits, changed injection content, missing baselines, or unresolved extension sources stop the migration; `--force` does not bypass this check.

If a conflict names two directories, keep both copies and compare the reported skill files with their bundled or installed extension source. Back up local work before resolving it. Restore the proven source revision or reconcile the changes manually, then rerun the command. AI Factory does not merge local edits or invent missing ownership hashes. Unknown entries outside managed skill directories, including empty directories, are retained. Do not delete the whole `.codex` directory.

Migration writes and verifies destination files, atomically saves the new skill target, then removes only proven source files. A project lock prevents concurrent AI Factory mutations. The journal and raw recovery copies live under `.ai-factory/skill-migrations/`. After a migration or rollback completes successfully, cleanup syncs the final files and their directory entries, retires the active journal, and syncs both directories affected by the journal rename before deleting any recovery copies. If a sync fails or the platform cannot sync directories (including native Windows), all recovery copies are retained with a warning and the completed operation does not block later commands. These cleanup barriers do not establish power-loss atomicity for every earlier migration step.

Interrupted or unresolved operations retain their recovery material. Cleanup removes only the current operation's owned files; unknown files and older operation directories are preserved. A backup deletion failure produces a warning without undoing the completed migration or rollback; its remaining backups can be removed manually when no AI Factory command is running.

When starting or recovering an actual migration, AI Factory creates or appends `/skill-migrations/` in `.ai-factory/.gitignore`, preserving existing content and line endings without duplicating the rule. Opening uses `O_NOFOLLOW`; regular-file validation, reading and appending use the same file handle so replacing the filename with a symlink cannot redirect the write. On runtimes without `O_NOFOLLOW` (including native Windows), only exclusive creation is attempted; an existing ignore file is left unchanged with a warning. Unrelated locked operations do not edit this file. A linked, unreadable, or unwritable ignore file produces a warning without blocking migration. Recovery state is local runtime data and does not need to be committed. A `.gitignore` rule does not untrack files already committed to Git.

On POSIX systems, migration and rollback preserve file permission bits, including executable scripts and private config files. Conflicting permissions or concurrent permission changes stop migration. Recovery journals and backup files use `0600`; operation directories use `0700`. Ownership, ACLs, and extended attributes are outside this permission guarantee. Legacy journals without permission history cannot recreate prior files safely on POSIX: recovery retains the material and reports the missing metadata instead of guessing permissions.

After an interruption, rerun the command. Recovery rolls back destination writes if the old config is still current, or finishes cleanup if the new config was committed. If files or `.ai-factory.json` changed concurrently, recovery stops and retains its material. Preserve that directory, reconcile the reported file/config revision with the saved copies, and retry. A later extension or native-update error does not roll back an already committed skill migration.

Set `LOG_LEVEL=debug` for target decisions, rendering profiles, and migration diagnostics. Normal output reports conflicts and recovery locations without requiring debug logging. See [Extensions](extensions.md#shared-skill-targets) for replacement and injection behavior.

## Antigravity Directory Layout and Migration

Antigravity 2.0 uses the `.agents/` directory structure for all agent context, skills, autonomous workers, rules, and MCP configurations.

### Directory Structure

```
your-project/
└── .agents/
    ├── skills/           # Modular Agent Skills in standard multi-file format (SKILL.md)
    │   ├── aif/
    │   │   └── SKILL.md
    │   └── aif-plan/
    │       └── SKILL.md
    ├── agents/           # Native autonomous workers and quality sidecars (subagent: true)
    │   ├── implement-coordinator.md
    │   ├── implement-worker.md
    │   ├── plan-coordinator.md
    │   ├── plan-polisher.md
    │   ├── review-sidecar.md
    │   ├── security-sidecar.md
    │   ├── best-practices-sidecar.md
    │   ├── rules-sidecar.md
    │   ├── commit-preparer.md
    │   └── docs-auditor.md
    ├── rules/            # Project rules with YAML frontmatter triggers
    │   ├── aif-guardrails.md    (trigger: always_on)
    │   └── aif-conventions.md   (trigger: model_decision)
    └── mcp_config.json   # Model Context Protocol configuration
```

### Migration from Antigravity 1.0 (`.agent/`) and Subagents Layout

When running `ai-factory upgrade`:
- **Flat Workflow Staging**: Real Antigravity 1.0 installations that have only `.agent/workflows/<name>.md` (no `.agent/skills/` directories) are detected automatically. Unmodified flat workflows are staged into `.agent/skills/<name>/` with managed state before the skill target migration runs, ensuring a smooth upgrade path.
- **Workflow Cleanup**: AI Factory removes legacy flat workflow files from `.agent/workflows/` only when they match exact historical generator output variants (full package template, simplified frontmatter, or headless). Workflows with user-modified YAML metadata (changed `description:`, added custom fields) or body edits are preserved.
- **Cross-Agent Skill Protection**: Legacy skill directory removal verifies all files against package templates file-by-file with CRLF normalization. Skill directories belonging to other agents (e.g., `.claude/skills/qa/`) or containing user modifications or untracked files are never deleted.
- **Rules Cleanup**: Legacy rules in `.agent/rules/` are compared against known rule templates before removal. User-modified rules are preserved with a warning.
- **Empty Directory Cleanup**: `.agent/workflows/references/`, `.agent/workflows/`, `.agent/rules/`, and `.agent/` are removed bottom-up only when completely empty. If user files exist, the directory structure is preserved.
- **Subagents Migration**: Any legacy `.agents/subagents/` directory on disk is migrated to `.agents/agents/` file-by-file.
  - If the destination does not exist, the file is copied and the source is removed.
  - If the destination exists with identical content, the source copy is removed.
  - **Collision Safety**: If a file in `.agents/subagents/` collides with a destination file in `.agents/agents/` with differing content, the destination is never overwritten, the source file is preserved in `.agents/subagents/`, and a warning is logged.
  - `.agents/subagents/` is removed only if all files were cleanly migrated and the directory is empty.

### Native Agent File and Custom Rule Protection

- **Init and Update**: `ai-factory init` and `ai-factory update` detect pre-existing untracked files in `.agents/agents/` and `.agents/rules/`. Untracked user files and locally modified files are preserved with a warning and never overwritten.
- **Branch creation** follows `/aif-plan` mode, Git settings and Handoff branch preparation. Update refreshes unmodified 2.24 guardrails.
- **Artifact Language Compliance**: Guardrail rules installed in `.agents/rules/aif-guardrails.md` defer generated artifact language to `language.artifacts` in `.ai-factory/config.yaml` (defaulting to English if unspecified), while maintaining code, identifiers, and technical syntax in English, and deferring user communication to `language.ui`.

## `.ai-factory/config.yaml` — User Preferences

User-editable configuration file for language, paths, workflow settings, and rules hierarchy. Created by `/aif` during project setup.

For the complete key-by-key schema plus the built-in skill read/write matrix, see [Config Reference](config-reference.md).

**Two-file architecture:**
- `.ai-factory.json` — CLI state (agents, installed skills, MCP config) — managed by ai-factory package
- `config.yaml` — User preferences (language, paths, workflow) — edited by developers

`/aif` creates the initial `config.yaml` from `skills/aif/references/config-template.yaml`, so the commented template structure is preserved instead of being rewritten as a minimal YAML blob.

On setup reruns, `/aif` updates only the managed key subset it owns (`language.*`, `paths.*`, `workflow.*`, selected `git.*`, and `rules.base`). Existing comments, manual customizations outside the targeted keys, unknown sections, and `rules.<area>` registrations are preserved.

Those comments are intentional: they are part of the human-editable experience for `config.yaml`, not disposable formatting noise.

```yaml
# AI Factory Configuration
# All sections are optional — defaults are used when not specified.

# Language Settings
language:
  # Language for AI-agent communication (prompts, questions, explanations)
  # Options: en, ru, de, fr, es, zh, ja, ko, pt, it
  ui: en

  # Language for generated artifacts (plans, specs, documentation)
  artifacts: en

  # How to handle technical terms: keep | translate | mixed
  technical_terms: keep

# Path Configuration (all relative to project root)
paths:
  description: .ai-factory/DESCRIPTION.md
  architecture: .ai-factory/ARCHITECTURE.md
  docs: docs/
  roadmap: .ai-factory/ROADMAP.md
  research: .ai-factory/RESEARCH.md
  rules_file: .ai-factory/RULES.md
  plan: .ai-factory/PLAN.md
  plans: .ai-factory/plans/
  fix_plan: .ai-factory/FIX_PLAN.md
  security: .ai-factory/SECURITY.md
  references: .ai-factory/references/
  patches: .ai-factory/patches/
  evolutions: .ai-factory/evolutions/
  evolution: .ai-factory/evolution/
  specs: .ai-factory/specs/
  rules: .ai-factory/rules/
  qa: .ai-factory/qa/
  archive: .ai-factory/archive/

# Optional extra context for /aif-warmup
warmup:
  paths: []
  # Example:
  # paths:
  #   - docs/domain/
  #   - infrastructure/decisions.md

# Workflow Settings
workflow:
  explore_mode: regular            # regular | ultra; explicit mode wins
  roadmap_mode: regular            # regular | ultra; explicit regular/ultra wins
  plan_mode: ask                   # ask | fast | full | ultra; explicit mode wins
  spec_policy: optional            # optional | recommended | required (missing-spec behavior)
  improve_check: false             # Codex requires explicit +check even when true
  fix_mode: ask                    # ask | now | plan; --fix-now / --plan-first wins
  fix_patch: true                  # learning patch; --patch / --no-patch wins
  # roadmap_next_mode: full        # optional; otherwise concrete plan_mode or ultra
  # roadmap_next_capacity:         # optional user-owned positive integer estimates
  #   fast: 1
  #   full: 2
  #   ultra: 3
  auto_create_dirs: true           # Create .ai-factory/ directories when missing
  plan_id_format: slug             # full filename / ultra directory ID: slug | sequential
  plan_structure: classic          # classic | task-based commit layout
  analyze_updates_architecture: true
  architecture_updates_roadmap: true
  verify_mode: normal              # strict | normal | lenient

# Git Settings
git:
  enabled: true                    # Set false for non-git repositories
  base_branch: main                # Diff / review / merge target when git is enabled
  create_branches: true            # Full/ultra plans may create branches
  branch_prefix: feature/          # Prefix for auto-created plan branches
  skip_push_after_commit: false    # If true, /aif-commit skips push prompt after commit

# Rules Configuration
rules:
  base: .ai-factory/rules/base.md  # Base rules file
  # api: .ai-factory/rules/api.md
  # frontend: .ai-factory/rules/frontend.md
  # backend: .ai-factory/rules/backend.md
  # database: .ai-factory/rules/database.md
```

For repeated command options, set `workflow.explore_mode: ultra`,
`workflow.plan_mode: full`, `workflow.improve_check: true`, or
`workflow.plan_structure: task-based` to put commit tasks inline rather than in
a classic `## Commit Plan` section. Explicit command arguments override these
defaults where an explicit override exists; `plan_structure` is config-only.
Missing settings use their documented defaults.
See [Command defaults](config-reference.md#command-defaults) for precedence and
one-invocation overrides.

For bug fixes, `workflow.fix_mode: now` skips the mode question and
`workflow.fix_mode: plan` creates a fix plan and stops. `workflow.fix_patch: false`
disables completed-fix learning patches independently of mode. Defaults remain
`ask` and `true`; `--fix-now` / `--plan-first` and `--patch` / `--no-patch`
override them once. Existing fix plans still execute before mode selection.

`/aif-plan-overview` is a read-only consumer of plan/archive paths and language.
`/aif-roadmap-next` also reads roadmap/context paths and optional
`workflow.roadmap_next_mode` / `workflow.roadmap_next_capacity`. Their commented
examples are user-owned and preserved on setup reruns; neither advisor writes
config. See [Roadmap-next defaults](config-reference.md#roadmap-next-defaults).

`/aif-skills-audit` is a read-only config consumer for context paths, scoped rules
and language. It works without config, introduces no keys, and reports in chat
unless `--output` names a new report file. See [installed-library auditing](skills.md#aif-skills-audit).

**Current config-aware skills** read `config.yaml` at Step 0. This currently includes:
- Read-only planning advisors: `/aif-plan-overview`, `/aif-roadmap-next`
- Core workflow and quality commands: `/aif`, `/aif-plan`, `/aif-implement`, `/aif-verify`, `/aif-commit`, `/aif-review`, `/aif-rules-check`, `/aif-roadmap`, `/aif-explore`, `/aif-loop`, `/aif-rules`, `/aif-warmup`
- Additional utility commands: `/aif-architecture`, `/aif-docs`, `/aif-fix`, `/aif-improve`, `/aif-evolve`, `/aif-skills-audit`, `/aif-quality-setup`, `/aif-transfer`, `/aif-reference`, `/aif-distillation`, `/aif-security-checklist`, `/aif-qa`, `/aif-qa-check`, `/aif-archive`

`/aif-quality-setup` reads existing context paths, scoped rules, language and
`git.enabled`; it adds no config keys and does not write config.yaml. Tool choices
and context are resolved independently per repository, including custom relative
paths, skill-context, artifact language and Git preferences; a missing config never
inherits a sibling's settings. The invocation's UI language remains stable. Choices
come from the actual repository/component stack and current setup. Its default
audit is read-only; selected setup writes native tool/manifests/hooks, while CI and
build-file edits stay with their owner skills. See [quality setup](skills.md#aif-quality-setup-auditsetupenhance-paths).

Other skills are config-agnostic for now and rely on repository context, explicit arguments, or fixed non-configurable paths such as `skill-context`.

Current config-agnostic built-ins include `/aif-best-practices`, `/aif-build-automation`, `/aif-ci`, `/aif-dockerize`, `/aif-grounded`, and `/aif-skill-generator`.

**Language semantics:**
- `language.ui` controls prompts, questions, progress updates, summaries, and next-step guidance.
- `language.artifacts` controls generated or persisted artifacts, including plans, fix plans, patches, rules, references, security ignore state, documentation, QA outputs, and `/aif-explore` research snapshots in `paths.research`.
- Explicit `/aif-explore ultra` uses the same language policy and derives named bundles at `<parent(paths.research)>/research/<english-topic-slug>/`; no additional path key is needed.
- `language.technical_terms` controls whether human-readable terminology is kept, translated, or mixed while commands, paths, identifiers, branch names, config keys, package names, API names, machine-readable metadata keys and enum values, and raw errors stay unchanged where required.

**Optional technical writing:** `/aif-docs` can apply
`writing.profile: simple-technical` to exact Markdown paths listed in `writing.targets`, including
runbooks under `paths.docs`. The default is `none` with an empty list. Resolve
the artifact language first; a Russian conversation does not translate an
English document or issue. `writing.dictionary` optionally points to a read-only
project terminology file. Meaning preservation takes priority over style; code,
commands, identifiers, and quoted errors stay exact. This is an editorial aid,
not a requirement-correctness gate or a standards certification. `/aif` preserves
these user-owned settings on reruns. See [Writing settings](config-reference.md#writing)
for configuration, language precedence, and skip behavior.

**Git workflow semantics:**
- `git.enabled: false` disables branch/worktree assumptions entirely.
  `/aif-plan full` still writes `paths.plans/<slug>.md`; `/aif-plan ultra`
  writes `paths.plans/<slug>/index.md` plus phase files.
- `git.base_branch` is the branch used for diff, review, verify, rules-check, and merge guidance. Skills must not hardcode `main`.
- `git.create_branches: false` keeps git awareness enabled but disables
  automatic branch creation for both full and ultra plans.
- `git.skip_push_after_commit: true` makes `/aif-commit` stop after local commit without showing push prompt.
- Ultra is strictly opt-in through `/aif-plan ultra`; no new config key is
  required, and existing fast/full prompts and artifact shapes remain unchanged.
- `paths.plan` remains the default fast-plan file. If you prefer fast plans inside `paths.plans/`, change `paths.plan` manually in `config.yaml`.
- `paths.docs` controls where `/aif-docs` writes the detailed documentation pages. `README.md` remains the landing page in the project root.
- `warmup.paths` is an ordered list of extra files or directories for `/aif-warmup`. Entries resolve from and must stay inside project root; directories are scanned recursively for readable text files. Missing config is equivalent to an empty list.
- `paths.qa` controls where `/aif-qa` and `/aif-qa-check` store QA artifacts. A derived branch slug is appended automatically: `<paths.qa>/<branch-slug>/change-summary.md`, `test-plan.md`, `test-cases.md`, `qa-check.md`, and browser replay scripts under `browser-replay/`. Agent-mode `/aif-qa-check` also uses root-level `<paths.qa>/agent-context.md` and `<paths.qa>/agent-history.md` to reuse non-sensitive cross-QA setup facts and recurring learnings, including stable browser routes/selectors and safe command/test-filter patterns. Run-specific details such as branch names, QA target paths, summary counts, assertion totals, and one-off command transcripts stay in `<paths.qa>/<branch-slug>/qa-check.md`. The slug is a deterministic, filesystem-safe, stable derived value with mandatory 40-character safe-slug truncation and a short hash suffix for collision resistance — see `skills/aif-qa/SKILL.md` for the full algorithm. `/aif-qa-check` binds results to the tested commit plus working tree digest, or to a manual build identifier when git is unavailable, plus deterministic test-case, target, and proven replay-script digests. Replaced replay files are preserved under `browser-replay/history/`.

`workflow.plan_structure` selects the commit layout for newly generated plans:
`classic` (default) uses a separate `## Commit Plan` section, while
`task-based` places explicit, marked commit tasks in the task list and omits
`## Commit Plan`. The value must be `classic` or `task-based`; a missing value
defaults to `classic`, and an invalid value/type produces a warning and falls
back to `classic`. During implementation, a readable saved plan's own layout
takes precedence over the current setting. See [Plan Files](plan-files.md).

**Current schema limits:** `config.yaml` still leaves `.ai-factory/skill-context/` fixed by command contract. `README.md` and `docs-html/` remain fixed by current documentation workflow.

### Rules Hierarchy

AI Factory supports a three-level rules hierarchy:

1. **paths.rules_file** — Axioms (universal project rules)
   - Short, flat list of hard requirements
   - Managed by `/aif-rules`

2. **rules/base.md** — Project-specific base conventions
   - Naming conventions, module boundaries, error handling
   - Created by `/aif` from codebase analysis

3. **rules.<area>** — Area-specific rule file paths in `config.yaml`
   - Examples: `api`, `frontend`, `backend`, `database`
   - Created by `/aif-rules area:<name>`

Each area is a named config key whose value is the rule file path. Example: `rules.api: .ai-factory/rules/api.md`.

**Priority:** More specific rules win. `rules.api` > `rules/base.md` > `paths.rules_file`

## MCP Configuration

AI Factory can configure these MCP servers:

| MCP Server | Use Case | Env Variable |
|------------|----------|--------------|
| GitHub | PRs, issues, repo operations | `GITHUB_TOKEN` |
| Postgres | Database queries | `DATABASE_URL` |
| Filesystem | Advanced file operations | - |
| Chrome Devtools | Browser inspection, debugging, performance | - |
| Playwright | Browser automation, web testing | - |

Configuration saved to agent's settings file (e.g. `.mcp.json` for Claude Code and Universal / Other, `.cursor/mcp.json` for Cursor, `.vscode/mcp.json` for GitHub Copilot, `.roo/mcp.json` for Roo Code, `.kilocode/mcp.json` for Kilo Code, `opencode.json` for OpenCode, `.zcode/config.json` for ZCode, `.codex/config.toml` for Codex app, `.agents/mcp_config.json` for Antigravity).


### Runtime Format Contract

Source of truth for runtime MCP shapes and wrapper examples:
[`skills/aif/references/SETUP-MCP.md`](../skills/aif/references/SETUP-MCP.md)

Quick key mapping:
- Standard MCP runtimes (including Antigravity in `.agents/mcp_config.json`) use `mcpServers.<server>`
- OpenCode uses `mcp.<server>`
- ZCode uses `mcp.servers.<server>` in `.zcode/config.json`
- GitHub Copilot uses `servers.<server>`
- Codex app uses TOML tables under `mcp_servers.<server>`

### Environment Variables

MCP configs use `${VAR}` placeholders for credentials. OpenCode stores credentials under `environment`, GitHub Copilot receives `${env:VAR}` in `.vscode/mcp.json`, and Codex app receives credential names in `env_vars` inside `.codex/config.toml`. Set them before launching the agent:

```bash
export GITHUB_TOKEN="ghp_your_token"
export DATABASE_URL="postgresql://user:pass@localhost:5432/db"
```

Runtime-specific wrapper examples are intentionally centralized in the linked `/aif` MCP reference to avoid docs drift. The setup skill reads it only when configuring selected MCP servers.

## Project Structure

After initialization (example for Claude Code — other agents use their own directory). Paths shown below are the default locations; many AI Factory artifacts can be relocated via `config.yaml`.

```
your-project/
├── .claude/                   # Agent config dir (varies: .cursor/, .codex/, .ai/, etc.)
│   ├── agents/
│   │   ├── best-practices-sidecar.md
│   │   ├── commit-preparer.md
│   │   ├── docs-auditor.md
│   │   ├── implement-coordinator.md
│   │   ├── implement-worker.md
│   │   ├── loop-critic.md
│   │   ├── loop-evaluator.md
│   │   ├── loop-invariant-prep.md
│   │   ├── loop-orchestrator.md
│   │   ├── loop-perf-prep.md
│   │   ├── loop-planner.md
│   │   ├── loop-producer.md
│   │   ├── loop-refiner.md
│   │   ├── loop-test-prep.md
│   │   ├── plan-coordinator.md
│   │   ├── plan-polisher.md
│   │   ├── review-sidecar.md
│   │   ├── review-validator.md
│   │   ├── rules-sidecar.md
│   │   └── security-sidecar.md
│   ├── skills/
│   │   ├── aif/
│   │   ├── aif-plan/
│   │   ├── aif-improve/
│   │   ├── aif-implement/
│   │   ├── aif-commit/
│   │   ├── aif-dockerize/
│   │   ├── aif-build-automation/
│   │   ├── aif-verify/
│   │   ├── aif-docs/
│   │   ├── aif-reference/
│   │   ├── aif-review/
│   │   └── aif-skill-generator/
│   └── settings.local.json    # Permissions config (gitignored)
├── .ai-factory/               # AI Factory working directory
│   ├── DESCRIPTION.md         # Project specification
│   ├── ARCHITECTURE.md        # Architecture decisions and guidelines
│   ├── ROADMAP.md             # Strategic milestones
│   ├── RULES.md               # Project-wide conventions
│   ├── RESEARCH.md            # Regular /aif-explore snapshot
│   ├── research/              # Explicit ultra research bundles
│   │   └── <english-topic-slug>/
│   │       ├── INDEX.md       # Manifest and adaptive artifact index
│   │       ├── RESEARCH.md    # Plan-compatible Active Summary + Sessions
│   │       └── ...            # Only justified C4, ADR, or dependency files
│   ├── PLAN.md                # Current plan (from /aif-plan fast)
│   ├── SECURITY.md            # Ignored security items (from /aif-security-checklist ignore)
│   ├── rules/                 # Base and named area rules
│   ├── archive/               # Archived plans and roadmap snapshots
│   ├── extensions/            # Installed extensions (from ai-factory extension add)
│   │   └── <extension-name>/
│   │       └── extension.json
│   ├── references/            # Knowledge references from external sources (from /aif-reference)
│   │   └── <topic>.md
│   ├── plans/                 # Full .md plans and ultra plan directories
│   │   ├── <branch-name>.md
│   │   └── <ultra-id>/
│   │       ├── index.md
│   │       └── phase-01-<slug>.md
│   ├── skill-context/         # Optional global/build files + individual skill directories; see docs/evolve.md
│   │   ├── aif-fix/
│   │   │   └── SKILL.md
│   │   └── aif-review/
│   │       └── SKILL.md
│   ├── patches/               # Self-improvement patches (from /aif-fix)
│   │   └── 2026-02-07-14.30.md
│   ├── evolutions/            # Evolution logs (from /aif-evolve, directly or via /aif-transfer)
│   │   ├── 2026-02-08-10.00.md
│   │   └── patch-cursor.json  # Incremental evolve cursor (latest processed patch)
│   ├── evolution/             # Active reflex loop state (from /aif-loop)
│   │   ├── current.json
│   │   └── <task-alias>/
│   │       ├── run.json
│   │       ├── history.jsonl
│   │       └── artifact.md
│   └── qa/                    # QA artifacts (from /aif-qa and /aif-qa-check)
│       ├── agent-context.md   # Reusable non-sensitive automated QA setup facts
│       ├── agent-history.md   # Append-only reusable cross-QA learnings
│       └── <branch-slug>/
│           ├── change-summary.md
│           ├── test-plan.md
│           ├── test-cases.md
│           ├── browser-replay/
│           │   ├── TC-NNN.js
│           │   └── history/
│           │       └── TC-NNN-<script-digest>.js
│           └── qa-check.md
├── .mcp.json                  # MCP servers config (Claude Code project scope)
├── .codex/config.toml         # Codex app MCP config when Codex app is selected
└── .ai-factory.json           # AI Factory config
```

## Reflex Loop Files

`/aif-loop` keeps state lean and resumable between sessions. Defaults are shown below; the base loop directory can be relocated via `paths.evolution`.

- `.ai-factory/evolution/current.json` — active loop pointer (to current run)
- `.ai-factory/evolution/<task-alias>/run.json` — current run snapshot (loop execution state)
- `.ai-factory/evolution/<task-alias>/history.jsonl` — append-only event history
- `.ai-factory/evolution/<task-alias>/artifact.md` — latest artifact output

For full phase contracts and stop conditions, see [Reflex Loop](loop.md).

## Evolution Cursor File

`/aif-evolve` uses a lightweight cursor to process patches incrementally. Defaults are shown below; patch and evolution-log directories can be relocated via `paths.patches` and `paths.evolutions`.

- `.ai-factory/evolutions/patch-cursor.json` — last processed patch marker
- First run (no cursor): evolve reads all patches
- Subsequent runs: evolve reads patches newer than the cursor (plus a small overlap window to catch missed points)
- To force a full rescan: delete `patch-cursor.json` and run `/aif-evolve` again

`/aif-transfer` reuses the current project's `paths.evolutions` for an approved delegated
evolve log, but it does not copy source patches into `paths.patches` and never reads or
advances the current patch cursor for transferred evidence.

## Best Practices

### Artifact Ownership and Context Gates
- Keep context artifact ownership command-scoped (roadmap and `ultra` specs by `/aif-roadmap`, rules by `/aif-rules`, architecture by `/aif-architecture`, research by `/aif-explore`).
- Treat `/aif-rules-check`, `/aif-commit`, `/aif-review`, and `/aif-verify` as read-only consumers of context artifacts by default.
- Use `WARN` for non-blocking gate findings (missing optional files, ambiguous mapping, `WARN [spec-drift]`) and `ERROR` for blocking violations.
- Parseable quality gates append a final `aif-gate-result` JSON block with lowercase `pass` / `warn` / `fail` status values; see [Quality Gates](quality-gates.md).

### Logging
All implementations include verbose, configurable logging:
- Use log levels (DEBUG, INFO, WARN, ERROR)
- Control via `LOG_LEVEL` environment variable
- Implement rotation for file-based logs

### Commits
- Commit checkpoints every 3-5 tasks for large features
- Follow conventional commits format
- Meaningful messages, not just "update code"

### Testing
- Always asked before creating plan
- If "no tests" - no test tasks created
- Never sneaks in test code

## See Also

- [Getting Started](getting-started.md) — installation, supported agents, first project
- [Development Workflow](workflow.md) — how to use the workflow skills
- [Config Reference](config-reference.md) — full `config.yaml` schema and skill usage matrix
- [Reflex Loop](loop.md) — contracts and storage layout for `/aif-loop`
- [Extensions](extensions.md) — writing and installing extensions
- [Security](security.md) — how external skills are scanned before use
