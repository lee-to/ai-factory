// Covers: spec pin --check and checkPlanSpecPins: policy gating, drift, versionStale, unpinned, dependency-pin-missing
// Moved from: 05-comprehensive-audit-fixes, 07-review-audit-regressions, 07b-app-context-and-lifecycle
import { createReview2Dir, createSpecFixtures, createSupOverviewDir, pinRef } from './spec-test-fixtures.mjs';

export async function runPinCheck(ctx, shared = {}) {
  const { TEMP_DIR, analyzeSpecImpact, assert, assertMatchesSchema, checkPlanSpecPins, checkSpecs, cliPath, ensureSpecProject, ensureSpecsDir, evaluateSpecCheckGate, execFileSync, fs, path, pinPlanSpecContext, read, runSpecCliInProcess, traceSpecs, writeConfig, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { writeOverview, writeContext } = createSpecFixtures(ctx);
  const reportSchema = JSON.parse(read('schemas/spec-reports.schema.json'));
  const { evaluatePlanSpecPinRef } = await import('../../dist/core/spec/plan-scan.js');

  // --- from 05-comprehensive-audit-fixes.mjs:5 ---
  const supOverviewDir = createSupOverviewDir(ctx, 'superseded-overview-consumer');
  const review2Dir = createReview2Dir(ctx, 'review2-consumer');
  writePlanFile(review2Dir, 'auth-plan.md', `# Auth Plan

## Tasks
- [x] Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
Plain prose paragraph at indent 0 mentioning SPEC-AUTH-REQ-002 and SPEC-AUTH-AC-002.
`);
  writePlanFile(review2Dir, 'billing-plan.md', `# Billing Plan

## Tasks
- [ ] Task 1: Implement SPEC-BILLING-REQ-001 and SPEC-BILLING-AC-001
  - Do not implement SPEC-AUTH-REQ-001
`);
  writePlanFile(review2Dir, 'ultra-auth/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Auth

## Phase Index
1. [Phase 1](phase-01.md) — Reset
`);
  writePlanFile(review2Dir, 'ultra-auth/phase-01.md', `## Tasks
- [ ] Task 1: Implement SPEC-AUTH-REQ-002 and SPEC-AUTH-AC-002
`);
  await pinPlanSpecContext(review2Dir, '.ai-factory/plans/auth-plan.md', { contexts: ['auth'] });
  await pinPlanSpecContext(review2Dir, '.ai-factory/plans/billing-plan.md', { contexts: ['billing'] });

  const impactContextRes = await analyzeSpecImpact(review2Dir, 'auth');
  assert.deepEqual(
    impactContextRes.affectedPlans,
    ['.ai-factory/plans/auth-plan.md', '.ai-factory/plans/ultra-auth/index.md'],
    'analyzeSpecImpact(auth) must ignore billing-plan.md (overview Deferred/Excluded & negative mention) while matching ultra phase tasks',
  );
  const impactReqRes = await analyzeSpecImpact(review2Dir, 'SPEC-AUTH-REQ-001');
  assert.deepEqual(
    impactReqRes.affectedPlans,
    ['.ai-factory/plans/auth-plan.md'],
    'analyzeSpecImpact(SPEC-AUTH-REQ-001) must not include billing-plan.md due to negative Do not implement mention',
  );

  const proseTraceRes = await traceSpecs(review2Dir);
  assert.equal(
    proseTraceRes.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-002')?.implementationState,
    'planned',
    'Unindented prose after [x] checkbox must reset checkbox state and keep CAP-002 planned',
  );

  // Check conflicting flags on spec pin --check (both API and CLI)
  await assert.rejects(
    checkPlanSpecPins(review2Dir, '.ai-factory/plans/auth-plan.md', { allPlans: true }),
    /Cannot combine --all-plans with <planPath>/,
  );
  for (const badArgs of [
    ['pin', '--check', '--all-plans', '.ai-factory/plans/auth-plan.md'],
    ['pin', '--check', '--dry-run', '.ai-factory/plans/auth-plan.md'],
    ['pin', '--check', '--context', 'auth', '.ai-factory/plans/auth-plan.md'],
  ]) {
    const badPinRes = await runSpecCliInProcess(review2Dir, badArgs);
    assert.equal(badPinRes.status, 1, `Incompatible pin --check flags must exit 1: ${badArgs.join(' ')}`);
  }

  // Changelog heading line resolution + unpinned versionStale guard + Mermaid leaked/missing nodes
  fs.writeFileSync(
    path.join(review2Dir, '.ai-factory/specs/01-auth.md'),
    fs.readFileSync(path.join(review2Dir, '.ai-factory/specs/01-auth.md'), 'utf8') +
      '\n## 9. Change History\n<!-- aif:section:changelog -->\n### Unexpected subsection\n- v2\n',
  );
  fs.writeFileSync(
    path.join(review2Dir, '.ai-factory/plans/unpinned-ver.md'),
    '# Unpinned\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-auth.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  const changelogLineCheck = await checkSpecs(review2Dir);
  const changelogLineFinding = changelogLineCheck.findings.find(f => f.code === 'spec-changelog-unexpected-content');
  assert.ok(
    changelogLineFinding?.line && changelogLineFinding.line > 0,
    'spec-changelog-unexpected-content must resolve the line number of the changelog heading',
  );
  const unpinnedVerPlan = changelogLineCheck.plans.find(p => p.planFile.endsWith('unpinned-ver.md'));
  assert.ok(unpinnedVerPlan, 'unpinned-ver.md must appear in the plan drift report');
  assert.equal(unpinnedVerPlan.versionStale, undefined, 'Unpinned plan entry must not set versionStale: true');

  fs.writeFileSync(
    path.join(review2Dir, '.ai-factory/specs/00-overview.md'),
    fs.readFileSync(path.join(review2Dir, '.ai-factory/specs/00-overview.md'), 'utf8') +
      '| `` | `AUTH` | Bad1 | `[MVP]` | — | — | M1 |\n| `` | `AUTH` | Bad2 | `[MVP]` | — | — | M1 |\n',
  );
  fs.writeFileSync(
    path.join(review2Dir, '.ai-factory/plans/auth-plan.md'),
    fs.readFileSync(path.join(review2Dir, '.ai-factory/plans/auth-plan.md'), 'utf8') +
      '\n- [ ] Accidental leak: SPEC-AUTH-CAP-004\n',
  );
  const leakedMermaidRes = await runSpecCliInProcess(review2Dir, ['trace', '--format', 'mermaid']);
  assert.equal(leakedMermaidRes.status, 0);
  const leakedMermaidOut = leakedMermaidRes.stdout;
  assert.ok(
    leakedMermaidOut.includes('-.->|LEAKED| PLAN__ai_factory_plans_auth_plan_md'),
    `Mermaid output must include leakedInPlans edge, got:\n${leakedMermaidOut}`,
  );
  assert.ok(
    leakedMermaidOut.includes('CAP__missing_6[') && leakedMermaidOut.includes('CAP__missing_7['),
    `Mermaid output must emit distinct node IDs for multiple missing Cap IDs, got:\n${leakedMermaidOut}`,
  );

  // --- from 05-comprehensive-audit-fixes.mjs:115 ---
  // 31. Comprehensive P1 + P2 Audit Fixes:
  //     (a) spec pin --check standalone PLAN.md / FIX_PLAN.md exemption + policy parity with checkSpecs
  //     (b) spec check when 00-overview.md is superseded with active contexts
  //     (c) spec trace --milestone, --planned-only, and spec-scope-leak in checkSpecs/pinPlanSpecContext
  //     (d) spec impact nonexistent ID -> found: false
  //     (e) inline-code `<!--` comment stripping safety, YAML inline-list quoted commas, ---\n---\n empty frontmatter
  //     (f) pinPlanSpecContext missing status rejection & missing version warning
  //     (g) subdirectory CLI root resolution, Mermaid collision disambiguation, and schema/JSON validation
  const auditFixDir = path.join(TEMP_DIR, 'audit-p1-p2');
  ensureSpecProject(auditFixDir);
  writeRoadmap(auditFixDir, '# Roadmap\n\n- [ ] **M1** — Core\n- [ ] **M2** — Next\n');
  writeSpecFile(auditFixDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
tags: ["alpha,beta", "gamma"]
---
<!-- aif:spec-mode:modular -->
# Overview

## 4. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Core Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | Next Wave | \`[MVP]\` | \`SPEC-CORE-REQ-002, SPEC-CORE-AC-002\` | — | M2 |
| \`SPEC-CORE-CAP-003\` | \`CORE\` | Deferred | \`[Backlog]\` | \`SPEC-CORE-REQ-003\` | — | Backlog |
`);
  writeSpecFile(auditFixDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Core

## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->

## 6. Behavioral Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: WHEN user logs in, THE SYSTEM SHALL allow \`<!--\` inline tag with cap 10.
- \`SPEC-CORE-REQ-002\` [MVP]: WHEN next wave runs, THE SYSTEM SHALL handle M2.
- \`SPEC-CORE-REQ-003\` [Backlog]: THE SYSTEM SHALL defer this behavior.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** user **When** login **Then** ok | \`unit\` |
| \`SPEC-CORE-AC-002\` | \`SPEC-CORE-REQ-002\` | \`Positive\` | **Given** next **When** run **Then** ok | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial core context |
`);
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/PLAN.md'), '# Fast Plan\n\n## Tasks\n- [ ] Quick chore\n');
  fs.writeFileSync(path.join(auditFixDir, '.ai-factory/FIX_PLAN.md'), '# Fix Plan\n\n## Fix Checklist\n- [ ] Hotfix\n');
  writePlanFile(auditFixDir, 'm1-plan.md', `# M1 Plan

## Tasks
- [ ] Implement SPEC-CORE-CAP-001, SPEC-CORE-REQ-001, and SPEC-CORE-AC-001
`);

  // --- from 05-comprehensive-audit-fixes.mjs:175 ---
  // (a) Under optional policy, both checkSpecs and spec pin --check --all-plans / single PLAN.md / FIX_PLAN.md pass
  const optionalAllPinCheck = await checkPlanSpecPins(auditFixDir, undefined, { allPlans: true });
  assert.equal(optionalAllPinCheck.status, 'pass', 'spec pin --check --all-plans must pass under spec_policy: optional');
  const strictAllPinCheck = await checkPlanSpecPins(auditFixDir, undefined, { allPlans: true, strict: true });
  assert.equal(strictAllPinCheck.status, 'fail', '--strict must enforce missing ## Spec Context in --all-plans mode');
  assert.ok(
    strictAllPinCheck.issues.some(i => i.state === 'missing-context'),
    `--strict --all-plans must report missing-context, got: ${JSON.stringify(strictAllPinCheck.issues)}`,
  );

  // Under recommended policy, a missing ## Spec Context stays a spec check warning, so pin --check does not fail
  writeConfig(auditFixDir, 'workflow:\n  spec_policy: recommended\n');
  const recMissingM1 = await checkPlanSpecPins(auditFixDir, '.ai-factory/plans/m1-plan.md');
  assert.equal(recMissingM1.status, 'pass', 'Non-standalone plan without Spec Context must not fail pin --check under recommended');

  // Under required policy, single-plan pin --check on PLAN.md & FIX_PLAN.md still passes, while m1-plan.md fails until pinned
  writeConfig(auditFixDir, 'workflow:\n  spec_policy: required\n');
  for (const standaloneRel of ['.ai-factory/PLAN.md', '.ai-factory/FIX_PLAN.md']) {
    const reqStandalone = await checkPlanSpecPins(auditFixDir, standaloneRel);
    assert.equal(reqStandalone.status, 'pass', `Single-plan pin --check on ${standaloneRel} must stay exempt under required`);
  }
  const reqMissingM1 = await checkPlanSpecPins(auditFixDir, '.ai-factory/plans/m1-plan.md');
  assert.equal(reqMissingM1.status, 'fail', 'Non-standalone plan without Spec Context must fail under required');
  assert.equal(reqMissingM1.issues[0]?.state, 'missing-context');

  // spec pin --check must not report PASS when the spec suite is absent under required policy:
  // spec check fails spec-missing/spec-inactive-dir in that state, so the pin gate must too.
  const emptySuiteDir = path.join(TEMP_DIR, 'pin-check-empty-suite');
  ensureSpecProject(emptySuiteDir);
  writePlanFile(emptySuiteDir, 'orphan-plan.md', '# Orphan\n\n## Tasks\n- [ ] Task 1: do work\n');
  writeConfig(emptySuiteDir, 'workflow:\n  spec_policy: required\n');
  const emptySuiteRequired = await checkPlanSpecPins(emptySuiteDir, '.ai-factory/plans/orphan-plan.md');
  assert.equal(emptySuiteRequired.status, 'fail', 'pin --check must fail under required when no active specs exist');
  assert.equal(emptySuiteRequired.issues[0]?.state, 'missing-context');
  writeConfig(emptySuiteDir, 'workflow:\n  spec_policy: optional\n');
  const emptySuiteOptional = await checkPlanSpecPins(emptySuiteDir, '.ai-factory/plans/orphan-plan.md');
  assert.equal(emptySuiteOptional.status, 'pass', 'pin --check must stay lenient under optional with no specs');
  const emptySuiteStrict = await checkPlanSpecPins(emptySuiteDir, '.ai-factory/plans/orphan-plan.md', { strict: true });
  assert.equal(emptySuiteStrict.status, 'fail', 'pin --check --strict must fail when no specs exist to pin');

  // Pin m1-plan.md via CLI from a subdirectory (.ai-factory/plans)
  const subdirPinOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', 'm1-plan.md', '--json',
  ], { cwd: path.join(auditFixDir, '.ai-factory/plans'), encoding: 'utf8' }));
  assert.equal(subdirPinOut.status, 'ok');
  assert.equal(subdirPinOut.planFile, '.ai-factory/plans/m1-plan.md');

  // Running spec check and spec pin --check from a subdirectory resolves enclosing project root
  const subdirCheckOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'check', '--strict', '--json',
  ], { cwd: path.join(auditFixDir, '.ai-factory/plans'), encoding: 'utf8' }));
  assert.equal(subdirCheckOut.status, 'pass', `spec check from subdirectory must pass: ${JSON.stringify(subdirCheckOut)}`);
  const subdirPinCheckOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'pin', '--check', '--all-plans', '--json',
  ], { cwd: path.join(auditFixDir, '.ai-factory/plans'), encoding: 'utf8' }));
  assert.equal(subdirPinCheckOut.status, 'pass');

  // --- from 05-comprehensive-audit-fixes.mjs:460 ---
  // 32. Post-review regressions:
  //     (a) resolveSpecInputPath canonicalizes cwd/parent relative to projectRoot (including symlinks/junctions when supported)
  //     (b) pinPlanSpecContext warns spec-scope-leak even when --specs omits 00-overview.md
  //     (c) checkSpecs resolves spec-scope-leak file & line inside ultra phase files
  //     (d) pre-first-H2 <!-- aif:section:tasks --> marker in scanPositivePlanContent
  const review3Dir = path.join(TEMP_DIR, 'review3-regressions');
  ensureSpecsDir(review3Dir);
  fs.mkdirSync(path.join(review3Dir, '.ai-factory/plans/ultra-leak'), { recursive: true });
  writeRoadmap(review3Dir, '- [ ] **M1** — Core\n');
  writeSpecFile(review3Dir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | Deferred | \`[Backlog]\` | \`SPEC-CORE-REQ-002\` | — | Backlog |
`);
  writeSpecFile(review3Dir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: THE SYSTEM SHALL log in.
- \`SPEC-CORE-REQ-002\` [Backlog]: THE SYSTEM SHALL defer this behavior.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  fs.writeFileSync(
    path.join(review3Dir, '.ai-factory/plans/scoped-pin.md'),
    '# Scoped Plan\n\n<!-- aif:section:tasks -->\n\n## Custom Worklist\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-AC-001, and SPEC-CORE-CAP-002\n',
  );
  fs.writeFileSync(
    path.join(review3Dir, '.ai-factory/plans/ultra-leak/index.md'),
    '<!-- aif:plan-mode:ultra -->\n# Ultra Leak\n\n## Phase Index\n1. [Phase 1](phase-01.md) — Core\n2. [Phase 2](phase-02.md) — Follow-up\n',
  );
  fs.writeFileSync(
    path.join(review3Dir, '.ai-factory/plans/ultra-leak/phase-01.md'),
    '# Phase 1\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001 and SPEC-CORE-AC-001\n  - Do not implement SPEC-CORE-CAP-002\n',
  );
  fs.writeFileSync(
    path.join(review3Dir, '.ai-factory/plans/ultra-leak/phase-02.md'),
    '# Phase 2\n\n## Tasks\n- [ ] Work SPEC-CORE-CAP-002\n',
  );

  // --- from 05-comprehensive-audit-fixes.mjs:792 ---
  // (n) spec pin --check reports line numbers in JSON and text output
  const pinLineDir = path.join(TEMP_DIR, 'pin-check-line');
  ensureSpecProject(pinLineDir);
  writeSpecFile(pinLineDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|
| 1 | \`CORE\` | [01-core.md](01-core.md) | Core | — | accepted |

<!--
comment before scope-register
-->
<!-- aif:section:scope-register -->
## Custom Scope Heading
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | TBD |
`);
  writeSpecFile(pinLineDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: THE SYSTEM SHALL log in.

## Custom Ext <!-- aif:section:extensions -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract |
|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — |

## ACs <!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |

## Open Questions <!-- aif:section:open-questions -->
- None

## Changelog <!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial core context |
`);
  // Verify extractSectionsOutsideFences picked up comment-preceded scope-register and inline extensions/AC markers
  const commentSectionCheck = await checkSpecs(pinLineDir);
  assert.equal(commentSectionCheck.status, 'pass', `Spec with comment-preceded and inline section markers must pass: ${JSON.stringify(commentSectionCheck.findings)}`);

  fs.writeFileSync(
    path.join(pinLineDir, '.ai-factory/plans/stale-pin.md'),
    '# Stale Pin\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-core.md` (Version: 1.0.0, Status: accepted, SHA256: 0000000000000000000000000000000000000000000000000000000000000000)\n',
  );
  const pinLineCheck = await checkPlanSpecPins(pinLineDir, '.ai-factory/plans/stale-pin.md');
  assert.equal(pinLineCheck.status, 'fail');
  assert.equal(pinLineCheck.issues[0]?.line, 5, `Expected SpecPinCheckIssue line 5, got ${pinLineCheck.issues[0]?.line}`);
  const pinLineCliText = await runSpecCliInProcess(pinLineDir, ['pin', '--check', '.ai-factory/plans/stale-pin.md']);
  assert.equal(pinLineCliText.status, 1);
  assert.ok(
    pinLineCliText.stdout.includes('.ai-factory/plans/stale-pin.md:5'),
    `spec pin --check text output must include file:line, got:\n${pinLineCliText.stdout}`,
  );
  const pinLineJsonRes = await runSpecCliInProcess(pinLineDir, ['pin', '--check', '.ai-factory/plans/stale-pin.md', '--json']);
  assertMatchesSchema(JSON.parse(pinLineJsonRes.stdout), reportSchema.$defs.SpecPinCheckReport, reportSchema.$defs, 'SpecPinCheckReport.line');

  // --- from 07-review-audit-regressions.mjs:2729 ---
  // 55. A pinned spec whose depends_on id resolves nowhere is a pin-check failure.
  const danglingDepDir = path.join(TEMP_DIR, 'dangling-dependency-pin');
  ensureSpecProject(danglingDepDir);
  writeOverview(danglingDepDir);
  writeContext(danglingDepDir, '01-auth.md', 'spec-auth', ['spec-ghost']);
  const danglingPlanRel = '.ai-factory/plans/dangling-plan.md';
  writePlanFile(danglingDepDir, 'dangling-plan.md', `# Dangling Plan

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)

## Tasks
- [ ] Task 1
`);
  const danglingReport = await checkPlanSpecPins(danglingDepDir, danglingPlanRel);
  assert.ok(
    danglingReport.issues.some(issue => issue.state === 'dependency-pin-missing' && /spec-ghost/.test(issue.message)),
    `A depends_on id that resolves to no spec must fail the pin check: ${JSON.stringify(danglingReport.issues)}`,
  );

  // --- from 07-review-audit-regressions.mjs:2750 ---
  // 56. Equivalent semver spellings (`1.2` vs `1.2.0`) are not version-stale.
  assert.equal(
    evaluatePlanSpecPinRef(pinRef('1.2'), { sha256: 'a'.repeat(64), version: '1.2.0', status: 'accepted' }).isVersionStale,
    false,
    'A version written with missing trailing components must not be version-stale',
  );

  // --- from 07-review-audit-regressions.mjs:2888 ---
  // 61. pin --check reports pin-like lines preserved outside the `Specs:` region as advisory
  // `unverified-pin` (WARN) without failing the gate.
  const unverifiedDir = path.join(TEMP_DIR, 'pin-unverified-line');
  ensureSpecProject(unverifiedDir);
  writeOverview(unverifiedDir);
  writeContext(unverifiedDir, '01-auth.md', 'spec-auth');
  const unverifiedPlanRel = '.ai-factory/plans/unverified-plan.md';
  writePlanFile(unverifiedDir, 'unverified-plan.md', '# Unverified Plan\n\n## Spec Context\nSpecs:\n\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(unverifiedDir, unverifiedPlanRel);
  const unverifiedPlanPath = path.join(unverifiedDir, unverifiedPlanRel);
  const unverifiedPlan = fs.readFileSync(unverifiedPlanPath, 'utf8').replace(
    /## Spec Context\n/,
    '## Spec Context\n- `.ai-factory/specs/01-auth.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  fs.writeFileSync(unverifiedPlanPath, unverifiedPlan);
  const unverifiedCheck = await checkPlanSpecPins(unverifiedDir, unverifiedPlanRel);
  assert.ok(
    unverifiedCheck.issues.some(issue => issue.state === 'unverified-pin' && issue.line !== undefined),
    `A pin-like line outside the Specs: region must be reported as unverified-pin, got: ${JSON.stringify(unverifiedCheck.issues)}`,
  );
  assert.equal(
    unverifiedCheck.status,
    'pass',
    'unverified-pin is advisory and must not fail the pin gate',
  );

  // --- from 07-review-audit-regressions.mjs:2975 ---
  // 67. checkSpecs catches bare unpinned refs and keeps per-plan external spec resolution isolated.
  const isolatedExtDir = path.join(TEMP_DIR, 'isolated-ext-plans');
  ensureSpecProject(isolatedExtDir);
  writeOverview(isolatedExtDir, `---\nid: spec-ov\ntype: spec\nstatus: accepted\nversion: 1.0.0\n---\n<!-- aif:spec-mode:modular -->\n# Overview\n## Bounded Contexts Map\n<!-- aif:section:contexts-map -->\n| Context | Spec File | Status |\n|---|---|---|\n| auth | 01-auth.md | accepted |\n`);
  writeContext(isolatedExtDir, '01-auth.md', 'spec-auth');
  fs.mkdirSync(path.join(isolatedExtDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(isolatedExtDir, 'docs', 'ext.md'), `---\nid: spec-ext\ntype: spec\nstatus: accepted\nversion: 1.0.0\ndepends_on: [missing-dep]\n---\n<!-- aif:spec-mode:modular -->\n# Ext\n`);
  writePlanFile(isolatedExtDir, 'bare-ref.md', `# Bare Ref\n\n## Spec Context\n- \`.ai-factory/specs/01-auth.md\`\n`);
  writePlanFile(isolatedExtDir, 'ext-a.md', `# Ext A\n\n## Spec Context\nSpecs:\n- \`docs/ext.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'0'.repeat(64)}, Norm: v1)\n`);
  writePlanFile(isolatedExtDir, 'ext-b.md', `# Ext B\n\n## Spec Context\nSpecs:\n- \`docs/ext.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'0'.repeat(64)}, Norm: v1)\n`);
  const isolatedCheck = await checkSpecs(isolatedExtDir);
  assert.ok(
    isolatedCheck.findings.some(f => f.file === '.ai-factory/plans/bare-ref.md' && f.code === 'spec-unpinned'),
    `checkSpecs must flag bare unpinned spec ref like pin --check: ${JSON.stringify(isolatedCheck.findings)}`,
  );
  assert.equal(
    isolatedCheck.findings.filter(f => f.file === '.ai-factory/plans/ext-a.md' && f.message.includes('depends_on')).length,
    1,
    'First plan pinning external spec must report unresolved depends_on',
  );
  assert.equal(
    isolatedCheck.findings.filter(f => f.file === '.ai-factory/plans/ext-b.md' && f.message.includes('depends_on')).length,
    1,
    'Second plan pinning the same external spec must not skip unresolved depends_on via shared cache',
  );
  const isolatedGate = evaluateSpecCheckGate(isolatedCheck, { strict: false, failOn: [] });
  assert.equal(isolatedGate.exitCode, 0, 'Warn-only check report passes non-strict gate');
  assert.equal(
    evaluateSpecCheckGate(isolatedCheck, { strict: true, failOn: [] }).exitCode,
    1,
    'Strict gate fails when warnings are present',
  );

  // --- from 07b-app-context-and-lifecycle.mjs:232 ---
  // 68b. External spec pins in active plans must still report drift/superseded/draft and
  // populate report.plans when paths.specs does not exist yet.
  const externalOnlyDir = path.join(TEMP_DIR, 'external-only-plan-drift');
  ensureSpecProject(externalOnlyDir);
  fs.rmSync(path.join(externalOnlyDir, '.ai-factory/specs'), { recursive: true, force: true });
  fs.mkdirSync(path.join(externalOnlyDir, 'docs'), { recursive: true });
  const extSpecPath = path.join(externalOnlyDir, 'docs/ext-spec.md');
  fs.writeFileSync(extSpecPath, `---
id: spec-ext
type: spec
status: accepted
version: 1.0.0
owners: [core]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-EXT-REQ-001\` [MVP]: THE SYSTEM SHALL support v1.
`);
  writePlanFile(externalOnlyDir, 'ext-plan.md', '# Ext\n\n## Tasks\n- [ ] `SPEC-EXT-REQ-001`\n');
  await pinPlanSpecContext(externalOnlyDir, '.ai-factory/plans/ext-plan.md', { specs: ['docs/ext-spec.md'] });
  fs.writeFileSync(extSpecPath, `---
id: spec-ext
type: spec
status: accepted
version: 1.0.1
owners: [core]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-EXT-REQ-001\` [MVP]: THE SYSTEM SHALL support v2.
`);
  const extDriftReport = await checkSpecs(externalOnlyDir);
  assert.ok(
    extDriftReport.findings.some(f => f.code === 'spec-drift' && f.file?.endsWith('ext-plan.md')),
    `External spec pin drift must be reported even when paths.specs is absent: ${JSON.stringify(extDriftReport.findings)}`,
  );
  assert.equal(extDriftReport.plans[0]?.state, 'drift');

  // External draft / superseded status must also be diagnosed without paths.specs.
  fs.writeFileSync(extSpecPath, `---
id: spec-ext
type: spec
status: draft
version: 1.0.1
owners: [core]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-EXT-REQ-001\` [MVP]: THE SYSTEM SHALL support v2.
`);
  await pinPlanSpecContext(externalOnlyDir, '.ai-factory/plans/ext-plan.md', { specs: ['docs/ext-spec.md'] });
  fs.writeFileSync(path.join(externalOnlyDir, '.ai-factory/config.yaml'), 'workflow:\n  spec_policy: required\n');
  const extDraftReport = await checkSpecs(externalOnlyDir);
  assert.ok(
    extDraftReport.findings.some(f => f.code === 'spec-draft' && f.level === 'fail' && f.file?.endsWith('ext-plan.md')),
    `External draft pin under required must fail even without paths.specs: ${JSON.stringify(extDraftReport.findings)}`,
  );
  assert.equal(extDraftReport.plans[0]?.state, 'draft');

  fs.writeFileSync(extSpecPath, `---
id: spec-ext
type: spec
status: superseded
version: 1.0.1
owners: [core]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-EXT-REQ-001\` [MVP]: THE SYSTEM SHALL support v2.
`);
  const extSupersededReport = await checkSpecs(externalOnlyDir);
  assert.ok(
    extSupersededReport.findings.some(f => f.code === 'spec-superseded' && f.file?.endsWith('ext-plan.md')),
    `External superseded pin must be reported even without paths.specs: ${JSON.stringify(extSupersededReport.findings)}`,
  );
  assert.equal(extSupersededReport.plans[0]?.state, 'superseded');

  Object.assign(shared, { auditFixDir, isolatedExtDir, pinLineDir, review3Dir, unverifiedDir, unverifiedPlanRel });
}
