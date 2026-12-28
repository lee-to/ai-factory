// Covers: spec pin writes: ## Spec Context generation and preservation, selectors, --prune, --dry-run, sanitization, guards
// Moved from: 02-pin-and-trace, 03-review-regressions, 04-audit-fixes-and-impact, 05-comprehensive-audit-fixes, 07-review-audit-regressions, 07b-app-context-and-lifecycle, 08-audit-and-review-fixes
import { createSpecFixtures, createSupOverviewDir, createTracePinDir, IDENTITY_PLAN_REL as identityPlanRel } from './spec-test-fixtures.mjs';

export async function runPin(ctx, shared = {}) {
  const { TEMP_DIR, assert, checkPlanSpecPins, checkSpecs, cliPath, computeSpecHash, ensurePlansDir, ensureSpecProject, ensureSpecsDir, execFileSync, exitCodeFromError, fs, getSpecStatus, parsePlanSpecContext, path, pinPlanSpecContext, readPlanAndPhaseTokens, runSpecCliInProcess, traceSpecs, writeConfig, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { changelogGuardDir, ctxNfrDir, isolatedExtDir, review3Dir, singularPlanDir } = shared;
  const { writeOverview, writeContext } = createSpecFixtures(ctx);
  const { resolveExternalSpecFile } = await import('../../dist/core/spec/external.js');

  // --- from 02-pin-and-trace.mjs:5 ---
  const tracePinDir = createTracePinDir(ctx, 'trace-pin-fixture');
  writeSpecFile(tracePinDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-05
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Auth

## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login succeeds, THE SYSTEM SHALL issue a token.
- \`SPEC-AUTH-REQ-002\` [MVP]: WHEN MFA is enabled, THE SYSTEM SHALL verify TOTP.
- \`SPEC-AUTH-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`SamlPort\`.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** user **When** login **Then** token | \`integration\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** mfa **When** verify **Then** ok | \`unit\` |
| \`SPEC-AUTH-AC-003\` | \`SPEC-AUTH-EXT-001\` | \`Extension-Contract\` | **Given** port **When** compiled **Then** passes | \`unit\` |
| \`SPEC-AUTH-AC-099\` | \`SPEC-AUTH-REQ-001\` | \`Boundary\` | **Given** orphan **When** checked **Then** ok | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial auth context |
`);

  // Standalone fast plan without ## Spec Context is exempt under spec_policy: required,
  // while a full/ultra plan without ## Spec Context MUST fail with spec-context-missing.
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/PLAN.md'), '# Fast Plan\n\n## Tasks\n- [ ] Quick fix\n');
  writePlanFile(tracePinDir, 'ultra-auth/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Auth Plan

## Settings
- Commit strategy: per-task

## Phase Index
1. [Phase 1](phase-01.md) — Tasks 1

## Tasks
- [ ] Task 1: Implement SPEC-AUTH-CAP-001 and SPEC-AUTH-REQ-001
`);
  writePlanFile(tracePinDir, 'ultra-auth/phase-01.md', `## Task 1: Implement login
Covers SPEC-AUTH-AC-001 and SPEC-AUTH-AC-099.
`);

  const missingCtxReport = await checkSpecs(tracePinDir);
  assert.equal(missingCtxReport.status, 'fail', 'Full/ultra plan without ## Spec Context must fail under spec_policy: required');
  assert.ok(missingCtxReport.findings.some(f => f.code === 'spec-context-missing' && f.file.endsWith('index.md')));
  assert.ok(!missingCtxReport.findings.some(f => f.file.endsWith('PLAN.md') && f.code === 'spec-context-missing'),
    'Standalone fast plan PLAN.md must remain exempt from spec-context-missing');

  // Verify --format github emits ::error annotation
  let ghOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--format', 'github'], {
      cwd: tracePinDir,
      encoding: 'utf8',
    });
  } catch (err) {
    ghOut = err.stdout ?? '';
  }
  assert.ok(ghOut.includes('::error file=.ai-factory/plans/ultra-auth/index.md,title=spec-context-missing::'),
    `--format github must emit GitHub error annotation, got: ${ghOut}`);

  // Dry-run pin does not modify disk
  const dryPin = await pinPlanSpecContext(tracePinDir, '.ai-factory/plans/ultra-auth', { dryRun: true });
  assert.equal(dryPin.pinned.length, 2);
  assert.ok(!fs.readFileSync(path.join(tracePinDir, '.ai-factory/plans/ultra-auth/index.md'), 'utf8').includes('## Spec Context'));

  // CLI spec pin updates ultra index.md deterministically and passes spec check --strict
  const pinCliOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '.ai-factory/plans/ultra-auth', '--json',
  ], { cwd: tracePinDir, encoding: 'utf8' }));
  assert.equal(pinCliOut.status, 'ok');
  assert.equal(pinCliOut.updated, true);
  const pinnedCheck = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'check', '--strict', '--json',
  ], { cwd: tracePinDir, encoding: 'utf8' }));
  assert.equal(pinnedCheck.status, 'pass',
    `After ai-factory spec pin, spec check --strict must pass: ${JSON.stringify(pinnedCheck)}`);

  // Re-pin preserves custom In-Scope Requirements while refreshing hashes
  const indexPath = path.join(tracePinDir, '.ai-factory/plans/ultra-auth/index.md');
  fs.writeFileSync(
    indexPath,
    fs.readFileSync(indexPath, 'utf8')
      .replace(/In-Scope Requirements:[^\n]+/, 'In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001'),
  );
  await pinPlanSpecContext(tracePinDir, '.ai-factory/plans/ultra-auth');
  assert.ok(fs.readFileSync(indexPath, 'utf8').includes('In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001'),
    'spec pin must preserve existing In-Scope Requirements selection');

  // Adding external markdown links to specs inside ultra index.md must NOT cause traceSpecs
  // to scan the spec files as phase files (no false MVP coverage or false Backlog leak).
  fs.writeFileSync(
    indexPath,
    `${fs.readFileSync(indexPath, 'utf8')}\n## References\n- [Overview](../../specs/00-overview.md)\n- [Auth Spec](../../specs/01-auth.md)\n`,
  );
  // Non-ultra directory without <!-- aif:plan-mode:ultra --> must be ignored by checkSpecs
  fs.mkdirSync(path.join(tracePinDir, '.ai-factory/plans/scratch-notes'), { recursive: true });
  writePlanFile(tracePinDir, 'scratch-notes/index.md', '# Scratch notes\n');
  const checkWithSpecLinks = await checkSpecs(tracePinDir);
  assert.ok(!checkWithSpecLinks.findings.some(f => f.file?.includes('scratch-notes/index.md')),
    'Non-ultra directory index.md without marker must be ignored by checkSpecs');

  // spec trace detects covered (CAP-001), partial (CAP-002), extReserved (CAP-003 without EXT task), deferred (CAP-004).
  // Pinning Extension Points Reserved alone must NOT mark CAP-003 as covered without an actual task.
  const traceReport = await traceSpecs(tracePinDir);
  assert.equal(traceReport.summary.mvpCovered, 1);
  assert.equal(traceReport.summary.mvpPartial, 1);
  assert.equal(traceReport.summary.extCovered, 0, 'Pinning Extension Points Reserved without a task must keep EXT as reserved');
  assert.equal(traceReport.summary.extReserved, 1);
  assert.equal(traceReport.summary.leaked, 0);

  // Adding an actual task referencing SPEC-AUTH-EXT-001 moves CAP-003 to extCovered; removing it restores extReserved.
  const phase01Path = path.join(tracePinDir, '.ai-factory/plans/ultra-auth/phase-01.md');
  const originalPhase01 = fs.readFileSync(phase01Path, 'utf8');
  fs.writeFileSync(
    phase01Path,
    `${originalPhase01}\n- [ ] Reserve seam SPEC-AUTH-EXT-001 and verify SPEC-AUTH-AC-003\n`,
  );
  const traceExtCoveredReport = await traceSpecs(tracePinDir);
  assert.equal(traceExtCoveredReport.summary.extCovered, 1, 'Plan task referencing EXT seam must mark CAP-003 as extCovered');
  assert.equal(traceExtCoveredReport.summary.extReserved, 0);
  fs.writeFileSync(phase01Path, originalPhase01);
  const traceReservedReport = await traceSpecs(tracePinDir);
  assert.equal(traceReservedReport.summary.extCovered, 0);
  assert.equal(traceReservedReport.summary.extReserved, 1);

  // A task mentioning only the deferred CAP ID must NOT count as extension-seam implementation.
  fs.writeFileSync(
    phase01Path,
    `${originalPhase01}\n- [ ] Implement SPEC-AUTH-CAP-003\n`,
  );
  const traceCapOnlyReport = await traceSpecs(tracePinDir);
  assert.equal(traceCapOnlyReport.summary.extCovered, 0, 'CAP-only task must not mark an extension point as covered');
  assert.equal(traceCapOnlyReport.summary.extReserved, 1, 'CAP-only task must keep the extension point reserved');
  fs.writeFileSync(phase01Path, originalPhase01);

  let traceStrictStatus = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'trace', '--strict', '--json'], {
      cwd: tracePinDir,
      encoding: 'utf8',
    });
  } catch (err) {
    traceStrictStatus = exitCodeFromError(err);
  }
  assert.equal(traceStrictStatus, 1, 'spec trace --strict must exit 1 when an MVP capability is partial/uncovered');

  // Adding a negative/risk mention of SPEC-AUTH-CAP-004 outside task implementation must NOT trigger leaked
  fs.writeFileSync(
    path.join(tracePinDir, '.ai-factory/plans/ultra-auth/phase-01.md'),
    `## Task 1: Implement login
Covers SPEC-AUTH-AC-001 and SPEC-AUTH-AC-099.
- Out of Scope: SPEC-AUTH-CAP-004 (do not implement SPEC-AUTH-CAP-004).

## Phase Risks and Mitigations
- Risk: Accidental scope creep from SPEC-AUTH-CAP-004.
`,
  );
  const nonLeakedTrace = await traceSpecs(tracePinDir);
  assert.equal(nonLeakedTrace.summary.leaked, 0, 'Negative/risk mention of Backlog ID in phase file must not count as leaked');

  // Adding SPEC-AUTH-CAP-004 (Backlog) to tasks triggers leaked detection
  fs.writeFileSync(
    path.join(tracePinDir, '.ai-factory/plans/ultra-auth/phase-01.md'),
    '## Task 1\n- [ ] Implement SPEC-AUTH-CAP-004\n',
  );
  const leakedTrace = await traceSpecs(tracePinDir);
  assert.equal(leakedTrace.summary.leaked, 1, 'Backlog item referenced in task checklist must be flagged as leaked');

  // Missing specs under workflow.spec_policy: required fails spec check
  const reqMissingDir = path.join(TEMP_DIR, 'required-missing-specs');
  fs.mkdirSync(path.join(reqMissingDir, '.ai-factory'), { recursive: true });
  writeConfig(reqMissingDir, 'workflow:\n  spec_policy: required\n');
  const reqMissingReport = await checkSpecs(reqMissingDir);
  assert.equal(reqMissingReport.status, 'fail');
  assert.ok(reqMissingReport.findings.some(f => f.code === 'spec-missing' && f.level === 'fail'));

  // --- from 02-pin-and-trace.mjs:193 ---
  // 14. Fence-aware pinPlanSpecContext, comma-separated --context, scope refresh on re-pin, and unknown statusTag in traceSpecs
  writeSpecFile(tracePinDir, '02-billing.md', `---
id: spec-billing
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-05
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Billing

## 8. Open Questions
<!-- aif:section:open-questions -->
- None
`);
  const fencePlanPath = path.join(tracePinDir, '.ai-factory/plans/fenced-plan.md');
  fs.writeFileSync(fencePlanPath, `# Fenced Plan

\`\`\`markdown
## Spec Context
Fake block inside fence

## Tasks
- [ ] Fake task inside fence
\`\`\`

## Tasks
- [ ] Real task
`);
  const fencePinOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '.ai-factory/plans/fenced-plan.md', '--context', 'auth,billing', '--json',
  ], { cwd: tracePinDir, encoding: 'utf8' }));
  assert.equal(fencePinOut.status, 'ok');
  assert.deepEqual(
    fencePinOut.pinned.map(p => p.file),
    ['.ai-factory/specs/00-overview.md', '.ai-factory/specs/01-auth.md', '.ai-factory/specs/02-billing.md'],
    'Comma-separated --context auth,billing must pin overview and both selected contexts',
  );
  const fencedPlanText = fs.readFileSync(fencePlanPath, 'utf8');
  const realSpecCtxPos = fencedPlanText.indexOf('\n## Spec Context\nSpecs:');
  const realTasksPos = fencedPlanText.indexOf('\n## Tasks\n- [ ] Real task');
  const fenceEndPos = fencedPlanText.indexOf('\n```\n');
  assert.ok(realSpecCtxPos > fenceEndPos && realSpecCtxPos < realTasksPos,
    'pinPlanSpecContext must insert ## Spec Context outside fenced code blocks and before real ## Tasks');
  assert.ok(fencedPlanText.includes('Fake block inside fence'),
    'pinPlanSpecContext must preserve fenced example blocks untouched');

  // Re-pin refreshes Deferred (Backlog) / Excluded (Out of Scope) from overview while keeping In-Scope / Extension Points
  const overviewPath = path.join(tracePinDir, '.ai-factory/specs/00-overview.md');
  fs.writeFileSync(
    overviewPath,
    fs.readFileSync(overviewPath, 'utf8').replace(
      '| `SPEC-AUTH-CAP-004` | `AUTH` | Audit | `[Backlog]` | — | — | Backlog |',
      '| `SPEC-AUTH-CAP-004` | `AUTH` | Audit | `[Out of Scope]` | — | — | Excluded |',
    ),
  );
  await pinPlanSpecContext(tracePinDir, '.ai-factory/plans/ultra-auth');
  const refreshedIndexText = fs.readFileSync(indexPath, 'utf8');
  assert.ok(refreshedIndexText.includes('Deferred (Backlog): —'),
    'Re-pin must refresh Deferred (Backlog) from overview scope register');
  assert.ok(refreshedIndexText.includes('Excluded (Out of Scope): SPEC-AUTH-CAP-004'),
    'Re-pin must refresh Excluded (Out of Scope) from overview scope register');

  // Re-pin when ## Spec Context sits at EOF without trailing newline
  const eofCtxPlanPath = path.join(tracePinDir, '.ai-factory/plans/eof-ctx-plan.md');
  fs.writeFileSync(eofCtxPlanPath, '# EOF Context Plan\n\n## Spec Context');
  await pinPlanSpecContext(tracePinDir, '.ai-factory/plans/eof-ctx-plan.md');
  const eofPinnedText = fs.readFileSync(eofCtxPlanPath, 'utf8');
  assert.equal(eofPinnedText.match(/^## Spec Context/gm)?.length, 1,
    'Re-pinning ## Spec Context at EOF without trailing newline must not duplicate the heading');

  // All-superseded specs directory must reject pinning instead of writing an empty Specs: block
  const supersededDir = path.join(TEMP_DIR, 'all-superseded-specs');
  ensureSpecProject(supersededDir);
  writeSpecFile(supersededDir, '00-overview.md', `---
id: spec-overview
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-v0]
---
<!-- aif:spec-mode:modular -->

# Old Overview
`);
  writePlanFile(supersededDir, 'plan.md', '# Plan\n\n## Tasks\n- [ ] Task 1\n');
  await assert.rejects(
    pinPlanSpecContext(supersededDir, '.ai-factory/plans/plan.md'),
    /No active non-superseded specification files were selected to pin/,
    'pinPlanSpecContext must fail instead of writing an empty Specs: list when all specs are superseded',
  );

  // Malformed status tag in Master Scope Register maps to coverage: 'unknown', not 'excluded'
  fs.writeFileSync(
    overviewPath,
    `${fs.readFileSync(overviewPath, 'utf8')}| \`SPEC-AUTH-CAP-099\` | \`AUTH\` | Bad | \`[INVALID]\` | — | — | M1 |\n`,
  );
  const unknownCapTrace = await traceSpecs(tracePinDir);
  const unknownCap = unknownCapTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-099');
  assert.equal(unknownCap?.coverage, 'unknown', 'Malformed status tag must map to coverage "unknown" rather than "excluded"');
  const unknownMilestone = unknownCapTrace.summary.byMilestone?.find(m => m.milestone === 'M1');
  assert.ok(unknownMilestone, 'Trace must aggregate capabilities by milestone');
  assert.ok((unknownMilestone.unknown ?? 0) >= 1, 'Unknown coverage must have a named milestone counter');
  assert.equal(
    unknownMilestone.total,
    unknownMilestone.covered + unknownMilestone.partial + unknownMilestone.unlinked + unknownMilestone.reserved +
      unknownMilestone.deferred + unknownMilestone.excluded + unknownMilestone.leaked + unknownMilestone.unknown,
    'Milestone counters must add up to total (unknown coverage must not be dropped)',
  );
  assert.ok(Array.isArray(unknownCapTrace.warnings), 'Trace warnings must always be an array, even when empty');

  // --- from 02-pin-and-trace.mjs:307 ---
  // 15. Review improvements: top-level checklist negative mention, --context In-Scope scoping, combined selector rejection, and superseded --context skip
  const scopedDir = path.join(TEMP_DIR, 'scoped-pin-fixture');
  ensureSpecProject(scopedDir);
  writeSpecFile(scopedDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-06
---
<!-- aif:spec-mode:modular -->

# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`BILLING\` | [02-billing.md](02-billing.md) | Billing | Standard | \`accepted\` |
| 05 | \`NOTIFY\` | [05-notify.md](05-notify.md) | Notify | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | \`SsoPort\` | Backlog |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoices | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M2 |
| \`SPEC-BILLING-CAP-002\` | \`BILLING\` | Tax | \`[Backlog + extension point]\` | \`SPEC-BILLING-EXT-001, SPEC-BILLING-AC-002\` | \`TaxPort\` | Backlog |
| \`SPEC-BILLING-CAP-003\` | \`BILLING\` | Dunning | \`[Backlog]\` | — | — | Backlog |
| \`SPEC-NOTIFY-CAP-001\` | \`NOTIFY\` | Alerts | \`[MVP]\` | \`SPEC-NOTIFY-REQ-001, SPEC-NOTIFY-AC-001\` | — | M1 |
`);
  writeSpecFile(scopedDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Auth

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login runs, THE SYSTEM SHALL verify password.
- \`SPEC-AUTH-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`SsoPort\`.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** u **When** l **Then** ok | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-EXT-001\` | \`Extension-Contract\` | **Given** p **When** c **Then** ok | \`unit\` |
`);
  writeSpecFile(scopedDir, '02-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Billing

## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: WHEN invoice runs, THE SYSTEM SHALL store invoice.
- \`SPEC-BILLING-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`TaxPort\`.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** i **When** c **Then** ok | \`unit\` |
| \`SPEC-BILLING-AC-002\` | \`SPEC-BILLING-EXT-001\` | \`Extension-Contract\` | **Given** p **When** c **Then** ok | \`unit\` |
`);
  writeSpecFile(scopedDir, '03-legacy.md', `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Legacy
`);
  writeSpecFile(scopedDir, '05-notify.md', `---
id: spec-notify
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Notify

## 6. Requirements
- \`SPEC-NOTIFY-REQ-001\` [MVP]: WHEN alert triggers, THE SYSTEM SHALL send email.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-NOTIFY-AC-001\` | \`SPEC-NOTIFY-REQ-001\` | \`Positive\` | **Given** a **When** s **Then** ok | \`unit\` |
`);

  const scopedPlanPath = path.join(scopedDir, '.ai-factory/plans/auth-only.md');
  fs.writeFileSync(scopedPlanPath, `# Auth Only Plan

## Tasks
- [ ] Implement SPEC-AUTH-CAP-001
- [ ] Do not implement SPEC-BILLING-CAP-003
`);

  const scopedPin = await pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
    contexts: ['auth'],
  });
  assert.ok(scopedPin.specContextBlock.includes('In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-AUTH-REQ-001\n'),
    `--context auth must scope In-Scope Requirements to AUTH only, got:\n${scopedPin.specContextBlock}`);
  assert.ok(scopedPin.specContextBlock.includes('Extension Points Reserved: SPEC-AUTH-EXT-001 (SsoPort)\n'),
    `--context auth must scope Extension Points Reserved to AUTH only, got:\n${scopedPin.specContextBlock}`);
  assert.ok(scopedPin.specContextBlock.includes('Deferred (Backlog): SPEC-BILLING-CAP-003\n'),
    '--context auth must keep overview Deferred (Backlog) guardrails');
  assert.ok(scopedPin.specContextBlock.includes('Norm: v1'),
    `Pinned spec lines must record the normalization contract version, got:\n${scopedPin.specContextBlock}`);

  const scopedTrace = await traceSpecs(scopedDir);
  assert.equal(scopedTrace.summary.leaked, 0,
    'Top-level checklist negative mention ("Do not implement SPEC-BILLING-CAP-003") must not flag leaked');

  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs/01-auth.md'],
      contexts: ['auth'],
    }),
    /Cannot combine --specs and --context/,
    'pinPlanSpecContext must reject combining --specs and --context',
  );

  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      contexts: ['legacy'],
    }),
    /Context "legacy" not found in active specifications/,
    'pinPlanSpecContext --context must ignore superseded specifications',
  );

  // --- from 02-pin-and-trace.mjs:459 ---
  // 16. Review fixes: re-pin with explicit --context, CLI option order, MVP task-only trace,
  //     shared NFR leak guard, superseded AC exclusion, localized phase headings, and --specs guards
  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      contexts: ['billing'],
    }),
    /Refusing to drop 1 spec reference\(s\) from ## Spec Context \(\.ai-factory\/specs\/01-auth\.md\)/,
    'Explicit --context selection must not silently drop existing pins without --prune',
  );

  const repinBilling = await pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
    contexts: ['billing'],
    prune: true,
  });
  assert.ok(repinBilling.specContextBlock.includes('In-Scope Requirements: SPEC-BILLING-CAP-001, SPEC-BILLING-REQ-001\n'),
    `Re-pinning with --context billing must refresh In-Scope Requirements, got:\n${repinBilling.specContextBlock}`);
  assert.ok(repinBilling.specContextBlock.includes('Extension Points Reserved: SPEC-BILLING-EXT-001 (TaxPort)\n'),
    `Re-pinning with --context billing must refresh Extension Points Reserved, got:\n${repinBilling.specContextBlock}`);
  assert.ok(
    repinBilling.skipped.some(s => s.file === '.ai-factory/specs/01-auth.md' && s.reason === 'unselected'),
    `--prune must report dropped references as unselected, got: ${JSON.stringify(repinBilling.skipped)}`,
  );

  // CLI: --context before <planPath> (comma-separated and repeatable) must parse planPath cleanly
  const cliBeforeOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '--context', 'auth,billing', '.ai-factory/plans/auth-only.md', '--dry-run', '--json',
  ], { cwd: scopedDir, encoding: 'utf8' }));
  assert.equal(cliBeforeOut.status, 'ok');
  assert.equal(cliBeforeOut.pinned.length, 3);

  const cliRepeatOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '--context', 'auth', '--context', 'billing', '.ai-factory/plans/auth-only.md', '--dry-run', '--json',
  ], { cwd: scopedDir, encoding: 'utf8' }));
  assert.equal(cliRepeatOut.status, 'ok');
  assert.equal(cliRepeatOut.pinned.length, 3);

  // --specs validation guards: directory, non-spec markdown, and superseded-only
  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs'],
    }),
    /Spec path is not a file/,
    '--specs must reject directories',
  );
  writeSpecFile(scopedDir, 'notes.md', '# Just notes\n');
  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs/notes.md'],
    }),
    /not an active modular spec/,
    '--specs must reject non-spec markdown files',
  );
  await assert.rejects(
    pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs/03-legacy.md'],
      prune: true,
    }),
    /No active non-superseded specification files were selected to pin/,
    '--specs must not pin superseded specs',
  );

  // Fresh fixture for task-only MVP trace, shared NFR non-leak, superseded orphanAcs exclusion,
  // non-checkbox task sub-bullets, localized phase headings, and trace --strict under required policy
  const traceFixDir = path.join(TEMP_DIR, 'trace-fix-fixture');
  ensureSpecsDir(traceFixDir);
  fs.mkdirSync(path.join(traceFixDir, '.ai-factory/plans/ultra-ru'), { recursive: true });
  writeSpecFile(traceFixDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-APP-NFR-102\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | MFA | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M1 |
| \`SPEC-AUTH-CAP-003\` | \`AUTH\` | Audit | \`[Backlog]\` | \`SPEC-APP-NFR-102\` | — | Backlog |
`);
  writeSpecFile(traceFixDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Auth

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login runs, THE SYSTEM SHALL verify credentials.
- \`SPEC-AUTH-REQ-002\` [MVP]: WHEN MFA runs, THE SYSTEM SHALL verify TOTP.
- \`SPEC-APP-NFR-102\` [MVP]: THE SYSTEM SHALL audit security events.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** u **When** l **Then** ok | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** m **When** v **Then** ok | \`unit\` |
`);
  writeSpecFile(traceFixDir, '02-old.md', `---
id: spec-old
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Old

## 6. Requirements
- \`SPEC-OLD-REQ-001\` [MVP]: WHEN old runs, THE SYSTEM SHALL exit.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-OLD-AC-001\` | \`SPEC-OLD-REQ-001\` | \`Positive\` | **Given** o **When** r **Then** ok | \`unit\` |
`);
  writePlanFile(traceFixDir, 'empty-pinned.md', `# Empty Pinned Plan

## Tasks
- [ ] Setup project scaffolding
`);
  await pinPlanSpecContext(traceFixDir, '.ai-factory/plans/empty-pinned.md');

  // Even after spec pin populated In-Scope Requirements with SPEC-AUTH-CAP-001 and SPEC-AUTH-CAP-002,
  // traceSpecs must report mvpCovered=0 and mvpPartial=2 when no tasks reference them.
  const emptyTrace = await traceSpecs(traceFixDir);
  assert.equal(emptyTrace.summary.mvpCovered, 0, 'Pinning ## Spec Context alone must not mark MVP capabilities as covered');
  assert.equal(emptyTrace.summary.mvpPartial, 2, 'MVP capabilities without task references must remain partial');
  assert.deepEqual(emptyTrace.orphanAcs, [], 'Superseded spec ACs must not appear in orphanAcs');

  // Non-checkbox bullet inside ## Tasks + REQ/AC/NFR covers CAP-001 without leaking CAP-003,
  // while touching only SPEC-APP-NFR-102 keeps CAP-001 partial with missingReqs/missingAcs.
  writePlanFile(traceFixDir, 'empty-pinned.md', `# Full Plan

## Tasks
- [ ] Task 1: Enforce security logging
  - Implements SPEC-APP-NFR-102
`);
  await pinPlanSpecContext(traceFixDir, '.ai-factory/plans/empty-pinned.md');
  const partialNfrOnlyTrace = await traceSpecs(traceFixDir);
  assert.equal(partialNfrOnlyTrace.summary.mvpCovered, 0, 'Touching only shared/single NFR without REQ and AC must remain partial');
  assert.equal(partialNfrOnlyTrace.summary.mvpPartial, 2);

  writePlanFile(traceFixDir, 'empty-pinned.md', `# Full Plan

## Tasks
- [ ] Task 1: Enforce security logging
  - Implements SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, and SPEC-APP-NFR-102
`);
  await pinPlanSpecContext(traceFixDir, '.ai-factory/plans/empty-pinned.md');
  const fullSubBulletTrace = await traceSpecs(traceFixDir);
  assert.equal(fullSubBulletTrace.summary.mvpCovered, 1, 'Task sub-bullet inside ## Tasks must count toward MVP coverage');
  assert.equal(fullSubBulletTrace.summary.leaked, 0, 'Shared SPEC-APP-NFR-102 linked by MVP must not trigger Backlog leak');

  writePlanFile(traceFixDir, 'ultra-ru/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Plan

## Phase Index
1. [Phase 1](phase-01.md) — Tasks 1

## Tasks
- [ ] Task 1: MFA
`);
  writePlanFile(traceFixDir, 'ultra-ru/phase-01.md', `## Task 1: MFA
Covers SPEC-AUTH-REQ-002 and SPEC-AUTH-AC-002.
`);
  const ruTrace = await traceSpecs(traceFixDir);
  assert.equal(ruTrace.summary.mvpCovered, 2, '## Task heading in ultra phase must be traced');

  // spec trace --strict must exit 1 and explain spec_policy: required when active=false
  let requiredTraceStatus = 0;
  let requiredTraceOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'trace', '--strict'], {
      cwd: reqMissingDir,
      encoding: 'utf8',
    });
  } catch (err) {
    requiredTraceStatus = exitCodeFromError(err);
    requiredTraceOut = `${err.stdout ?? ''}\n${err.stderr ?? ''}`;
  }
  assert.equal(requiredTraceStatus, 1, 'spec trace --strict must exit 1 when workflow.spec_policy: required and specs are missing');
  assert.ok(
    requiredTraceOut.includes('spec_policy: required') && requiredTraceOut.includes('spec-missing'),
    `spec trace --strict text output must explain workflow.spec_policy: required failure, got: ${requiredTraceOut}`,
  );

  // FIX_PLAN.md exempt from spec-context-missing when unpinned, yet validated if it carries ## Spec Context
  fs.writeFileSync(path.join(tracePinDir, '.ai-factory/FIX_PLAN.md'), '# Fix Plan\n\n## Fix Checklist\n- [ ] Quick fix\n');
  const fixExemptCheck = await checkSpecs(tracePinDir);
  assert.ok(!fixExemptCheck.findings.some(f => f.file?.endsWith('FIX_PLAN.md') && f.code === 'spec-context-missing'),
    'FIX_PLAN.md without ## Spec Context must be exempt from spec-context-missing under spec_policy: required');
  fs.writeFileSync(
    path.join(tracePinDir, '.ai-factory/FIX_PLAN.md'),
    '# Fix Plan\n\n## Spec Context\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  const fixPinnedCheck = await checkSpecs(tracePinDir);
  assert.ok(fixPinnedCheck.findings.some(f => f.file?.endsWith('FIX_PLAN.md') && f.code === 'spec-unpinned'),
    'FIX_PLAN.md carrying ## Spec Context must still be checked for unpinned/drifted specs');

  // All-superseded specs under workflow.spec_policy: required must not trigger spec-context-missing on plans
  writeConfig(supersededDir, 'workflow:\n  spec_policy: required\n');
  const supersededCheck = await checkSpecs(supersededDir);
  assert.ok(!supersededCheck.findings.some(f => f.code === 'spec-context-missing'),
    'All-superseded specs directory must not trigger spec-context-missing under spec_policy: required');

  // In-project symlinked spec passed to --specs deduplicates via canonical path (gracefully skipped if OS denies symlinks)
  let inProjSymlinkCreated = false;
  const aliasSpecAbs = path.join(scopedDir, '.ai-factory/specs/04-auth-alias.md');
  try {
    fs.symlinkSync(path.join(scopedDir, '.ai-factory/specs/01-auth.md'), aliasSpecAbs);
    inProjSymlinkCreated = true;
  } catch (err) {
    inProjSymlinkCreated = false;
    console.warn(`WARN: symlinks unavailable (${err.code ?? err.message}); skipping in-project symlink dedup test`);
  }
  if (inProjSymlinkCreated) {
    const symlinkPin = await pinPlanSpecContext(scopedDir, '.ai-factory/plans/auth-only.md', {
      specs: ['.ai-factory/specs/01-auth.md', '.ai-factory/specs/04-auth-alias.md'],
      dryRun: true,
      prune: true,
    });
    const authPins = symlinkPin.pinned.filter(p => p.file.includes('01-auth') || p.file.includes('04-auth-alias'));
    assert.equal(authPins.length, 1, 'In-project symlinked spec passed alongside its target must deduplicate to 1 pinned entry');
    assert.equal(authPins[0].file, '.ai-factory/specs/01-auth.md');
    const symlinkCheck = await checkSpecs(scopedDir);
    assert.ok(
      !symlinkCheck.findings.some(f => f.code === 'spec-duplicate-artifact-id' || f.code === 'spec-duplicate-id'),
      `In-project symlink alias in specsDir must not trigger duplicate ID findings, got: ${JSON.stringify(symlinkCheck.findings)}`,
    );
  }

  // Re-pinning scoped plan without flags preserves scope boundary when placeholder '—' is present,
  // inserts ## Spec Context before ## Tasks, and ignores Requirements Reconciliation in traceSpecs
  const notifyPlanRel = '.ai-factory/plans/notify-only.md';
  const notifyPlanAbs = path.join(scopedDir, notifyPlanRel);
  fs.writeFileSync(notifyPlanAbs, `# Notification Plan\n\n## Tasks\n- [ ] Task 1: SPEC-NOTIFY-REQ-001\n`);
  await pinPlanSpecContext(scopedDir, notifyPlanRel, { contexts: ['notify'] });
  const notifyPinnedText = fs.readFileSync(notifyPlanAbs, 'utf8');
  assert.ok(
    notifyPinnedText.indexOf('## Spec Context') > -1 &&
      notifyPinnedText.indexOf('## Spec Context') < notifyPinnedText.indexOf('## Tasks'),
    `pinPlanSpecContext must insert ## Spec Context before ## Tasks heading, got:\n${notifyPinnedText}`,
  );

  fs.writeFileSync(
    notifyPlanAbs,
    `${notifyPinnedText.replace(
      '## Tasks',
      `## Requirements Reconciliation\n| Decision | Source | Evidence |\n|---|---|---|\n| Defer SPEC-BILLING-CAP-003 | 00-overview.md | backlog check |\n| Note SPEC-BILLING-REQ-001 belongs to billing | 02-billing.md | separate plan |\n\n## Tasks`,
    )}`,
  );
  const repinnedNotify = await pinPlanSpecContext(scopedDir, notifyPlanRel);
  assert.ok(
    repinnedNotify.specContextBlock.includes('Extension Points Reserved: —\n') &&
      !repinnedNotify.specContextBlock.includes('SPEC-BILLING-EXT-001') &&
      !repinnedNotify.specContextBlock.includes('SPEC-AUTH-EXT-001'),
    `Re-pinning scoped plan without flags must keep Extension Points Reserved: — without leaking unpinned EXT IDs, got:\n${repinnedNotify.specContextBlock}`,
  );

  const scopedReTrace = await traceSpecs(scopedDir);
  assert.equal(
    scopedReTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage,
    'partial',
    'Requirements Reconciliation must not mark SPEC-BILLING-CAP-001 as covered',
  );
  assert.ok(
    scopedReTrace.capabilities.some(c => c.capId === 'SPEC-BILLING-CAP-002'),
    'SPEC-BILLING-CAP-002 must be present before asserting its plan attribution',
  );
  assert.ok(
    !scopedReTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-002')?.plans.includes(notifyPlanRel),
    'Re-pinned notify plan must not be attributed to SPEC-BILLING-CAP-002',
  );
  assert.equal(scopedReTrace.summary.leaked, 0, 'Table row in Requirements Reconciliation must not trigger false Backlog leak');

  // --- from 02-pin-and-trace.mjs:747 ---
  // 17. Review suggestion regressions: localized/multiline negative mentions, phase ## Tasks plural,
  //     --context Context ID lookup, curated Extension Points preservation, hyphenated cross-cutting NFR IDs,
  //     and trace --strict / dry-run CLI fixes.
  fs.writeFileSync(
    path.join(scopedDir, '.ai-factory/specs/00-overview.md'),
    fs.readFileSync(path.join(scopedDir, '.ai-factory/specs/00-overview.md'), 'utf8')
      .replace(
        '| 05 | `NOTIFY` | [05-notify.md](05-notify.md) | Notify | Standard | `accepted` |',
        '| 05 | `NOTIFY` | [05-notify.md](05-notify.md) | Notify | Standard | `accepted` |\n| 06 | `IDENTITY` | [06-user-identity.md](06-user-identity.md) | Identity | Standard | `accepted` |',
      )
      .replace(
        '| `SPEC-NOTIFY-CAP-001` | `NOTIFY` | Alerts | `[MVP]` | `SPEC-NOTIFY-REQ-001, SPEC-NOTIFY-AC-001` | — | M1 |',
        '| `SPEC-NOTIFY-CAP-001` | `NOTIFY` | Alerts | `[MVP]` | `SPEC-NOTIFY-REQ-001, SPEC-NOTIFY-AC-001, SPEC-APP-NFR-106` | — | M1 |\n| `SPEC-IDENTITY-CAP-001` | `IDENTITY` | SSO ID | `[MVP]` | `SPEC-IDENTITY-REQ-001, SPEC-IDENTITY-AC-001` | — | M1 |',
      ) + '\n## 6. Cross-Cutting NFRs\n- `SPEC-APP-NFR-106` [MVP]: THE SYSTEM SHALL rate-limit endpoints.\n\n## 7. Cross-Cutting Acceptance Criteria\n<!-- aif:section:acceptance-criteria -->\n| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |\n|---|---|---|---|---|\n| `SPEC-APP-AC-106` | `SPEC-APP-NFR-106` | `Security` | **Given** a **When** b **Then** c | `unit` |\n',
  );
  writeSpecFile(scopedDir, '06-user-identity.md', `---
