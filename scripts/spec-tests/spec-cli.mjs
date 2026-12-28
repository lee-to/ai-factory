// Covers: CLI surface: flags, --format, --fail-on, exit codes, JSON report schemas, project root and path resolution
// Moved from: 03-review-regressions, 05-comprehensive-audit-fixes, 07-review-audit-regressions
import { createSpecFixtures, IDENTITY_PLAN_REL as identityPlanRel } from './spec-test-fixtures.mjs';

export async function runSpecCli(ctx, shared = {}) {
  const { SPEC_FINDING_CODES, SPEC_PIN_WARNING_CODES, SPEC_TRACE_WARNING_CODES, TEMP_DIR, assert, assertMatchesSchema, checkPlanSpecPins, checkSpecs, cliPath, ensureSpecProject, ensureSpecsDir, execFileSync, exitCodeFromError, fs, path, pinPlanSpecContext, read, resolveSpecInputPath, resolveSpecProjectRoot, runSpecCliInProcess, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { auditFixDir, ctxNfrDir, extOnlyDir, pinLineDir, review3Dir, scopedDir, unverifiedDir, unverifiedPlanRel } = shared;
  const { writeOverview, writeContext } = createSpecFixtures(ctx);

  // --- from 03-review-regressions.mjs:136 ---
  //     (d) CLI --format invalid --json rejects invalid format; already-up-to-date pin reports cleanly
  let badFormatExit = 0;
  let badFormatStderr = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--format', 'invalid', '--json'], {
      cwd: scopedDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    badFormatExit = exitCodeFromError(err);
    badFormatStderr = String(err.stderr ?? '');
  }
  assert.equal(badFormatExit, 1, 'spec check --format invalid --json must reject invalid --format');
  assert.match(
    JSON.parse(badFormatStderr).error,
    /Unsupported --format "invalid"/,
    'JSON-mode errors must be reported on stderr',
  );

  const noopPinOut = execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', identityPlanRel,
  ], { cwd: scopedDir, encoding: 'utf8' });
  assert.ok(noopPinOut.includes('Already up to date:'), `Expected no-op pin message, got: ${noopPinOut}`);

  // --- from 03-review-regressions.mjs:894 ---
  // 23. Code review suggestion fixes: empty --dir rejection, pre-heading section markers, and external sibling depends_on
  const emptyDirRes = await runSpecCliInProcess(ctxNfrDir, ['check', '--dir', '']);
  assert.equal(emptyDirRes.status, 1, 'spec check --dir "" must fail explicitly instead of scanning project root');

  const preHeadingDir = path.join(TEMP_DIR, 'pre-heading-section-tag');
  ensureSpecsDir(preHeadingDir);
  writeSpecFile(preHeadingDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->

## 1. Introduction
System overview.

<!-- aif:section:contexts-map -->
## 2. Contexts Map <!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`PRE\` | [01-pre.md](01-pre.md) | Pre | Standard | \`accepted\` |

<!-- aif:section:scope-register -->
## 3. Scope Matrix
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-PRE-CAP-001\` | \`PRE\` | Item | \`[MVP]\` | \`SPEC-PRE-REQ-001, SPEC-PRE-AC-001\` | — | M1 |
`);
  writeSpecFile(preHeadingDir, '01-pre.md', `---
id: spec-pre
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 1. General Description
Text before the pre-heading marker.

<!-- aif:section:extensions -->
## 2. Boundaries and Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-PRE-CAP-001\` | Item | \`[MVP]\` | \`SPEC-PRE-REQ-001, SPEC-PRE-AC-001\` | — | Active |

## 3. Requirements
- \`SPEC-PRE-REQ-001\` [MVP]: THE SYSTEM SHALL apply the pre-heading rule.

<!-- aif:section:acceptance-criteria -->
## 4. Acceptance Criteria
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-PRE-AC-001\` | \`SPEC-PRE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |

## 5. Open Questions
<!-- aif:section:open-questions -->
- None

## 6. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial pre context |
`);
  writeRoadmap(preHeadingDir, '- [ ] **M1** — Pre\n');
  const preHeadingCheck = await checkSpecs(preHeadingDir);
  assert.equal(preHeadingCheck.status, 'pass', `Pre-heading section markers on headings must pass checkSpecs: ${JSON.stringify(preHeadingCheck.findings)}`);
  assert.equal(preHeadingCheck.contexts[0]?.mvpCount, 1, 'Pre-heading <!-- aif:section:extensions --> must attach to the following ## heading, not the preceding untagged section');

  const extBaseSpecRel = 'docs/specs/base.md';
  const extChildSpecRel = 'docs/specs/child.md';
  fs.writeFileSync(path.join(extOnlyDir, extBaseSpecRel), `---
id: spec-ext-base
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

# Base External Spec
- \`SPEC-EXTBASE-REQ-001\` [MVP]: Base rule.
`);
  fs.writeFileSync(path.join(extOnlyDir, extChildSpecRel), `---
id: spec-ext-child
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-ext-base]
---
<!-- aif:spec-mode:modular -->

# Child External Spec
- \`SPEC-EXTCHILD-REQ-001\` [MVP]: Child rule.
`);
  const extDepsPlanRel = '.ai-factory/plans/ext-deps-plan.md';
  fs.writeFileSync(path.join(extOnlyDir, extDepsPlanRel), '# External Deps Plan\n\n## 1. Tasks\n- [ ] Task 1\n');
  const extDepsPin = await pinPlanSpecContext(extOnlyDir, extDepsPlanRel, { specs: [extChildSpecRel] });
  assert.deepEqual(
    extDepsPin.pinned.map(p => p.file),
    [extBaseSpecRel, extChildSpecRel],
    'pinPlanSpecContext --specs must transitively pin sibling depends_on specs in external directories',
  );

  // --- from 05-comprehensive-audit-fixes.mjs:353 ---
  // (g) Mermaid collision disambiguation (a-b.md vs a_b.md) & schema parity/output validation
  writePlanFile(auditFixDir, 'a-b.md', '# AB\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-AC-001\n');
  writePlanFile(auditFixDir, 'a_b.md', '# AB2\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-AC-001\n');
  const collisionMermaidRes = await runSpecCliInProcess(auditFixDir, ['trace', '--format', 'mermaid']);
  assert.equal(collisionMermaidRes.status, 0);
  const collisionMermaid = collisionMermaidRes.stdout;
  assert.ok(
    collisionMermaid.includes('PLAN__ai_factory_plans_a_b_md["') &&
      collisionMermaid.includes('PLAN__ai_factory_plans_a_b_md_2["'),
    `Mermaid formatter must disambiguate colliding plan IDs, got:\n${collisionMermaid}`,
  );

  const reportSchema = JSON.parse(read('schemas/spec-reports.schema.json'));
  assert.deepEqual(
    [...reportSchema.$defs.SpecFindingCode.enum].sort(),
    [...SPEC_FINDING_CODES].sort(),
    'schemas/spec-reports.schema.json SpecFindingCode enum must stay in sync with SPEC_FINDING_CODES',
  );
  assert.deepEqual(
    [...reportSchema.$defs.SpecPinWarningCode.enum].sort(),
    [...SPEC_PIN_WARNING_CODES].sort(),
    'schemas/spec-reports.schema.json SpecPinWarningCode enum must stay in sync with SPEC_PIN_WARNING_CODES',
  );
  assert.deepEqual(
    [...reportSchema.$defs.SpecTraceWarningCode.enum].sort(),
    [...SPEC_TRACE_WARNING_CODES].sort(),
    'schemas/spec-reports.schema.json SpecTraceWarningCode enum must stay in sync with SPEC_TRACE_WARNING_CODES',
  );
  for (const defName of ['SpecHashReport', 'SpecCheckReport', 'SpecStatusReport', 'SpecTraceReport', 'SpecPinReport', 'SpecPinCheckReport', 'SpecImpactReport']) {
    assert.ok(reportSchema.$defs[defName], `Schema must define $defs.${defName}`);
  }
  const validatedReportDefs = new Set();
  const assertReportMatchesSchema = (value, defName, label) => {
    validatedReportDefs.add(defName);
    assertMatchesSchema(value, reportSchema.$defs[defName], reportSchema.$defs, label);
  };

  // Verify real CLI JSON payloads satisfy strict schemas (required keys, additionalProperties: false, enums, patterns)
  const liveHashRes = await runSpecCliInProcess(auditFixDir, ['hash', '--json']);
  assert.equal(liveHashRes.status, 0);
  assertReportMatchesSchema(JSON.parse(liveHashRes.stdout), 'SpecHashReport', 'SpecHashReport');
  const liveHashPayload = JSON.parse(liveHashRes.stdout);
  assert.throws(
    () => assertMatchesSchema({ ...liveHashPayload, unexpected_field: true }, reportSchema.$defs.SpecHashReport, reportSchema.$defs, 'SpecHashReport'),
    /SpecHashReport/,
    'Schema validation must reject a report with an unexpected field',
  );
  assert.throws(
    () => assertMatchesSchema({ ...liveHashPayload, files: 'not-an-array' }, reportSchema.$defs.SpecHashReport, reportSchema.$defs, 'SpecHashReport'),
    /SpecHashReport/,
    'Schema validation must reject a report with a wrong field type',
  );

  const liveCheckRes = await runSpecCliInProcess(auditFixDir, ['check', '--json']);
  assertReportMatchesSchema(JSON.parse(liveCheckRes.stdout), 'SpecCheckReport', 'SpecCheckReport');

  const liveStatusRes = await runSpecCliInProcess(auditFixDir, ['status', '--json']);
  assert.equal(liveStatusRes.status, 0);
  assertReportMatchesSchema(JSON.parse(liveStatusRes.stdout), 'SpecStatusReport', 'SpecStatusReport');

  const liveTraceRes = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99', '--json']);
  assertReportMatchesSchema(JSON.parse(liveTraceRes.stdout), 'SpecTraceReport', 'SpecTraceReport');

  const livePinRes = await runSpecCliInProcess(auditFixDir, ['pin', '.ai-factory/plans/m1-plan.md', '--dry-run', '--json']);
  assert.equal(livePinRes.status, 0);
  assertReportMatchesSchema(JSON.parse(livePinRes.stdout), 'SpecPinReport', 'SpecPinReport');

  const livePinCheckRes = await runSpecCliInProcess(auditFixDir, ['pin', '--check', '--all-plans', '--json']);
  assertReportMatchesSchema(JSON.parse(livePinCheckRes.stdout), 'SpecPinCheckReport', 'SpecPinCheckReport');

  // CLI error paths and the `check --json` gate object (never asserted before).
  const gateCheckRes = await runSpecCliInProcess(auditFixDir, ['check', '--json']);
  const gateCheckPayload = JSON.parse(gateCheckRes.stdout);
  assert.deepEqual(
    gateCheckPayload.gate,
    { strict: false, failOn: [], exitCode: gateCheckRes.status },
    'check --json gate must report strict/failOn/exitCode matching the process status',
  );
  assert.equal(gateCheckRes.status, 1, 'check --json must exit 1 because a fail-level spec-scope-leak finding exists');
  const strictWithoutCheck = await runSpecCliInProcess(auditFixDir, ['pin', '--strict']);
  assert.equal(strictWithoutCheck.status, 1, 'pin --strict without --check must fail');
  assert.ok(
    strictWithoutCheck.stderr.includes('--strict is supported only with --check'),
    `pin --strict error must name the flag: ${strictWithoutCheck.stderr}`,
  );
  const allPlansWithoutCheck = await runSpecCliInProcess(auditFixDir, ['pin', '--all-plans']);
  assert.equal(allPlansWithoutCheck.status, 1, 'pin --all-plans without --check must fail');
  const missingPlanPath = await runSpecCliInProcess(auditFixDir, ['pin']);
  assert.equal(missingPlanPath.status, 1, 'pin without a plan path must fail');
  const conflictingFormat = await runSpecCliInProcess(auditFixDir, ['check', '--json', '--format', 'github']);
  assert.equal(conflictingFormat.status, 1, 'check --json with a conflicting --format must fail');

  const liveImpactRes = await runSpecCliInProcess(auditFixDir, ['impact', 'SPEC-CORE-REQ-001', '--json']);
  assert.equal(liveImpactRes.status, 0);
  assertReportMatchesSchema(JSON.parse(liveImpactRes.stdout), 'SpecImpactReport', 'SpecImpactReport');

  const schemaReportDefs = Object.keys(reportSchema.$defs).filter(name => name.endsWith('Report')).sort();
  assert.deepEqual(
    [...validatedReportDefs].sort(),
    schemaReportDefs,
    'Every $defs report contract must be validated by at least one live CLI payload',
  );

  // --- from 05-comprehensive-audit-fixes.mjs:559 ---
  // (a) resolveSpecInputPath + CLI from symlinked/junction project directory (when OS/sandbox allows symlinkSync)
  const canonicalReview3 = await resolveSpecProjectRoot(review3Dir);
  assert.equal(
    await resolveSpecInputPath(path.join(review3Dir, '.ai-factory/plans'), canonicalReview3, 'scoped-pin.md'),
    '.ai-factory/plans/scoped-pin.md',
  );
  assert.equal(
    await resolveSpecInputPath(
      canonicalReview3,
      canonicalReview3,
      path.join(review3Dir, '.ai-factory/plans/scoped-pin.md'),
    ),
    '.ai-factory/plans/scoped-pin.md',
    'resolveSpecInputPath must normalize absolute in-project paths',
  );
  assert.equal(
    await resolveSpecInputPath(
      path.join(review3Dir, '.ai-factory/plans'),
      canonicalReview3,
      'missing/nested/new-plan.md',
    ),
    '.ai-factory/plans/missing/nested/new-plan.md',
    'resolveSpecInputPath must preserve nonexistent nested suffix relative to canonical parent',
  );
  const escapedRel = await resolveSpecInputPath(
    path.join(review3Dir, '.ai-factory/plans'),
    canonicalReview3,
    '../../../outside/escape.md',
  );
  assert.ok(escapedRel.startsWith('..'), `Escaping relative input must stay outside projectRoot, got: ${escapedRel}`);
  const linkedReview3 = path.join(TEMP_DIR, 'review3-link');
  let review3SymlinkCreated = false;
  try {
    fs.symlinkSync(review3Dir, linkedReview3, process.platform === 'win32' ? 'junction' : 'dir');
    review3SymlinkCreated = true;
  } catch (err) {
    // Windows without Developer Mode / sandboxed environment blocks symlink/junction creation.
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping symlinked review dir test`);
  }
  if (review3SymlinkCreated) {
    assert.equal(
      await resolveSpecInputPath(path.join(linkedReview3, '.ai-factory/plans'), canonicalReview3, 'scoped-pin.md'),
      '.ai-factory/plans/scoped-pin.md',
      'resolveSpecInputPath must normalize symlinked cwd relative to canonical projectRoot',
    );
    assert.equal(
      await resolveSpecInputPath(
        canonicalReview3,
        canonicalReview3,
        path.join(linkedReview3, '.ai-factory/plans/scoped-pin.md'),
      ),
      '.ai-factory/plans/scoped-pin.md',
      'resolveSpecInputPath must normalize absolute path routed through symlinked workspace root',
    );
    const symlinkPinOut = JSON.parse(execFileSync(process.execPath, [
      cliPath, 'spec', 'pin', 'scoped-pin.md', '--dry-run', '--json',
    ], { cwd: path.join(linkedReview3, '.ai-factory/plans'), encoding: 'utf8' }));
    assert.equal(symlinkPinOut.status, 'ok');
    assert.equal(symlinkPinOut.planFile, '.ai-factory/plans/scoped-pin.md');
    const symlinkHashOut = JSON.parse(execFileSync(process.execPath, [
      cliPath, 'spec', 'hash', '../specs/01-core.md', '--json',
    ], { cwd: path.join(linkedReview3, '.ai-factory/plans'), encoding: 'utf8' }));
    assert.equal(symlinkHashOut.status, 'ok');
    assert.equal(symlinkHashOut.files[0]?.file, '.ai-factory/specs/01-core.md');
  }

  // --- from 05-comprehensive-audit-fixes.mjs:859 ---
  // (o) resolveSpecProjectRoot ignores regular files named .ai-factory in subdirectories
  const fakeFileSubdir = path.join(pinLineDir, 'nested');
  fs.mkdirSync(fakeFileSubdir, { recursive: true });
  fs.writeFileSync(path.join(fakeFileSubdir, '.ai-factory'), 'not a directory');
  const resolvedFromFakeFile = await resolveSpecProjectRoot(fakeFileSubdir);
  assert.equal(
    resolvedFromFakeFile,
    await fs.promises.realpath(pinLineDir),
    'resolveSpecProjectRoot must ignore a regular file named .ai-factory and walk up to the real .ai-factory directory',
  );

  // --- from 05-comprehensive-audit-fixes.mjs:870 ---
  // (o2) resolveSpecProjectRoot anchors at the enclosing git root, not at the starting directory
  const gitRepoDir = path.join(TEMP_DIR, 'git-root-project');
  const gitSubdir = path.join(gitRepoDir, 'packages', 'app', 'src');
  fs.mkdirSync(gitSubdir, { recursive: true });
  fs.mkdirSync(path.join(gitRepoDir, '.git'));
  assert.equal(
    await resolveSpecProjectRoot(gitSubdir),
    await fs.promises.realpath(gitRepoDir),
    'resolveSpecProjectRoot must return the git root when no .ai-factory directory exists',
  );
  // The innermost repository boundary wins over an outer repository.
  const nestedRepoDir = path.join(gitRepoDir, 'packages', 'app');
  fs.mkdirSync(path.join(nestedRepoDir, '.git'));
  assert.equal(
    await resolveSpecProjectRoot(gitSubdir),
    await fs.promises.realpath(nestedRepoDir),
    'resolveSpecProjectRoot must stop at the innermost git root',
  );

  // --- from 07-review-audit-regressions.mjs:2472 ---
  // 43. Uppercase .MD plans are collected by --all-plans.
  const upperExtDir = path.join(TEMP_DIR, 'uppercase-plan-extension');
  ensureSpecProject(upperExtDir);
  writeOverview(upperExtDir);
  writePlanFile(upperExtDir, 'UPPER.MD', '# Upper\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-auth.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n');
  const upperReport = await checkPlanSpecPins(upperExtDir, undefined, { allPlans: true });
  assert.ok(
    upperReport.checkedPlans.some(plan => /UPPER\.MD$/i.test(plan)),
    `--all-plans must collect uppercase .MD plans, got: ${JSON.stringify(upperReport.checkedPlans)}`,
  );

  // --- from 07-review-audit-regressions.mjs:2611 ---
  // 49. Mermaid labels escape HTML entities from plan paths.
  const mermaidDir = path.join(TEMP_DIR, 'mermaid-label-escape');
  ensureSpecProject(mermaidDir);
  writeSpecFile(mermaidDir, '00-overview.md', `---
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
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001\` | - | M1 |
`);
  writePlanFile(mermaidDir, 'a&b.md', '# Amp Plan\n\n## Tasks\n- [ ] Task: SPEC-AUTH-CAP-001\n');
  const mermaidRes = await runSpecCliInProcess(mermaidDir, ['trace', '--format', 'mermaid']);
  assert.equal(mermaidRes.status, 0, `trace --format mermaid must succeed: ${mermaidRes.stderr ?? ''}`);
  assert.ok(
    mermaidRes.stdout.includes('a&amp;b.md'),
    `Mermaid labels must escape '&' in plan paths, got:\n${mermaidRes.stdout}`,
  );
  assert.ok(
    !mermaidRes.stdout.includes('"a&b.md"'),
    `Mermaid labels must not contain a raw '&' entity start, got:\n${mermaidRes.stdout}`,
  );

  // --- from 07-review-audit-regressions.mjs:2714 ---
  // 54. --all-plans with zero active plans must not report a vacuous pass.
  const noPlansDir = path.join(TEMP_DIR, 'all-plans-empty');
  ensureSpecProject(noPlansDir);
  writeOverview(noPlansDir);
  let vacuousError;
  try {
    await checkPlanSpecPins(noPlansDir, undefined, { allPlans: true });
  } catch (error) {
    vacuousError = error;
  }
  assert.ok(
    vacuousError && /no active plans/i.test(vacuousError.message),
    `--all-plans with zero plans must fail loudly, got: ${vacuousError?.message ?? 'a report'}`,
  );

  // --- from 07-review-audit-regressions.mjs:2967 ---
  // 66. `--specs ,` is a CLI error, not a silent "no selector".
  const emptySpecsResult = await runSpecCliInProcess(unverifiedDir, ['pin', unverifiedPlanRel, '--specs', ',']);
  assert.notEqual(emptySpecsResult.status, 0, 'An empty --specs list must fail instead of pinning the default set');
  assert.ok(
    `${emptySpecsResult.stdout}${emptySpecsResult.stderr}`.includes('empty list'),
    'The CLI must explain the empty --specs selection',
  );

  Object.assign(shared, { extDepsPlanRel });
}
