// Covers: spec check discovery and file integrity: legacy, unmarked, inactive, frontmatter, overview, path escape, symlink, unreadable, config types
// Moved from: 01-structure-and-contracts, 02-pin-and-trace, 03-review-regressions, 05-comprehensive-audit-fixes, 07-review-audit-regressions, 07b-app-context-and-lifecycle, 08-audit-and-review-fixes
import { createSpecFixtures, IDENTITY_PLAN_REL as identityPlanRel } from './spec-test-fixtures.mjs';

export async function runCheckDiscovery(ctx, shared = {}) {
  const { TEMP_DIR, analyzeSpecImpact, assert, checkPlanSpecPins, checkSpecs, cliPath, computeSpecHash, ensureSpecProject, ensureSpecsDir, execFileSync, fs, getSpecStatus, isInsideProject, os, parsePlanSpecContext, path, pinPlanSpecContext, runSpecCliInProcess, spawnSync, traceSpecs, writeConfig, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { extDepsPlanRel, extOnlyDir, misplacedMarkerDir, scopedCheck, scopedDir, supOverviewDir } = shared;
  const { writeOverview, writeContext } = createSpecFixtures(ctx);

  // --- from 01-structure-and-contracts.mjs:685 ---
  // 10. Legacy paths.specs directory (no 00-overview.md, no active specs) must WARN (exit 0), not FAIL
  const legacyDir = path.join(TEMP_DIR, 'legacy-specs-dir');
  ensureSpecsDir(legacyDir);
  writeSpecFile(legacyDir, '2025-old-plan.md', '# Archived Plan\nOld notes.\n');
  const legacyCheck = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
    cwd: legacyDir,
    encoding: 'utf8',
  }));
  assert.equal(legacyCheck.status, 'warn', 'Legacy unmarked files in paths.specs must warn, not fail');
  assert.ok(legacyCheck.findings.some(f => f.code === 'spec-inactive-dir'),
    'Legacy paths.specs must emit spec-inactive-dir');

  // --- from 01-structure-and-contracts.mjs:697 ---
  // 10b. A context file carrying the modular marker with broken frontmatter is a broken spec, not a legacy file.
  const brokenHeaderDir = path.join(TEMP_DIR, 'broken-header-spec');
  ensureSpecsDir(brokenHeaderDir);
  writeSpecFile(brokenHeaderDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  writeSpecFile(brokenHeaderDir, '01-broken.md', `---
id: spec-broken
type: spec
status: "accepted
owners: [alice
---
<!-- aif:spec-mode:modular -->
# Broken Context
`);
  const brokenHeaderRun = spawnSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
    cwd: brokenHeaderDir,
    encoding: 'utf8',
  });
  assert.equal(brokenHeaderRun.status, 1, 'Broken spec frontmatter must fail instead of being treated as a legacy file');
  const brokenHeaderCheck = JSON.parse(brokenHeaderRun.stdout);
  assert.ok(
    brokenHeaderCheck.findings.some(f => f.code === 'spec-invalid-frontmatter' && f.level === 'fail'),
    'Broken spec frontmatter must emit spec-invalid-frontmatter as a failure',
  );

  // --- from 01-structure-and-contracts.mjs:827 ---
  // 12. Negative lifecycle, graph, traceability, unpinned plan, and boundary checks
  const negDir = path.join(TEMP_DIR, 'neg-spec-fixture');
  ensureSpecProject(negDir);
  writeSpecFile(negDir, '00-overview.md', `---
id: spec-overview
type: spec
status: approved
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-999, SPEC-AUTH-AC-999\` | — | M1 |
`);
  writeSpecFile(negDir, '01-a.md', `---
id: spec-a
type: spec
depends_on: [spec-b]
---
<!-- aif:spec-mode:modular -->
`);
  writeSpecFile(negDir, '02-b.md', `---
id: spec-b
type: spec
status: superseded
depends_on: [spec-a]
---
<!-- aif:spec-mode:modular -->
`);
  writeSpecFile(negDir, '03-draft.md', `---
id: spec-draft-ctx
type: spec
status: draft
version: 0.1.0
---
<!-- aif:spec-mode:modular -->
Body v1
`);
  const draftHashBefore = computeSpecHash(fs.readFileSync(path.join(negDir, '.ai-factory/specs/03-draft.md'), 'utf8'));
  writeSpecFile(negDir, '03-draft.md', `---
id: spec-draft-ctx
type: spec
status: draft
version: 0.1.0
---
<!-- aif:spec-mode:modular -->
Body v2
`);
  writePlanFile(negDir, 'p1.md', `# Plan
## Spec Context
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
- \`.ai-factory/specs/03-draft.md\` (Version: 0.1.0, Status: draft, SHA256: ${draftHashBefore})
- \`.ai-factory/specs/99-missing.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
`);

  const negReport = await checkSpecs(negDir);
  assert.equal(negReport.status, 'fail');
  const codes = new Set(negReport.findings.map(f => f.code));
  for (const expectedCode of [
    'spec-invalid-status',
    'spec-invalid-supersedes',
    'spec-dependency-cycle',
    'spec-depends-on-superseded',
    'spec-broken-link',
    'spec-mvp-missing-links',
    'spec-unpinned',
    'spec-drift',
    'spec-draft',
    'spec-ref-missing',
  ]) {
    assert.ok(codes.has(expectedCode), `Expected finding code "${expectedCode}", got: ${[...codes].join(', ')}`);
  }

  // Boundary check: ..specs inside project is valid, ../outside escapes
  assert.equal(isInsideProject(path.resolve(TEMP_DIR), path.resolve(TEMP_DIR, '..specs')), true,
    'Directory named ..specs inside project must not trigger false-positive escape');
  assert.equal(isInsideProject(path.resolve(TEMP_DIR), path.resolve(TEMP_DIR, '../outside')), false,
    'Parent traversal ../outside must be rejected');

  // Symlink escape check (skip gracefully if OS denies unprivileged symlink creation)
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-spec-outside-'));
  try {
    fs.writeFileSync(path.join(outsideDir, 'secret.md'), '# Outside\n');
    const symlinkDir = path.join(TEMP_DIR, 'symlink-project');
    ensureSpecsDir(symlinkDir);
    let symlinkCreated = false;
    try {
      fs.symlinkSync(path.join(outsideDir, 'secret.md'), path.join(symlinkDir, '.ai-factory/specs/01-escape.md'));
      symlinkCreated = true;
    } catch (err) {
      symlinkCreated = false;
      console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping escaping spec symlink test`);
    }
    if (symlinkCreated) {
      const escReport = await checkSpecs(symlinkDir);
      assert.equal(escReport.status, 'fail');
      assert.ok(escReport.findings.some(f => f.code === 'spec-path-escape'),
        'Symlink escaping project boundary must fail with spec-path-escape');
    }
  } finally {
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }

  // Broken symlink inside specs must warn (not be reported as path escape)
  const brokenLinkDir = path.join(TEMP_DIR, 'broken-symlink-project');
  ensureSpecsDir(brokenLinkDir);
  const brokenTarget = path.join(brokenLinkDir, 'missing-target.md');
  fs.writeFileSync(brokenTarget, '# Temporary target\n');
  let brokenLinkCreated = false;
  try {
    fs.symlinkSync(brokenTarget, path.join(brokenLinkDir, '.ai-factory/specs/01-broken.md'));
    brokenLinkCreated = true;
  } catch (err) {
    brokenLinkCreated = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping broken spec symlink test`);
  }
  fs.rmSync(brokenTarget, { force: true });
  if (brokenLinkCreated) {
    const brokenReport = await checkSpecs(brokenLinkDir);
    assert.ok(brokenReport.findings.some(f => f.code === 'spec-broken-symlink' && f.level === 'warn'),
      'Broken spec symlink must warn with spec-broken-symlink');
    assert.ok(!brokenReport.findings.some(f => f.code === 'spec-path-escape'),
      'Broken spec symlink must not be reported as path escape');
  }

  // --- from 02-pin-and-trace.mjs:1019 ---
  // 18. Regression checks for review findings:
  //     (a) active external --specs ref passes checkSpecs without spec-ref-missing and omits unrelated overview scope
  assert.ok(
    !scopedCheck.findings.some(f => f.file === identityPlanRel && f.code === 'spec-ref-missing'),
    `checkSpecs must accept active external spec pinned via --specs, got: ${JSON.stringify(scopedCheck.findings)}`,
  );

  // --- from 03-review-regressions.mjs:161 ---
  //     (e) Escaping external spec ref in ## Spec Context triggers spec-path-escape, and symlink guards work cleanly
  const escapeRefPlanRel = '.ai-factory/plans/escape-ref.md';
  fs.writeFileSync(path.join(scopedDir, escapeRefPlanRel), `# Escape Plan
## Spec Context
Specs:
- \`../outside-secret.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
`);
  const escapeRefCheck = await checkSpecs(scopedDir);
  assert.ok(
    escapeRefCheck.findings.some(f => f.file === escapeRefPlanRel && f.code === 'spec-path-escape' && f.level === 'fail'),
    `checkSpecs must fail with spec-path-escape on ../ path in ## Spec Context, got: ${JSON.stringify(escapeRefCheck.findings)}`,
  );

  const symlinkPlanDir = path.join(TEMP_DIR, 'symlink-plan-fixture');
  ensureSpecProject(symlinkPlanDir);
  fs.mkdirSync(path.join(symlinkPlanDir, 'shared-plans'), { recursive: true });
  writeSpecFile(symlinkPlanDir, '00-overview.md', `---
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
  fs.writeFileSync(path.join(symlinkPlanDir, 'shared-plans/linked-plan.md'), `# Linked Plan
## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const outsidePlanDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-plan-outside-'));
  try {
    fs.writeFileSync(path.join(outsidePlanDir, 'outside-plan.md'), '# Outside\n## Spec Context\n- `../x.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n');
    let planSymlinkOk = false;
    try {
      fs.symlinkSync(path.join(symlinkPlanDir, 'shared-plans/linked-plan.md'), path.join(symlinkPlanDir, '.ai-factory/plans/linked.md'));
      fs.symlinkSync(path.join(outsidePlanDir, 'outside-plan.md'), path.join(symlinkPlanDir, '.ai-factory/plans/escaped.md'));
      planSymlinkOk = true;
    } catch (err) {
      planSymlinkOk = false;
      console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping plans-dir symlink test`);
    }
    if (planSymlinkOk) {
      const symPlanCheck = await checkSpecs(symlinkPlanDir);
      // A plans-dir alias to arbitrary markdown is not a plan: discovery only accepts canonical
      // entrypoint shapes. `pinPlanSpecContext` refuses the same target below.
      assert.ok(
        !symPlanCheck.findings.some(f => f.file === 'shared-plans/linked-plan.md' || (f.file ?? '').includes('linked.md')),
        `A plans-dir alias to non-plan markdown must not be discovered by checkSpecs, got: ${JSON.stringify(symPlanCheck.findings)}`,
      );
      // Positive control: a direct child plan with an unverified pin is still checked.
      const directPlanPath = path.join(symlinkPlanDir, '.ai-factory/plans/unpinned.md');
      fs.writeFileSync(directPlanPath, '# Unpinned\n## Spec Context\nSpecs:\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n');
      try {
        const directPlanCheck = await checkSpecs(symlinkPlanDir);
        assert.ok(
          directPlanCheck.findings.some(f => f.file === '.ai-factory/plans/unpinned.md' && f.code === 'spec-unpinned'),
          `A direct child plan with an unverified pin must still be checked, got: ${JSON.stringify(directPlanCheck.findings)}`,
        );
      } finally {
        fs.rmSync(directPlanPath, { force: true });
      }
      assert.ok(
        !symPlanCheck.findings.some(f => f.file?.includes('outside-plan.md') || f.file?.includes('escaped.md')),
        'Escaping symlinked plan in plansDir must be skipped safely',
      );
      // A plans-dir alias authorizes writes only when its canonical target is a configured plan location.
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, 'shared-plans/linked-plan.md'),
        /Refusing to target/,
        'pinPlanSpecContext must reject plan files outside configured plan paths',
      );
      fs.writeFileSync(path.join(symlinkPlanDir, 'README.md'), '# Readme\n');
      fs.mkdirSync(path.join(symlinkPlanDir, '.ai-factory/plans/bundle'), { recursive: true });
      fs.writeFileSync(path.join(symlinkPlanDir, '.ai-factory/plans/bundle/phase-01.md'), '# Phase\n');
      fs.writeFileSync(path.join(symlinkPlanDir, '.ai-factory/plans/real.md'), '# Real plan\n');
      fs.symlinkSync(path.join(symlinkPlanDir, 'README.md'), path.join(symlinkPlanDir, '.ai-factory/plans/readme-alias.md'));
      fs.symlinkSync(path.join(symlinkPlanDir, '.ai-factory/plans/bundle/phase-01.md'), path.join(symlinkPlanDir, '.ai-factory/plans/phase-alias.md'));
      fs.symlinkSync(path.join(symlinkPlanDir, '.ai-factory/plans/real.md'), path.join(symlinkPlanDir, '.ai-factory/plans/real-alias.md'));
      const realPin = await pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/real-alias.md');
      assert.equal(realPin.planFile, '.ai-factory/plans/real.md',
        'A plans-dir alias to another plan must pin the canonical plan file');
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/readme-alias.md'),
        /Refusing to target/,
        'A plans-dir alias to a non-plan project file must be rejected',
      );
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/phase-alias.md'),
        /Refusing to target nested plan file/,
        'A plans-dir alias must not bypass the ultra phase-file guard',
      );
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/linked.md'),
        /Refusing to target/,
        'pinPlanSpecContext must reject a plans alias whose canonical target leaves configured plan paths',
      );
      fs.symlinkSync(path.join(outsidePlanDir, 'outside-plan.md'), path.join(symlinkPlanDir, '.ai-factory/specs/09-escape.md'));
      fs.writeFileSync(path.join(symlinkPlanDir, '.ai-factory/plans/local.md'), '# Local\n');
      await assert.rejects(
        pinPlanSpecContext(symlinkPlanDir, '.ai-factory/plans/local.md'),
        /resolves via symlink outside project directory/,
        'pinPlanSpecContext must reject escaping symlink in specsDir',
      );
      await assert.rejects(
        traceSpecs(symlinkPlanDir),
        /resolves via symlink outside project directory/,
        'traceSpecs must reject escaping symlink in specsDir',
      );
    }
  } finally {
    fs.rmSync(outsidePlanDir, { recursive: true, force: true });
  }

  // --- from 03-review-regressions.mjs:992 ---
  // 24. Review suggestion fixes: skipped ref reporting, external sibling symlink dependency guard,
  //     singular ## Task heading in single-file plans, and conflicting --json + --format rejection.
  const partialRefreshPlanRel = '.ai-factory/plans/partial-refresh.md';
  fs.writeFileSync(path.join(scopedDir, partialRefreshPlanRel), `# Partial Refresh Plan

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
- \`.ai-factory/specs/03-legacy.md\` (Version: 1.0.0, Status: superseded, SHA256: ${'b'.repeat(64)})
- \`.ai-factory/specs/99-removed.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'c'.repeat(64)})

## Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
- Covers auth flow via singular task heading without checkboxes.
`);
  const blockedRefreshRes = await runSpecCliInProcess(scopedDir, ['pin', partialRefreshPlanRel, '--json']);
  assert.equal(blockedRefreshRes.status, 1, 'Flagless spec pin refresh must refuse to drop unresolved refs');
  const blockedRefreshError = JSON.parse(blockedRefreshRes.stderr.slice(blockedRefreshRes.stderr.indexOf('{')));
  assert.match(
    blockedRefreshError.error,
    /Refusing to drop 2 spec reference\(s\)/,
    'Flagless spec pin refresh must explain the dropped refs and point to --prune',
  );
  const partialRefreshRes = await runSpecCliInProcess(scopedDir, ['pin', partialRefreshPlanRel, '--prune', '--json']);
  assert.equal(partialRefreshRes.status, 0);
  const partialRefreshOut = JSON.parse(partialRefreshRes.stdout);
  assert.deepEqual(
    partialRefreshOut.skipped,
    [
      { file: '.ai-factory/specs/03-legacy.md', reason: 'superseded' },
      { file: '.ai-factory/specs/99-removed.md', reason: 'missing-or-inactive' },
    ],
    `Flagless spec pin refresh must report skipped superseded/missing refs, got: ${JSON.stringify(partialRefreshOut.skipped)}`,
  );

  const pruneCheckRes = await runSpecCliInProcess(scopedDir, ['pin', '--check', '--all-plans', '--prune', '--json']);
  assert.equal(pruneCheckRes.status, 1, '--prune must be rejected together with --check');
  assert.match(
    JSON.parse(pruneCheckRes.stderr.slice(pruneCheckRes.stderr.indexOf('{'))).error,
    /cannot be combined with --check/,
  );

  // External sibling escaping symlink blocking depends_on resolution in pinPlanSpecContext
  const extEscOutside = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-ext-sib-out-'));
  try {
    fs.writeFileSync(path.join(extEscOutside, 'secret-spec.md'), `---
id: spec-secret
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
    const extSibChildRel = 'docs/specs/child-with-escaped-dep.md';
    fs.writeFileSync(path.join(extOnlyDir, extSibChildRel), `---
id: spec-ext-child-esc
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-secret]
---
<!-- aif:spec-mode:modular -->
`);
    let extSibSymlinkOk = false;
    try {
      fs.symlinkSync(path.join(extEscOutside, 'secret-spec.md'), path.join(extOnlyDir, 'docs/specs/escaped-sibling.md'));
      extSibSymlinkOk = true;
    } catch (err) {
      extSibSymlinkOk = false;
      console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping escaping sibling symlink test`);
    }
    if (extSibSymlinkOk) {
      await assert.rejects(
        pinPlanSpecContext(extOnlyDir, extDepsPlanRel, { specs: [extSibChildRel] }),
        /resolves via symlink outside project directory/,
        'pinPlanSpecContext --specs must fail when unresolved depends_on occurs alongside an escaping sibling symlink',
      );
    }
  } finally {
    fs.rmSync(extEscOutside, { recursive: true, force: true });
  }

  // --- from 05-comprehensive-audit-fixes.mjs:307 ---
  // (b) Superseded 00-overview.md with active context still reports spec-inactive-dir in checkSpecs
  const supCheckOpt = await checkSpecs(supOverviewDir);
  assert.ok(
    supCheckOpt.findings.some(f => f.code === 'spec-inactive-dir' && f.level === 'warn'),
    `checkSpecs must warn spec-inactive-dir when 00-overview.md is superseded under optional: ${JSON.stringify(supCheckOpt.findings)}`,
  );
  writeConfig(supOverviewDir, 'workflow:\n  spec_policy: required\n');
  const supCheckReq = await checkSpecs(supOverviewDir);
  assert.ok(
    supCheckReq.findings.some(f => f.code === 'spec-inactive-dir' && f.level === 'fail'),
    'checkSpecs must fail spec-inactive-dir when 00-overview.md is superseded under required',
  );

  // --- from 07-review-audit-regressions.mjs:154 ---
  // 3. An explicit --dir that does not exist is a typo and must never PASS.
  const dirTypoDir = path.join(TEMP_DIR, 'pin-dir-typo');
  ensureSpecProject(dirTypoDir);
  const dirTypoRes = await runSpecCliInProcess(dirTypoDir, ['check', '--dir', 'missing-specs']);
  assert.equal(dirTypoRes.status, 1, 'spec check --dir <missing> must exit 1');
  assert.ok(
    dirTypoRes.stderr.includes('Specification directory not found'),
    `spec check --dir <missing> must explain the missing directory, got: ${dirTypoRes.stderr}`,
  );
  const dirTypoPinRes = await runSpecCliInProcess(dirTypoDir, [
    'pin',
    '--check',
    '--all-plans',
    '--dir',
    'missing-specs',
  ]);
  assert.equal(dirTypoPinRes.status, 1, 'spec pin --check --dir <missing> must exit 1');
  await assert.rejects(
    checkPlanSpecPins(dirTypoDir, '.ai-factory/plans/any.md', { specsDirOverride: 'missing-specs' }),
    /Specification directory not found/,
    'checkPlanSpecPins must reject a nonexistent --dir override',
  );

  // --- from 07-review-audit-regressions.mjs:382 ---
  // 8. An existing but unreadable spec is reported instead of silently vanishing.
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const unreadableDir = path.join(TEMP_DIR, 'unreadable-spec');
    ensureSpecProject(unreadableDir);
    writeOverview(unreadableDir);
    writeContext(unreadableDir, '01-auth.md', 'spec-auth');
    const unreadableFile = writeSpecFile(unreadableDir, '02-secret.md', `---
id: spec-secret
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Secret
`);
    fs.chmodSync(unreadableFile, 0o000);
    try {
      const unreadableCheck = await checkSpecs(unreadableDir);
      assert.ok(
        unreadableCheck.findings.some(
          f => f.code === 'spec-unreadable-file' && f.file.endsWith('02-secret.md'),
        ),
        `Unreadable spec must be reported, got: ${JSON.stringify(unreadableCheck.findings)}`,
      );
      writePlanFile(unreadableDir, 'unreadable-plan.md', '# Unreadable Plan\n');
      await assert.rejects(
        getSpecStatus(unreadableDir),
        /Unable to read spec file/,
        'getSpecStatus must reject unreadable spec files',
      );
      await assert.rejects(
        pinPlanSpecContext(unreadableDir, '.ai-factory/plans/unreadable-plan.md'),
        /Unable to read spec file/,
        'pinPlanSpecContext must reject unreadable spec files',
      );
      await assert.rejects(
        checkPlanSpecPins(unreadableDir, undefined, { allPlans: true }),
        /Unable to read spec file/,
        'checkPlanSpecPins must reject unreadable spec files',
      );
      await assert.rejects(
        traceSpecs(unreadableDir),
        /Unable to read spec file/,
        'traceSpecs must reject unreadable spec files',
      );
      await assert.rejects(
        analyzeSpecImpact(unreadableDir, 'spec-auth'),
        /Unable to read spec file/,
        'analyzeSpecImpact must reject unreadable spec files',
      );
    } finally {
      fs.chmodSync(unreadableFile, 0o644);
    }
  }

  // --- from 07-review-audit-regressions.mjs:515 ---
  // 10. spec pin and spec pin --check must reject non-markdown and non-plan targets (e.g. package.json, README.md).
  fs.writeFileSync(path.join(misplacedMarkerDir, 'package.json'), '{"name":"demo"}\n');
  fs.writeFileSync(path.join(misplacedMarkerDir, 'README.md'), '# Demo\n');
  await assert.rejects(
    pinPlanSpecContext(misplacedMarkerDir, 'package.json'),
    /Refusing to target non-markdown file "package\.json"/,
    'spec pin must refuse non-markdown files like package.json',
  );
  await assert.rejects(
    pinPlanSpecContext(misplacedMarkerDir, 'README.md'),
    /Refusing to target "README\.md"/,
    'spec pin must refuse non-plan markdown files like README.md',
  );
  await assert.rejects(
    checkPlanSpecPins(misplacedMarkerDir, 'package.json'),
    /Refusing to target non-markdown file "package\.json"/,
    'spec pin --check must refuse non-markdown files like package.json',
  );

  // --- from 07-review-audit-regressions.mjs:1597 ---
  // 24. Invalid paths.* value types fail closed instead of silently falling back to defaults.
  const badPathTypeDir = path.join(TEMP_DIR, 'bad-path-type');
  fs.mkdirSync(path.join(badPathTypeDir, '.ai-factory'), { recursive: true });
  fs.writeFileSync(path.join(badPathTypeDir, '.ai-factory/config.yaml'), 'paths:\n  specs: 123\n');
  await assert.rejects(
    checkSpecs(badPathTypeDir),
    /paths\.specs must be a non-empty string/,
    'A non-string paths.specs must be a configuration error, not a silent default',
  );
  for (const [label, configText] of [
    ['workflow as a list', 'workflow: []\n'],
    ['workflow as a scalar', 'workflow: required\n'],
    ['workflow as null', 'workflow:\n'],
    ['paths as a scalar', 'paths: required\n'],
    ['paths as a list', 'paths: []\n'],
  ]) {
    const sectionDir = path.join(TEMP_DIR, `bad-section-${label.replace(/\s+/g, '-')}`);
    fs.mkdirSync(path.join(sectionDir, '.ai-factory'), { recursive: true });
    fs.writeFileSync(path.join(sectionDir, '.ai-factory/config.yaml'), configText);
    await assert.rejects(
      checkSpecs(sectionDir),
      /must be a YAML mapping/,
      `A present but non-mapping section (${label}) must fail closed instead of using defaults`,
    );
  }

  // --- from 07-review-audit-regressions.mjs:1645 ---
  // 26. Plans-dir aliases must respect canonical entrypoint shapes. File symlinks are unavailable
  // on Windows without extra privileges, but directory junctions are not, so the directory-alias
  // shape check runs on both platforms instead of being skipped with the file-symlink block.
  const aliasDir = path.join(TEMP_DIR, 'plan-alias-shapes');
  ensureSpecProject(aliasDir);
  fs.mkdirSync(path.join(aliasDir, '.ai-factory/plans/bundle'), { recursive: true });
  fs.writeFileSync(
    path.join(aliasDir, '.ai-factory/plans/bundle/index.md'),
    '<!-- aif:plan-mode:ultra -->\n# Bundle\n## Phase Index\n1. [Phase 1](phase-01.md)\n',
  );
  fs.writeFileSync(path.join(aliasDir, '.ai-factory/plans/bundle/phase-01.md'), '## Tasks\n- [ ] Task 1\n');
  fs.writeFileSync(path.join(aliasDir, '.ai-factory/plans/direct.md'), '# Direct\n');
  fs.writeFileSync(path.join(aliasDir, 'README.md'), '# Readme\n');
  const { collectActivePlanFiles } = await import('../../dist/core/spec/plan-scan.js');
  // Build the fixture paths from the canonical root: on macOS os.tmpdir() is /var/... while
  // its realpath is /private/var/..., and collectActivePlanFiles compares canonical children
  // against these paths. Mixing the two forms fails on macOS for reasons unrelated to aliases.
  const canonicalAliasRoot = fs.realpathSync(aliasDir);
  const aliasPaths = {
    specsDir: path.join(canonicalAliasRoot, '.ai-factory/specs'),
    roadmapPath: path.join(canonicalAliasRoot, '.ai-factory/ROADMAP.md'),
    planPath: path.join(canonicalAliasRoot, '.ai-factory/PLAN.md'),
    fixPlanPath: path.join(canonicalAliasRoot, '.ai-factory/FIX_PLAN.md'),
    plansDir: path.join(canonicalAliasRoot, '.ai-factory/plans'),
    specPolicy: 'optional',
  };

  let fileAliasOk = false;
  try {
    fs.symlinkSync(path.join(aliasDir, '.ai-factory/plans/bundle/phase-01.md'), path.join(aliasDir, '.ai-factory/plans/phase-alias.md'));
    fs.symlinkSync(path.join(aliasDir, 'README.md'), path.join(aliasDir, '.ai-factory/plans/readme-alias.md'));
    fileAliasOk = true;
  } catch (err) {
    fileAliasOk = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping plans-dir file alias test`);
  }
  if (fileAliasOk) {
    const collected = await collectActivePlanFiles(canonicalAliasRoot, aliasPaths);
    assert.ok(!collected.some(f => f.endsWith('phase-01.md')),
      'A plans-dir alias to a phase file must not be discovered as a standalone plan');
    assert.ok(!collected.some(f => path.basename(f) === 'README.md'),
      'A plans-dir alias to arbitrary markdown must not be discovered as a plan');
    assert.ok(collected.some(f => f.endsWith('direct.md')), 'Direct child plans must stay discovered');
    assert.ok(collected.some(f => f.endsWith('index.md')), 'Valid ultra bundle indexes must stay discovered');
  }

  // A directory alias is judged by the canonical bundle shape, not by its location:
  // `plans/external -> docs/` is a plan bundle when docs/index.md is a direct child with
  // exactly one ultra marker (the shape check is what prevents smuggling arbitrary
  // directories). An aliased index.md file that is not a direct child of plansDir stays
  // rejected; it points at a different bundle so the two cases cannot mask each other.
  const docsIndex = path.join(aliasDir, 'docs/index.md');
  fs.mkdirSync(path.dirname(docsIndex), { recursive: true });
  fs.writeFileSync(docsIndex, '<!-- aif:plan-mode:ultra -->\n# Docs\n\n## Tasks\n- [ ] Task SPEC-ALIAS-CAP-001\n');
  const otherIndex = path.join(aliasDir, 'other/index.md');
  fs.mkdirSync(path.dirname(otherIndex), { recursive: true });
  fs.writeFileSync(otherIndex, '<!-- aif:plan-mode:ultra -->\n# Other\n');
  fs.mkdirSync(path.join(aliasDir, '.ai-factory/plans/fake-bundle'), { recursive: true });

  let dirAliasOk = false;
  try {
    fs.symlinkSync(path.join(aliasDir, 'docs'), path.join(aliasDir, '.ai-factory/plans/external-dir'), process.platform === 'win32' ? 'junction' : 'dir');
    dirAliasOk = true;
  } catch (err) {
    dirAliasOk = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping plans-dir directory alias test`);
  }
  let indexAliasOk = false;
  try {
    fs.symlinkSync(otherIndex, path.join(aliasDir, '.ai-factory/plans/fake-bundle/index.md'));
    indexAliasOk = true;
  } catch (err) {
    indexAliasOk = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping aliased index.md test`);
  }
  if (dirAliasOk || indexAliasOk) {
    const collectedWithDirAliases = await collectActivePlanFiles(canonicalAliasRoot, aliasPaths);
    if (dirAliasOk) {
      assert.ok(collectedWithDirAliases.includes(fs.realpathSync(docsIndex)),
        'A directory alias to an in-project ultra bundle must be discovered by canonical bundle shape');
    }
    if (indexAliasOk) {
      assert.ok(!collectedWithDirAliases.includes(fs.realpathSync(otherIndex)),
        'An aliased index.md that is not a direct child of plansDir must not be discovered as a plan');
    }
  }

  // --- from 07-review-audit-regressions.mjs:3063 ---
  // 72. Uppercase .MD extension in context spec filenames derives normalized slugs consistently.
  const upperMdDir = path.join(TEMP_DIR, 'upper-md-slug');
  ensureSpecProject(upperMdDir);
  writeSpecFile(upperMdDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [core]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-Auth.MD](01-Auth.MD) | Auth | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001\`, \`SPEC-AUTH-AC-001\` | — | \`M1\` |
`);
  writeSpecFile(upperMdDir, '01-Auth.MD', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [core]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL authenticate users.

## 8. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Scenario (Given / When / Then) | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | Positive | Given user / When login / Then ok | unit |

## 9. Open Questions
<!-- aif:section:open-questions -->
- None

## 10. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial auth context |
`);
  writeRoadmap(upperMdDir, `# Roadmap\n- [ ] **M1** (Specs: \`SPEC-AUTH-CAP-001\`)\n`);
  const upperPlanAbs = writePlanFile(upperMdDir, 'upper.md', '# Upper\n\n## Tasks\n- [ ] Task 1\n');
  const upperCheck = await checkSpecs(upperMdDir);
  assert.equal(upperCheck.findings.length, 0, `Uppercase .MD context must pass cleanly, got: ${JSON.stringify(upperCheck.findings)}`);
  const upperPin = await pinPlanSpecContext(upperMdDir, upperPlanAbs, { contexts: ['auth'] });
  assert.ok(upperPin.pinned.some(p => p.file === '.ai-factory/specs/01-Auth.MD'), 'pin --context auth must match 01-Auth.MD');

  // --- from 07b-app-context-and-lifecycle.mjs:194 ---
  // 68. Overview file matching is case-insensitive: Windows/macOS filesystems are, so a file
  // named 00-OVERVIEW.MD is the same artifact and must not produce a false overview-missing.
  const upperOverviewDir = path.join(TEMP_DIR, 'uppercase-overview');
  ensureSpecProject(upperOverviewDir);
  writeSpecFile(upperOverviewDir, '00-OVERVIEW.MD', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  writeSpecFile(upperOverviewDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Auth
## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL work.
`);
  const upperOverviewReport = await checkSpecs(upperOverviewDir);
  assert.ok(
    !upperOverviewReport.findings.some(f => f.code === 'spec-overview-missing' || f.code === 'spec-invalid-overview'),
    `A case variant of 00-overview.md must be recognized: ${JSON.stringify(upperOverviewReport.findings)}`,
  );
  writePlanFile(upperOverviewDir, 'upper-pin.md', '# Upper\n\n## Tasks\n- [ ] `SPEC-AUTH-REQ-001`\n');
  await pinPlanSpecContext(upperOverviewDir, '.ai-factory/plans/upper-pin.md');
  const upperRepin = await pinPlanSpecContext(upperOverviewDir, '.ai-factory/plans/upper-pin.md');
  assert.equal(upperRepin.updated, false, `Re-pinning uppercase .MD spec must be idempotent: ${JSON.stringify(upperRepin)}`);
  assert.equal(upperRepin.warnings?.length ?? 0, 0, `Re-pinning uppercase .MD spec must not warn: ${JSON.stringify(upperRepin.warnings)}`);
  const upperPinCheck = await checkPlanSpecPins(upperOverviewDir, '.ai-factory/plans/upper-pin.md');
  assert.equal(upperPinCheck.status, 'pass', `Uppercase .MD pin check must pass: ${JSON.stringify(upperPinCheck)}`);

  // --- from 07b-app-context-and-lifecycle.mjs:380 ---
  // 69. A present but unparseable ## Spec Context is reported under every policy, including
  // the default `optional` (only a *missing* section is policy-gated).
  const malformedContextDir = path.join(TEMP_DIR, 'malformed-spec-context-optional');
  ensureSpecProject(malformedContextDir);
  writeOverview(malformedContextDir);
  writeContext(malformedContextDir, '01-auth.md', 'spec-auth', ['spec-overview']);
  writePlanFile(malformedContextDir, 'malformed.md', '# Malformed\n\n## Spec Context\nSpecs:\n- not-a-pin\n\n## Tasks\n- [ ] Task 1\n');
  const malformedContextReport = await checkSpecs(malformedContextDir);
  assert.ok(
    malformedContextReport.findings.some(f => f.code === 'spec-context-invalid' && f.file?.endsWith('malformed.md')),
    `An unparseable ## Spec Context must warn under optional: ${JSON.stringify(malformedContextReport.findings.filter(f => f.code === 'spec-context-invalid'))}`,
  );

  // Required context section anchors: each missing anchor fails with spec-section-missing,
  // superseded contexts and external specs outside paths.specs are exempt, and --format github emits annotation.
  const anchorDir = path.join(TEMP_DIR, 'context-section-anchors');
  ensureSpecProject(anchorDir);
  writeRoadmap(anchorDir, '# Roadmap\n\n## Milestones\n\n- [ ] **M1** — Core\n');
  writeSpecFile(anchorDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 3. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | accepted |
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
`);
  const anchorBlocks = {
    extensions: '## 4. Layer 3\n<!-- aif:section:extensions -->\n',
    'acceptance-criteria': '## 7. ACs\n<!-- aif:section:acceptance-criteria -->\n| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |\n|---|---|---|---|---|\n| `SPEC-AUTH-AC-001` | `SPEC-AUTH-REQ-001` | `Positive` | **Given** a **When** b **Then** c | `unit` |\n',
    'open-questions': '## 8. Open Questions\n<!-- aif:section:open-questions -->\n- None\n',
    changelog: '## 9. Spec Changelog\n<!-- aif:section:changelog -->\n| Version | Date | Author | Summary |\n|---|---|---|---|\n| 1.0.0 | 2026-12-01 | init | ok |\n',
  };
  for (const missingAnchor of Object.keys(anchorBlocks)) {
    const body = Object.entries(anchorBlocks)
      .filter(([key]) => key !== missingAnchor)
      .map(([, block]) => block)
      .join('\n');
    writeSpecFile(anchorDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL authenticate.
${body}`);
    const anchorReport = await checkSpecs(anchorDir);
    assert.ok(
      anchorReport.findings.some(
        f => f.level === 'fail'
          && f.code === 'spec-section-missing'
          && f.file?.endsWith('01-auth.md')
          && f.message.includes(`<!-- aif:section:${missingAnchor} -->`),
      ),
      `Missing ${missingAnchor} anchor must fail spec-section-missing: ${JSON.stringify(anchorReport.findings)}`,
    );
  }
  const ghAnchorRes = await runSpecCliInProcess(anchorDir, ['check', '--format', 'github']);
  assert.equal(ghAnchorRes.status, 1);
  assert.ok(
    ghAnchorRes.stdout.includes('::error file=.ai-factory/specs/01-auth.md,title=spec-section-missing::'),
    `Expected GitHub annotation for spec-section-missing, got: ${ghAnchorRes.stdout}`,
  );
  // Superseded context and external spec outside paths.specs are exempt
  writeSpecFile(anchorDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL authenticate.
${Object.values(anchorBlocks).join('\n')}`);
  writeSpecFile(anchorDir, '02-legacy.md', `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-auth]
---
<!-- aif:spec-mode:modular -->
# Superseded without anchors
`);
  fs.mkdirSync(path.join(anchorDir, 'external-specs'), { recursive: true });
  fs.writeFileSync(path.join(anchorDir, 'external-specs/ext.md'), `---
id: spec-ext
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# External spec without anchors
`);
  writePlanFile(anchorDir, 'with-ext.md', '# Plan\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(anchorDir, '.ai-factory/plans/with-ext.md', { specs: ['external-specs/ext.md'] });
  const exemptReport = await checkSpecs(anchorDir);
  assert.ok(
    !exemptReport.findings.some(f => f.code === 'spec-section-missing'),
    `Superseded and external specs must be exempt from context anchor checks: ${JSON.stringify(exemptReport.findings)}`,
  );
}