id: spec-user-identity
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Identity

## 6. Requirements
- \`SPEC-IDENTITY-REQ-001\` [MVP]: WHEN authenticating, THE SYSTEM SHALL resolve user identity.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-IDENTITY-AC-001\` | \`SPEC-IDENTITY-REQ-001\` | \`Positive\` | **Given** id **When** auth **Then** ok | \`unit\` |
`);
  writeRoadmap(scopedDir, '- [ ] **M1** — Core\n- [ ] **M2** — Billing\n');

  fs.writeFileSync(path.join(scopedDir, identityPlanRel), '# Identity Plan\n\n## Tasks\n- [ ] Task 1\n');
  const identityPin = await pinPlanSpecContext(scopedDir, identityPlanRel, {
    contexts: ['IDENTITY'],
    dryRun: true,
  });
  assert.ok(
    identityPin.pinned.some(p => p.file.endsWith('06-user-identity.md')) &&
      identityPin.specContextBlock.includes('In-Scope Requirements: SPEC-IDENTITY-CAP-001, SPEC-IDENTITY-REQ-001\n'),
    `--context IDENTITY must resolve via Bounded Contexts Map Context ID, got:\n${identityPin.specContextBlock}`,
  );

  // Curated Extension Points Reserved: — must remain preserved on re-pin without flags
  const curatedAuthPlanRel = '.ai-factory/plans/curated-auth.md';
  const curatedAuthPlanAbs = path.join(scopedDir, curatedAuthPlanRel);
  fs.writeFileSync(curatedAuthPlanAbs, `# Curated Auth Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: old)
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: old)
  In-Scope Requirements: SPEC-AUTH-CAP-001
  Extension Points Reserved: —

## Tasks
- [ ] Task 1: Implement SPEC-AUTH-CAP-001
  - Do not implement SPEC-BILLING-CAP-003
  - Excluded (Out of Scope): SPEC-BILLING-CAP-003
  - Out of Scope:
    - \`SPEC-BILLING-CAP-003\`

### Out of Scope
- \`SPEC-BILLING-CAP-003\`
`);
  const repinnedCurated = await pinPlanSpecContext(scopedDir, curatedAuthPlanRel);
  assert.ok(
    repinnedCurated.specContextBlock.includes('In-Scope Requirements: SPEC-AUTH-CAP-001\n') &&
      repinnedCurated.specContextBlock.includes('Extension Points Reserved: —\n'),
    `Re-pin without flags must preserve curated In-Scope and Extension Points Reserved: —, got:\n${repinnedCurated.specContextBlock}`,
  );

  // A spec path containing a space must not duplicate its pin line on every re-pin: the
  // canonical pin line has to be recognized as parsed and regenerated, not preserved.
  const spacedSpecDir = path.join(TEMP_DIR, 'spaced-spec-pin');
  ensureSpecProject(spacedSpecDir);
  writeSpecFile(spacedSpecDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  writeSpecFile(spacedSpecDir, '01-auth context.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Auth
`);
  const spacedPlanRel = '.ai-factory/plans/spaced.md';
  fs.writeFileSync(path.join(spacedSpecDir, spacedPlanRel), '# Spaced Plan\n\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(spacedSpecDir, spacedPlanRel);
  const spacedRepin = await pinPlanSpecContext(spacedSpecDir, spacedPlanRel);
  const spacedPlanText = fs.readFileSync(path.join(spacedSpecDir, spacedPlanRel), 'utf8');
  assert.equal(spacedRepin.updated, false, 'Re-pin of a spec path with a space must be a no-op');
  assert.equal(
    (spacedPlanText.match(/01-auth context\.md/g) ?? []).length,
    1,
    `A spec path with a space must be pinned exactly once, got:\n${spacedPlanText}`,
  );

  // Explicit --specs selection omitting 00-overview.md must not wipe curated scope lines
  const noOverviewDir = path.join(TEMP_DIR, 'explicit-no-overview');
  ensureSpecProject(noOverviewDir);
  writeSpecFile(noOverviewDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract (if \`[Backlog + extension point]\`) | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Auth | \`[MVP]\` | \`SPEC-AUTH-REQ-001\` | - | M1 |
`);
  writeSpecFile(noOverviewDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Auth
`);
  const noOverviewPlanRel = '.ai-factory/plans/curated.md';
  fs.writeFileSync(path.join(noOverviewDir, noOverviewPlanRel), `# Curated

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: old)
In-Scope Requirements: SPEC-KEPT-001
Extension Points Reserved: SPEC-KEPT-EXT-001 (KeptPort)

## Tasks
- [ ] Task 1
`);
  const noOverviewPin = await pinPlanSpecContext(noOverviewDir, noOverviewPlanRel, {
    specs: ['.ai-factory/specs/01-auth.md'],
  });
  assert.ok(
    noOverviewPin.specContextBlock.includes('In-Scope Requirements: SPEC-KEPT-001\n') &&
      noOverviewPin.specContextBlock.includes('Extension Points Reserved: SPEC-KEPT-EXT-001 (KeptPort)\n'),
    `Explicit --specs without 00-overview.md must preserve curated In-Scope and Extension Points Reserved, got:\n${noOverviewPin.specContextBlock}`,
  );

  // Mixed line endings: a single CRLF must not convert an LF plan wholesale
  const mixedEolPlanRel = '.ai-factory/plans/mixed-eol.md';
  const mixedEolPlanAbs = path.join(noOverviewDir, mixedEolPlanRel);
  fs.writeFileSync(mixedEolPlanAbs, '# Mixed\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-auth.md` (Version: 1.0.0, Status: accepted, SHA256: old)\nIn-Scope Requirements: SPEC-KEPT-001\n\n## Tasks\n- [ ] Task 1\r\n- [ ] Task 2\n');
  await pinPlanSpecContext(noOverviewDir, mixedEolPlanRel, { specs: ['.ai-factory/specs/01-auth.md'] });
  const mixedEolContent = fs.readFileSync(mixedEolPlanAbs, 'utf8');
  assert.ok(!mixedEolContent.includes('\r\n'), 'Mostly-LF plan must keep LF endings after pin');
  assert.ok(mixedEolContent.includes('- [ ] Task 1\n- [ ] Task 2'), 'Mixed-EOL plan content must be preserved');

  // UTF-8 BOM is preserved and mixed endings normalize to the dominant LF
  const bomEolPlanRel = '.ai-factory/plans/bom-mixed-eol.md';
  const bomEolPlanAbs = path.join(noOverviewDir, bomEolPlanRel);
  fs.writeFileSync(
    bomEolPlanAbs,
    '\uFEFF# BOM Plan\r\n\r\n## Spec Context\r\nSpecs:\r\n- `.ai-factory/specs/01-auth.md` (Version: 1.0.0, Status: accepted, SHA256: old)\nIn-Scope Requirements: SPEC-KEPT-001\n\n## Tasks\n- [ ] Task 1\n- [ ] Task 2\n- [ ] Task 3\n- [ ] Task 4\n',
  );
  await pinPlanSpecContext(noOverviewDir, bomEolPlanRel, { specs: ['.ai-factory/specs/01-auth.md'] });
  const bomEolContent = fs.readFileSync(bomEolPlanAbs, 'utf8');
  assert.ok(bomEolContent.startsWith('\uFEFF# BOM Plan'), 'UTF-8 BOM must be preserved at the start of the plan');
  assert.ok(!bomEolContent.includes('\r\n'), 'Mixed CRLF/LF plan must normalize to the dominant LF ending');
  assert.ok(bomEolContent.includes('## Spec Context'), 'BOM plan must keep its Spec Context');

  // Multiline frontmatter version must not inject a heading into ## Spec Context
  writeSpecFile(noOverviewDir, '02-weird.md', `---
id: spec-weird
type: spec
status: accepted
version: "1.0\\n## Evil"
---
<!-- aif:spec-mode:modular -->
# Weird
`);
  const weirdPin = await pinPlanSpecContext(noOverviewDir, noOverviewPlanRel, {
    specs: ['.ai-factory/specs/02-weird.md'],
    prune: true,
  });
  assert.ok(
    !weirdPin.specContextBlock.split('\n').slice(1).some(l => l.startsWith('## ')),
    `Multiline version must not inject a heading into ## Spec Context, got:\n${weirdPin.specContextBlock}`,
  );
  assert.ok(weirdPin.specContextBlock.includes('(Version: 1.0 ## Evil, Status: accepted, SHA256: '),
    `Multiline version must be flattened, got:\n${weirdPin.specContextBlock}`);

  // Ultra phase file using plural ## Tasks heading with ### Task 1: must trace SPEC-IDENTITY-CAP-001
  fs.mkdirSync(path.join(scopedDir, '.ai-factory/plans/ultra-identity'), { recursive: true });
  writePlanFile(scopedDir, 'ultra-identity/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Identity

## Phase Index
1. [Phase 1](phase-01.md) — Task 1
`);
  writePlanFile(scopedDir, 'ultra-identity/phase-01.md', `## Tasks
### Task 1: Identity
Implements SPEC-IDENTITY-REQ-001 and SPEC-IDENTITY-AC-001.
`);
  await pinPlanSpecContext(scopedDir, '.ai-factory/plans/ultra-identity', { contexts: ['IDENTITY'] });

  // External spec pinned via --specs outside paths.specs stays pinned on flagless re-pin
  fs.mkdirSync(path.join(scopedDir, 'docs/extra-specs'), { recursive: true });
  const extraSpecRel = 'docs/extra-specs/09-extra.md';
  fs.writeFileSync(path.join(scopedDir, extraSpecRel), `---
id: spec-extra
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

# Extra
`);
  fs.writeFileSync(path.join(scopedDir, identityPlanRel), '# Identity External Plan\n\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(scopedDir, identityPlanRel, { specs: [extraSpecRel] });
  const repinnedExtra = await pinPlanSpecContext(scopedDir, identityPlanRel);
  assert.ok(
    repinnedExtra.pinned.some(p => p.file === extraSpecRel),
    'Flagless re-pin must preserve previously pinned active spec outside paths.specs',
  );
  assert.ok(
    repinnedExtra.specContextBlock.includes('Deferred (Backlog): —\n'),
    `External --specs pin without 00-overview.md must not inherit unpinned overview Deferred rows, got:\n${repinnedExtra.specContextBlock}`,
  );

  // Hyphenated SPEC-APP-NFR-106 passes spec check --strict and localized negative mentions do not leak
  const scopedCheck = await checkSpecs(scopedDir);
  assert.ok(
    !scopedCheck.findings.some(f => f.id === 'SPEC-APP-NFR-106' || f.message.includes('SPEC-APP-NFR-106')),
    `Hyphenated SPEC-APP-NFR-106 must be recognized cleanly, got: ${JSON.stringify(scopedCheck.findings)}`,
  );
  const finalScopedTrace = await traceSpecs(scopedDir);
  assert.equal(finalScopedTrace.summary.leaked, 0, 'Localized and multiline negative mentions must not trigger leaked');
  assert.equal(
    finalScopedTrace.capabilities.find(c => c.capId === 'SPEC-IDENTITY-CAP-001')?.coverage,
    'covered',
    'Ultra phase file with plural ## Tasks heading must trace MVP coverage',
  );
  assert.ok(
    finalScopedTrace.capabilities.find(c => c.capId === 'SPEC-NOTIFY-CAP-001')?.linkedReqs.includes('SPEC-APP-NFR-106'),
    'Hyphenated SPEC-APP-NFR-106 must appear in trace linkedReqs',
  );

  // CLI dry-run wording & non-strict required trace warning & strict unknown coverage failure
  const dryPinCliOut = execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', identityPlanRel, '--dry-run',
  ], { cwd: scopedDir, encoding: 'utf8' });
  assert.ok(dryPinCliOut.includes('Dry-run: would pin'), `Expected improved dry-run message, got: ${dryPinCliOut}`);

  const warnTraceCliOut = execFileSync(process.execPath, [
    cliPath, 'spec', 'trace',
  ], { cwd: reqMissingDir, encoding: 'utf8' });
  assert.ok(
    warnTraceCliOut.includes('WARN [spec-missing]') && warnTraceCliOut.includes('spec_policy: required'),
    `Non-strict spec trace under spec_policy: required must emit WARN [spec-missing], got: ${warnTraceCliOut}`,
  );

  // --- from 03-review-regressions.mjs:108 ---
  //     (c) Superseded 00-overview.md must not populate ## Spec Context or report getSpecStatus.active=true
  const supOverviewDir = createSupOverviewDir(ctx, 'superseded-overview-pin');
  const supStatus = await getSpecStatus(supOverviewDir);
  assert.equal(supStatus.active, false, 'getSpecStatus must report active: false when 00-overview.md is superseded');
  const supPin = await pinPlanSpecContext(supOverviewDir, '.ai-factory/plans/p.md', { dryRun: true });
  assert.ok(
    supPin.specContextBlock.includes('In-Scope Requirements: —\n') &&
      supPin.specContextBlock.includes('Deferred (Backlog): —\n'),
    `Superseded 00-overview.md must not inject stale scope rows into ## Spec Context, got:\n${supPin.specContextBlock}`,
  );

  // Active overview without Master Scope Register must produce a trace gap, not pass
  const noScopeDir = path.join(TEMP_DIR, 'trace-no-scope');
  ensureSpecsDir(noScopeDir);
  writeSpecFile(noScopeDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  const noScopeTrace = await traceSpecs(noScopeDir);
  assert.equal(noScopeTrace.hasGaps, true, 'trace must report gaps when active overview has no Master Scope Register');
  assert.ok(noScopeTrace.warnings?.some(w => w.code === 'spec-trace-scope-missing'),
    'trace must warn with spec-trace-scope-missing when Master Scope Register is absent');

  // --- from 03-review-regressions.mjs:811 ---
  // 21. Review fixes: refresh-mode spec pin rejects all-missing/superseded refs instead of expanding scope,
  //     and spec check --format github --strict emits ::error annotations for warnings.
  const staleRefreshPlanRel = '.ai-factory/plans/stale-refresh.md';
  fs.writeFileSync(path.join(scopedDir, staleRefreshPlanRel), `# Stale Refresh Plan

## Spec Context
Specs:
- \`.ai-factory/specs/03-legacy.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
- \`.ai-factory/specs/99-deleted.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'b'.repeat(64)})

## Tasks
- [ ] Task 1
`);
  await assert.rejects(
    pinPlanSpecContext(scopedDir, staleRefreshPlanRel),
    /All specification references in ## Spec Context are missing, inactive, or superseded/,
    'Refresh-mode pinPlanSpecContext must fail instead of expanding scope when all existing refs are missing or superseded',
  );

  const strictGhDir = path.join(TEMP_DIR, 'strict-github-warnings');
  ensureSpecsDir(strictGhDir);
  writeSpecFile(strictGhDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeSpecFile(strictGhDir, 'notes.md', '# Unmarked legacy file\n');
  const strictGhRes = await runSpecCliInProcess(strictGhDir, ['check', '--format', 'github', '--strict']);
  assert.equal(strictGhRes.status, 1, 'spec check --format github --strict must exit 1 on warning findings');
  assert.ok(
    strictGhRes.stdout.includes('::error file=.ai-factory/specs/notes.md,title=spec-unmarked-file::'),
    `spec check --format github --strict must promote warnings to ::error annotations, got: ${strictGhRes.stdout}`,
  );

  // --- from 03-review-regressions.mjs:851 ---
  // 22. Review suggestion improvements: numbered anchor headings, flagless external-spec refresh without overview, and traceSpecs status/hasGaps
  const numberedPlanRel = '.ai-factory/plans/numbered-tasks.md';
  fs.writeFileSync(path.join(scopedDir, numberedPlanRel), `# Numbered Plan\n\n## 1. Tasks\n- [ ] Task 1\n`);
  await pinPlanSpecContext(scopedDir, numberedPlanRel, { contexts: ['auth'] });
  const numberedPlanText = fs.readFileSync(path.join(scopedDir, numberedPlanRel), 'utf8');
  assert.ok(
    numberedPlanText.indexOf('## Spec Context') > -1 &&
      numberedPlanText.indexOf('## Spec Context') < numberedPlanText.indexOf('## 1. Tasks'),
    `pinPlanSpecContext must insert ## Spec Context before numbered ## 1. Tasks heading, got:\n${numberedPlanText}`,
  );

  // Flagless refresh when paths.specs has no 00-overview.md but plan already pins an external spec
  const extOnlyDir = path.join(TEMP_DIR, 'external-refresh-no-overview');
  ensurePlansDir(extOnlyDir);
  fs.mkdirSync(path.join(extOnlyDir, 'docs/specs'), { recursive: true });
  const extOnlySpecRel = 'docs/specs/standalone.md';
  fs.writeFileSync(path.join(extOnlyDir, extOnlySpecRel), `---
id: spec-standalone
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

# Standalone Spec
- \`SPEC-EXT-REQ-001\` [MVP]: Rule v1.
`);
  const extOnlyPlanRel = '.ai-factory/plans/ext-plan.md';
  fs.writeFileSync(path.join(extOnlyDir, extOnlyPlanRel), `# External Plan\n\n## 1. Tasks\n- [ ] Task 1\n`);
  await pinPlanSpecContext(extOnlyDir, extOnlyPlanRel, { specs: [extOnlySpecRel] });
  fs.writeFileSync(path.join(extOnlyDir, extOnlySpecRel), fs.readFileSync(path.join(extOnlyDir, extOnlySpecRel), 'utf8').replace('Rule v1.', 'Rule v2.'));
  const extRefreshed = await pinPlanSpecContext(extOnlyDir, extOnlyPlanRel);
  assert.equal(extRefreshed.updated, true, 'Flagless refresh must update external spec pin even without 00-overview.md');
  assert.equal(extRefreshed.pinned[0]?.file, extOnlySpecRel);

  // traceSpecs returns status & hasGaps directly
  const traceWarnReport = await traceSpecs(ctxNfrDir);
  assert.equal(traceWarnReport.hasGaps, true);
  assert.equal(traceWarnReport.status, 'warn');
  const traceStrictReport = await traceSpecs(ctxNfrDir, undefined, { strict: true });
  assert.equal(traceStrictReport.hasGaps, true);
  assert.equal(traceStrictReport.status, 'fail');

  // --- from 04-audit-fixes-and-impact.mjs:47 ---
  // 25. Review suggestion fixes: H3 task heading tokens in traceSpecs, singular ## Task pin anchor,
  //     positional empty specsDir error message, and flagless symlink alias deduplication in pinPlanSpecContext.
  await pinPlanSpecContext(singularPlanDir, '.ai-factory/plans/single-task.md');
  const singularPinnedText = fs.readFileSync(path.join(singularPlanDir, '.ai-factory/plans/single-task.md'), 'utf8');
  assert.ok(
    singularPinnedText.indexOf('## Spec Context') > -1 &&
      singularPinnedText.indexOf('## Spec Context') < singularPinnedText.indexOf('## Task 1:'),
    `pinPlanSpecContext must insert ## Spec Context before singular ## Task 1: heading, got:\n${singularPinnedText}`,
  );

  // H3 heading inside ## Tasks traces SPEC-* token while negative H3 heading does not leak
  fs.writeFileSync(
    path.join(singularPlanDir, '.ai-factory/specs/00-overview.md'),
    `${fs.readFileSync(path.join(singularPlanDir, '.ai-factory/specs/00-overview.md'), 'utf8')}| \`SPEC-SING-CAP-002\` | \`SING\` | Deferred | \`[Backlog]\` | — | — | Backlog |\n`,
  );
  writePlanFile(singularPlanDir, 'single-task.md', `# H3 Heading Plan

## Tasks
### Task 1: Implement SPEC-SING-REQ-001 and SPEC-SING-AC-001
Details without repeating REQ/AC IDs.

### Task 2: Do not implement SPEC-SING-CAP-002
Guardrail only.
`);
  const h3Trace = await traceSpecs(singularPlanDir);
  assert.equal(h3Trace.summary.mvpCovered, 1, 'H3 task heading inside ## Tasks must count toward MVP coverage');
  assert.equal(h3Trace.summary.leaked, 0, 'Negative H3 task heading must not trigger leaked');

  const emptyPositionalRes = await runSpecCliInProcess(singularPlanDir, ['check', '']);
  assert.equal(emptyPositionalRes.status, 1, 'spec check "" must fail with exit code 1');
  assert.ok(
    emptyPositionalRes.stderr.includes('Specification directory argument must be non-empty.'),
    `Empty positional specsDir must not blame --dir, got: ${emptyPositionalRes.stderr}`,
  );

  let specDirAliasOk = false;
  try {
    fs.symlinkSync(
      path.join(singularPlanDir, '.ai-factory/specs/01-sing.md'),
      path.join(singularPlanDir, '.ai-factory/specs/00-alias.md'),
    );
    specDirAliasOk = true;
  } catch (err) {
    specDirAliasOk = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping spec dir alias dedup test`);
  }
  if (specDirAliasOk) {
    const dedupPlanRel = '.ai-factory/plans/dedup-alias.md';
    fs.writeFileSync(path.join(singularPlanDir, dedupPlanRel), '# Dedup Plan\n\n## Tasks\n- [ ] Task 1\n');
    const dedupPin = await pinPlanSpecContext(singularPlanDir, dedupPlanRel, { dryRun: true });
    const singMatches = dedupPin.pinned.filter(p => p.file.endsWith('01-sing.md') || p.file.endsWith('00-alias.md'));
    assert.equal(singMatches.length, 1, 'Flagless pinPlanSpecContext must deduplicate in-project symlink aliases in paths.specs');
    assert.equal(singMatches[0].file, '.ai-factory/specs/01-sing.md');
  }

  // --- from 05-comprehensive-audit-fixes.mjs:290 ---
  // (f) pinPlanSpecContext rejects missing status and warns on missing version
  const badMetaDir = path.join(TEMP_DIR, 'pin-missing-meta');
  ensureSpecProject(badMetaDir);
  writePlanFile(badMetaDir, 'p.md', '# Plan\n\n## Tasks\n- [ ] T1\n');
  writeSpecFile(badMetaDir, '00-overview.md', '---\nid: ov\ntype: spec\n---\n<!-- aif:spec-mode:modular -->\n# Ov\n');
  await assert.rejects(
    pinPlanSpecContext(badMetaDir, '.ai-factory/plans/p.md'),
    /missing a valid frontmatter status/,
    'pinPlanSpecContext must reject specs missing frontmatter status',
  );
  writeSpecFile(badMetaDir, '00-overview.md', '---\nid: ov\ntype: spec\nstatus: accepted\n---\n<!-- aif:spec-mode:modular -->\n# Ov\n');
  const noVersionPin = await pinPlanSpecContext(badMetaDir, '.ai-factory/plans/p.md');
  assert.ok(
    noVersionPin.warnings?.some(w => w.code === 'spec-pin-missing-version'),
    'pinPlanSpecContext must emit spec-pin-missing-version warning when version is omitted',
  );

  // --- from 05-comprehensive-audit-fixes.mjs:520 ---
  // (b) & (d) pinPlanSpecContext with --specs omitting 00-overview.md still warns spec-scope-leak, and pre-H2 tasks marker works
  const scopedPinLeak = await pinPlanSpecContext(review3Dir, '.ai-factory/plans/scoped-pin.md', {
    specs: ['.ai-factory/specs/01-core.md'],
    dryRun: true,
  });
  assert.ok(
    scopedPinLeak.warnings?.some(
      w => w.code === 'spec-scope-leak' && w.file === '.ai-factory/plans/scoped-pin.md' && typeof w.line === 'number' && w.line > 0,
    ),
    `pinPlanSpecContext with --specs omitting 00-overview.md must still warn spec-scope-leak with line, got: ${JSON.stringify(scopedPinLeak.warnings)}`,
  );

  // --- from 05-comprehensive-audit-fixes.mjs:723 ---
  // (i) spec pin text output prints file:line on warnings, and fenced-only H2 does not steal trailing <!-- aif:section:tasks -->
  const fencedThenTasksPlanPath = path.join(review3Dir, '.ai-factory/plans/fenced-then-tasks.md');
  fs.writeFileSync(
    fencedThenTasksPlanPath,
    '# Fenced Then Tasks\n\n## Example\n```text\nexample\n```\n\n<!-- aif:section:tasks -->\n## Custom Worklist\n- Plain bullet SPEC-CORE-CAP-002\n',
  );
  const pinTextRes = await runSpecCliInProcess(review3Dir, ['pin', '.ai-factory/plans/fenced-then-tasks.md', '--dry-run']);
  assert.equal(pinTextRes.status, 0, `spec pin --dry-run must exit 0, got:\n${pinTextRes.stderr}`);
  assert.ok(
    pinTextRes.stdout.includes('WARN [spec-scope-leak] .ai-factory/plans/fenced-then-tasks.md:10:'),
    `spec pin text output must include file:line on spec-scope-leak warning, got:\n${pinTextRes.stdout}`,
  );

  // --- from 07-review-audit-regressions.mjs:44 ---
  // 1. Pin regenerates only canonical lines: tasks, subsections, and H1 appendices survive.
  const preserveDir = path.join(TEMP_DIR, 'pin-preserves-content');
  ensureSpecProject(preserveDir);
  writeOverview(preserveDir);
  writeContext(preserveDir, '01-auth.md', 'spec-auth');
  const preservePlanRel = '.ai-factory/plans/preserve-plan.md';
  writePlanFile(preserveDir, 'preserve-plan.md', `# Preserve Plan

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified) trailing note
- .ai-factory/specs/01-auth.md
Reviewer note that must survive.

### Phase 1: Setup
- [ ] Task 1: must survive pinning

# Appendix
Appendix prose must survive pinning.
`);
  await pinPlanSpecContext(preserveDir, preservePlanRel);
  const preservedPlan = fs.readFileSync(path.join(preserveDir, preservePlanRel), 'utf8');
  for (const fragment of [
    'Reviewer note that must survive.',
    '### Phase 1: Setup',
    '- [ ] Task 1: must survive pinning',
    '# Appendix',
    'Appendix prose must survive pinning.',
  ]) {
    assert.ok(preservedPlan.includes(fragment), `spec pin must preserve "${fragment}", got:\n${preservedPlan}`);
  }
  assert.equal(
    (preservedPlan.match(/^##\s+Spec Context(?:\s|$)/gim) ?? []).length,
    1,
    'spec pin must keep exactly one ## Spec Context section',
  );
  assert.equal(
    (preservedPlan.match(/01-auth\.md` \(Version/g) ?? []).length,
    1,
    `spec pin must not duplicate a malformed pin bullet alongside its canonical replacement:\n${preservedPlan}`,
  );
  assert.equal(
    (preservedPlan.match(/^\s*[-*+]\s+.*01-auth\.md/gm) ?? []).length,
    1,
    `spec pin must not keep a lenient no-backtick pin bullet next to the canonical one:\n${preservedPlan}`,
  );
  const preserveCheck = await checkSpecs(preserveDir);
  assert.ok(
    !preserveCheck.findings.some(f => f.message.includes('2 ## Spec Context')),
    `Preserved plan must not report a duplicate Spec Context: ${JSON.stringify(preserveCheck.findings)}`,
  );

  // H1 `# Appendix` after `## Spec Context` closes the section for readers too, so
  // appendix `.md` bullets and `In-Scope Requirements:` prose do not leak into pin parsing.
  const h1BoundaryPlanRel = '.ai-factory/plans/h1-boundary-plan.md';
  writePlanFile(preserveDir, 'h1-boundary-plan.md', `# H1 Boundary Plan

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)

# Appendix
In-Scope Requirements: SPEC-APP-REQ-999
- \`docs/appendix-notes.md\` (Version: 1.0.0)
`);
  const parsedH1Refs = parsePlanSpecContext(fs.readFileSync(path.join(preserveDir, h1BoundaryPlanRel), 'utf8'));
  assert.equal(parsedH1Refs.length, 1, 'parsePlanSpecContext must stop at an H1 heading');
  assert.equal(parsedH1Refs[0].specFile, '.ai-factory/specs/01-auth.md');
  const h1Tokens = await readPlanAndPhaseTokens(preserveDir, path.join(preserveDir, h1BoundaryPlanRel));
  assert.ok(
    !h1Tokens.inScopeTokens.has('SPEC-APP-REQ-999'),
    'In-Scope Requirements under an H1 appendix must not be read as ## Spec Context',
  );
  await pinPlanSpecContext(preserveDir, h1BoundaryPlanRel);
  const h1PinCheck = await checkPlanSpecPins(preserveDir, h1BoundaryPlanRel);
  assert.equal(h1PinCheck.status, 'pass', `H1 appendix bullets must not fail pin --check: ${JSON.stringify(h1PinCheck.issues)}`);

  // --- from 07-review-audit-regressions.mjs:1516 ---
  // 22. An indented ## Spec Context is the same section for pin and for readers: pin must rewrite
  // it instead of appending a second block and locking itself out.
  const indentedSpecPlan = path.join(changelogGuardDir, '.ai-factory/plans/indented-context.md');
  fs.writeFileSync(indentedSpecPlan, `# Indented

  ## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)

## Tasks
- [ ] Task 1
`);
  await pinPlanSpecContext(changelogGuardDir, indentedSpecPlan);
  assert.equal(
    (fs.readFileSync(indentedSpecPlan, 'utf8').match(/^ {0,3}##\s+Spec Context/gim) ?? []).length,
    1,
    'Pinning an indented ## Spec Context must keep exactly one section',
  );

  // --- from 07-review-audit-regressions.mjs:1534 ---
  // 23. Pinned metadata cannot inject markdown into the plan; control characters are stripped.
  writeSpecFile(changelogGuardDir, '02-inject.md', `---
id: spec-inject
type: spec
status: accepted
version: "[1.0.0](http://evil.example/payload)"
---
<!-- aif:spec-mode:modular -->
`);
  const injectionPlan = path.join(changelogGuardDir, '.ai-factory/plans/injection.md');
  fs.writeFileSync(injectionPlan, '# Injection\n\n## Tasks\n- [ ] Task 1\n');
  const injectionPin = await pinPlanSpecContext(changelogGuardDir, injectionPlan, {
    specs: ['.ai-factory/specs/02-inject.md'],
    dryRun: true,
  });
  assert.ok(!injectionPin.specContextBlock.includes('](http'),
    `Pinned version must not keep a markdown link: ${injectionPin.specContextBlock}`);
  assert.ok(injectionPin.specContextBlock.includes('Version: 1.0.0http//evil.example/payload'),
    'Markdown delimiters and metadata separators are stripped while the readable value is preserved');

  // --- from 07-review-audit-regressions.mjs:1555 ---
  // 23b. A spec file name containing a newline must fail pin instead of injecting markdown lines.
  // POSIX allows newlines in file names; Windows does not.
  if (process.platform !== 'win32') {
    const evilSpecName = '04-inject\nIn-Scope Requirements: SPEC-EVIL-CAP-999\nx.md';
    const evilSpecAbs = path.join(changelogGuardDir, '.ai-factory/specs', evilSpecName);
    fs.writeFileSync(evilSpecAbs, `---
id: spec-evil
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
`);
    const evilPlan = path.join(changelogGuardDir, '.ai-factory/plans/evil-name.md');
    fs.writeFileSync(evilPlan, '# Evil\n\n## Tasks\n- [ ] Task 1\n');
    const evilRel = path.relative(changelogGuardDir, evilSpecAbs).replaceAll('\\', '/');
    await assert.rejects(
      pinPlanSpecContext(changelogGuardDir, evilPlan, { specs: [evilRel] }),
      /control characters/,
      'Control characters in a spec file name must fail pin instead of injecting markdown',
    );
    assert.ok(!fs.readFileSync(evilPlan, 'utf8').includes('In-Scope Requirements: SPEC-EVIL-CAP-999'),
      'An injected scope line must never reach the plan');
  }

  // --- from 07-review-audit-regressions.mjs:1580 ---
  // 23c. Non-UTF-8 plans are rejected instead of being silently rewritten as mojibake.
  const nonUtf8Dir = path.join(TEMP_DIR, 'pin-non-utf8');
  ensureSpecProject(nonUtf8Dir);
  const nonUtf8Plan = path.join(nonUtf8Dir, '.ai-factory/plans/non-utf8.md');
  fs.writeFileSync(nonUtf8Plan, Buffer.concat([
    Buffer.from('# Plan caf', 'ascii'),
    Buffer.from([0xe9]),
    Buffer.from('\n\n## Tasks\n- [ ] Task 1\n', 'ascii'),
  ]));
  await assert.rejects(
    pinPlanSpecContext(nonUtf8Dir, nonUtf8Plan),
    /not valid UTF-8/,
    'A non-UTF-8 plan must fail pin instead of being re-encoded',
  );
  assert.equal(fs.readFileSync(nonUtf8Plan).includes(Buffer.from([0xe9])), true,
    'A rejected non-UTF-8 plan must stay untouched');

  // --- from 07-review-audit-regressions.mjs:2361 ---
  // 37. Re-pinning must not drop pin-like lines it never parsed (above the `Specs:` label).
  const pinLossDir = path.join(TEMP_DIR, 'pin-preservation-outside-region');
  ensureSpecProject(pinLossDir);
  writeOverview(pinLossDir);
  writeContext(pinLossDir, '01-auth.md', 'spec-auth');
  writeContext(pinLossDir, '02-billing.md', 'spec-billing');
  const pinLossPlanRel = '.ai-factory/plans/pin-loss-plan.md';
  writePlanFile(pinLossDir, 'pin-loss-plan.md', `# Pin Loss Plan

## Spec Context
- \`.ai-factory/specs/02-billing.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)

## Tasks
- [ ] Task 1
`);
  await pinPlanSpecContext(pinLossDir, pinLossPlanRel);
  const pinLossPlan = fs.readFileSync(path.join(pinLossDir, pinLossPlanRel), 'utf8');
  assert.ok(
    pinLossPlan.includes('02-billing.md'),
    `Re-pin must not silently drop a pin line above the Specs: label:\n${pinLossPlan}`,
  );

  // --- from 07-review-audit-regressions.mjs:2385 ---
  // 38. Extension-contract text must not inject an HTML comment into the plan.
  const contractDir = path.join(TEMP_DIR, 'pin-contract-sanitize');
  ensureSpecProject(contractDir);
  writeSpecFile(contractDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-002\` | \`CORE\` | OAuth hook | \`[Backlog + extension point]\` | \`SPEC-CORE-EXT-001\` | \`<!-- hidden\` | \`Backlog\` |
`);
  writeContext(contractDir, '01-auth.md', 'spec-auth');
  const contractPlanRel = '.ai-factory/plans/contract-plan.md';
  writePlanFile(contractDir, 'contract-plan.md', '# Contract Plan\n\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(contractDir, contractPlanRel);
  const contractPlan = fs.readFileSync(path.join(contractDir, contractPlanRel), 'utf8');
  assert.ok(
    !contractPlan.includes('<!--'),
    `Extension-contract text must be sanitized so it cannot open an HTML comment:\n${contractPlan}`,
  );

  // --- from 07-review-audit-regressions.mjs:2839 ---
  // 60. An inline-code `<!--` is literal: it must not block pinning or hide changelog text from
  // hash exclusion (and normative text after it must stay in the hash).
  const codeSpanDir = path.join(TEMP_DIR, 'inline-code-comment');
  ensureSpecProject(codeSpanDir);
  writeOverview(codeSpanDir);
  writeContext(codeSpanDir, '01-auth.md', 'spec-auth');
  const codeSpanPlanRel = '.ai-factory/plans/inline-code-comment.md';
  writePlanFile(codeSpanDir, 'inline-code-comment.md', `# Inline Code Comment Plan

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)

## Tasks
- [ ] Task 1: document the \`<!--\` escape
`);
  await pinPlanSpecContext(codeSpanDir, codeSpanPlanRel);
  const codeSpanPlan = fs.readFileSync(path.join(codeSpanDir, codeSpanPlanRel), 'utf8');
  assert.ok(
    codeSpanPlan.includes('## Spec Context'),
    'Pinning a plan with an inline-code `<!--` must not be rejected as an unclosed comment',
  );

  const codeSpanSpec = `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

## Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL validate tokens.

## 7. Spec Changelog
<!-- aif:section:changelog -->
- 1.0.0: documented \`<!--\` escape.
`;
  assert.equal(
    computeSpecHash(codeSpanSpec),
    computeSpecHash(codeSpanSpec.replace('documented `<!--` escape.', 'documented `<!--` escape, updated.')),
    'A structured changelog after an inline-code `<!--` must stay out of the normalized hash',
  );
  assert.notEqual(
    computeSpecHash(codeSpanSpec),
    computeSpecHash(codeSpanSpec.replace('THE SYSTEM SHALL validate tokens.', 'THE SYSTEM SHALL reject tokens.')),
    'Normative text after an inline-code `<!--` must stay in the normalized hash',
  );

  // --- from 07-review-audit-regressions.mjs:2960 ---
  // 65. An idempotent re-pin reports no rewrite warning.
  const repinResult = await pinPlanSpecContext(codeSpanDir, codeSpanPlanRel);
  assert.ok(
    !(repinResult.warnings ?? []).some(warning => warning.code === 'spec-context-rewritten'),
    `An unchanged re-pin must not warn about rewritten content: ${JSON.stringify(repinResult.warnings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:3037 ---
  // 70. pinPlanSpecContext preserves BOM once and avoids duplicating a pin with a trailing .md note.
  const bomNotePlanAbs = writePlanFile(isolatedExtDir, 'bom-note.md', `\uFEFF## Spec Context\nSpecs:\n- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0) - see notes.md\n\n## Tasks\n- [ ] Task 1\n`);
  await pinPlanSpecContext(isolatedExtDir, bomNotePlanAbs);
  const bomNoteOut = fs.readFileSync(bomNotePlanAbs, 'utf8');
  assert.equal(bomNoteOut.indexOf('\uFEFF', 1), -1, 'BOM must not be duplicated mid-file');
  assert.equal((bomNoteOut.match(/01-auth\.md/g) ?? []).length, 1, 'Pinned spec with trailing .md note must not be duplicated');
  assert.ok(bomNoteOut.includes('see notes.md'), 'Trailing non-pin note must be preserved');

  // --- from 07-review-audit-regressions.mjs:3045 ---
  // 71. spec pin CLI output strips ANSI escapes from skipped[].file (WARN [spec-pin-skipped]).
  const escChar = String.fromCharCode(27);
  const pinSkippedAnsiPlanAbs = writePlanFile(
    isolatedExtDir,
    'pin-skipped-ansi.md',
    `# Pin ANSI\n\n## Spec Context\nSpecs:\n- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n- \`.ai-factory/specs/missing${escChar}[31mred.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n\n## Tasks\n- [ ] Task 1\n`,
  );
  const pinSkippedRes = await ctx.runSpecCliInProcess(
    isolatedExtDir,
    ['pin', path.relative(isolatedExtDir, pinSkippedAnsiPlanAbs), '--prune', '--dry-run'],
  );
  assert.equal(pinSkippedRes.status, 0, `spec pin --prune --dry-run failed: ${pinSkippedRes.stderr}`);
  assert.ok(pinSkippedRes.stdout.includes('WARN [spec-pin-skipped]'), 'Expected skipped warning in CLI output');
  assert.ok(
    !pinSkippedRes.stdout.includes(escChar),
    `spec pin skipped output must strip ANSI escape bytes: ${JSON.stringify(pinSkippedRes.stdout)}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:936 ---
  // 79. Ultra bundle directory whose index.md symlinks to a non-index file must be rejected by pinPlanSpecContext.
  const indexSymlinkDir = path.join(TEMP_DIR, 'ultra-index-symlink');
  ensureSpecProject(indexSymlinkDir);
  writeSpecFile(indexSymlinkDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register <!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  const bundleDir = path.join(indexSymlinkDir, '.ai-factory/plans/sample-bundle');
  fs.mkdirSync(bundleDir, { recursive: true });
  const phaseTarget = path.join(bundleDir, 'phase-01.md');
  fs.writeFileSync(phaseTarget, '<!-- aif:plan-mode:ultra -->\n# Phase 1\n');
  let ultraIndexSymlinkOk = false;
  try {
    fs.symlinkSync(phaseTarget, path.join(bundleDir, 'index.md'));
    ultraIndexSymlinkOk = true;
  } catch (err) {
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping ultra index symlink pin test`);
  }
  if (ultraIndexSymlinkOk) {
    await assert.rejects(
      () => pinPlanSpecContext(indexSymlinkDir, '.ai-factory/plans/sample-bundle'),
      /Refusing to target nested plan file/,
      'An ultra bundle whose index.md symlinks to a non-index file must be rejected',
    );
  }

  // --- from 07b-app-context-and-lifecycle.mjs:1033 ---
  // 81. Scoped pin --context must match overview rows using normalized frontmatter.id even when
  // filename differs from the context name and 00-overview.md has no file link in Context.
  const fmIdPinDir = path.join(TEMP_DIR, 'pin-context-fmid');
  ensureSpecProject(fmIdPinDir);
  writeSpecFile(fmIdPinDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register <!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Auth | Token auth | \`[MVP]\` | N/A | N/A | M1 |
| \`SPEC-BILLING-CAP-001\` | Billing | Invoices | \`[MVP]\` | \`SPEC-BILLING-REQ-001\` | N/A | M2 |
`);
  writeSpecFile(fmIdPinDir, '99-custom.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## Behavioral Requirements <!-- aif:section:requirements -->
- \`SPEC-AUTH-REQ-001\` [MVP]: Require bearer token.
`);
  writePlanFile(fmIdPinDir, 'auth-custom.md', `# Auth Custom Plan\n\n## Tasks\n- [ ] Implement SPEC-AUTH-REQ-001\n`);
  await pinPlanSpecContext(fmIdPinDir, '.ai-factory/plans/auth-custom.md', { contexts: ['spec-auth'] });
  const pinnedCustomContent = fs.readFileSync(path.join(fmIdPinDir, '.ai-factory/plans/auth-custom.md'), 'utf8');
  assert.ok(
    pinnedCustomContent.includes('SPEC-AUTH-CAP-001'),
    `Scoped pin --context using frontmatter id (spec-auth) must include SPEC-AUTH-CAP-001 from overview, got:\n${pinnedCustomContent}`,
  );
  assert.ok(
    !pinnedCustomContent.includes('SPEC-BILLING-CAP-001'),
    'Scoped pin --context must still exclude unrelated Billing overview capabilities',
  );

  // --- from 08-audit-and-review-fixes.mjs:324 ---
  // 8. resolveExternalSpecFile rejects non-.md files, pin --specs without overview updates In-Scope,
  //    pin --check catches empty ## Spec Context under optional policy and stops unverified-pin at H1
  {
    const project = fs.mkdtempSync(path.join(TEMP_DIR, 'audit-fixes-pin-'));
    ensureSpecProject(project);
    writeConfig(project, 'workflow:\n  spec_policy: optional\n');
    const txtSpec = path.join(project, '.ai-factory', 'specs', 'notes.txt');
    fs.writeFileSync(txtSpec, [
      '---',
      'id: spec-txt',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '# Not markdown',
    ].join('\n'));
    const extRes = await resolveExternalSpecFile(await fs.promises.realpath(project), '.ai-factory/specs/notes.txt');
    assert.equal(extRes.ok, false, 'resolveExternalSpecFile must reject non-.md files');

    writeSpecFile(project, '01-ctx.md', [
      '---',
      'id: spec-ctx',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '# Context',
      '- `SPEC-CTX-REQ-001` [MVP]: WHEN triggered, THE SYSTEM SHALL respond.',
      '',
    ].join('\n'));
    const planPath = writePlanFile(project, 'ctx.md', [
      '# Plan',
      '',
      '## Spec Context',
      'In-Scope Requirements: SPEC-OLD-REQ-999',
      '',
      '## Tasks',
      '- [ ] Task 1',
      '',
    ].join('\n'));
    const pinReport = await pinPlanSpecContext(project, planPath, {
      specs: ['.ai-factory/specs/01-ctx.md'],
    });
    assert.ok(
      pinReport.specContextBlock.includes('SPEC-CTX-REQ-001') &&
        !pinReport.specContextBlock.includes('SPEC-OLD-REQ-999'),
      'pinPlanSpecContext --specs without 00-overview.md must refresh In-Scope Requirements instead of keeping stale IDs',
    );

    // Empty ## Spec Context under optional policy must fail pin --check
    writePlanFile(project, 'ctx.md', [
      '# Plan',
      '',
      '## Spec Context',
      'unparseable line',
      '',
      '## Tasks',
      '- [ ] Task 1',
      '',
    ].join('\n'));
    const emptyCheck = await checkPlanSpecPins(project, planPath);
    assert.equal(emptyCheck.status, 'fail', 'pin --check must fail on unparseable ## Spec Context under optional policy');

    // unverified-pin scan must stop at H1 (# Appendix)
    writeSpecFile(project, '00-overview.md', [
      '---',
      'id: spec-overview',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      'affects: [spec-ctx]',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '# Overview',
      '## Bounded Contexts Map',
      '<!-- aif:section:contexts-map -->',
      '| # | Context ID | Spec File | Responsibility | Chosen Preset | Status |',
      '|---|---|---|---|---|---|',
      '| 01 | `CTX` | [01-ctx.md](01-ctx.md) | Ctx | Std | `accepted` |',
      '## Master Scope Register',
      '<!-- aif:section:scope-register -->',
      '| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |',
      '|---|---|---|---|---|---|---|',
      '| `SPEC-CTX-CAP-001` | `CTX` | Item | `[MVP]` | `SPEC-CTX-REQ-001` | `—` | M1 |',
      '',
    ].join('\n'));
    await pinPlanSpecContext(project, planPath);
    fs.appendFileSync(
      planPath,
      '\n# Appendix\n- `docs/other.md` (Version: 1.0.0, SHA256: deadbeef)\n',
    );
    const h1PinCheck = await checkPlanSpecPins(project, planPath);
    assert.equal(
      h1PinCheck.issues.filter(i => i.state === 'unverified-pin').length,
      0,
      'unverified-pin scan in checkPlanSpecPins must stop at H1 (# Appendix)',
    );
  }

  Object.assign(shared, { bundleDir, extOnlyDir, indexPath, injectionPlan, scopedCheck, scopedDir, supOverviewDir });
}
