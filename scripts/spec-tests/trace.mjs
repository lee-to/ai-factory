// Covers: spec trace and traceSpecs
// Moved from: 03-review-regressions, 04-audit-fixes-and-impact, 05-comprehensive-audit-fixes, 06-scope-and-metadata-checks, 08-audit-and-review-fixes

export async function runTrace(ctx, shared = {}) {
  const { TEMP_DIR, assert, checkSpecs, cliPath, computeSpecHash, ensureSpecProject, ensureSpecsDir, execFileSync, extractDeclaredSpecIds, fs, isActiveSpecContent, parseSpecFrontmatter, path, pinPlanSpecContext, read, runSpecCliInProcess, traceSpecs, writeConfig, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { auditFixDir } = shared;

  // --- from 03-review-regressions.mjs:722 ---
  // 20. Numbered phase task heading (## 1. Task: ...) and shared context-prefixed NFR (SPEC-BILLING-NFR-*)
  const ctxNfrDir = path.join(TEMP_DIR, 'ctx-nfr-heading-trace');
  ensureSpecsDir(ctxNfrDir);
  fs.mkdirSync(path.join(ctxNfrDir, '.ai-factory/plans/u1'), { recursive: true });
  writeSpecFile(ctxNfrDir, '00-overview.md', `---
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
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Charge | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, SPEC-BILLING-NFR-001\` | — | M1 |
| \`SPEC-BILLING-CAP-002\` | \`BILLING\` | Refund | \`[MVP]\` | \`SPEC-BILLING-REQ-002, SPEC-BILLING-AC-002, SPEC-BILLING-NFR-001\` | — | M2 |
`);
  writeSpecFile(ctxNfrDir, '01-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: Charge rule.
- \`SPEC-BILLING-REQ-002\` [MVP]: Refund rule.
- \`SPEC-BILLING-NFR-001\` [MVP]: Idempotency rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-BILLING-AC-002\` | \`SPEC-BILLING-REQ-002\` | \`Positive\` | **Given** x **When** y **Then** z | \`unit\` |
`);
  writePlanFile(ctxNfrDir, 'u1/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Numbered Phase Heading
## Phase Index
1. [Phase 1](phase-01.md) — Task 1
`);
  writePlanFile(ctxNfrDir, 'u1/phase-01.md', `## 1. Task: Implement charge
Covers SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, and SPEC-BILLING-NFR-001 without checkboxes.
`);
  const ctxNfrTrace = await traceSpecs(ctxNfrDir);
  assert.equal(
    ctxNfrTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage,
    'covered',
    'Numbered phase task heading (## 1. Task: ...) must count toward MVP coverage',
  );
  assert.equal(
    ctxNfrTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-002')?.coverage,
    'partial',
    'Shared context-prefixed SPEC-BILLING-NFR-001 must not mark unimplemented CAP-002 as covered',
  );

  // Numbered skipped checklist headings (## 5. Out of Scope, ## 6. Definition of Done) and numbered ## 1. Phase Index
  writeSpecFile(ctxNfrDir, '00-overview.md', `${fs.readFileSync(path.join(ctxNfrDir, '.ai-factory/specs/00-overview.md'), 'utf8')}| \`SPEC-BILLING-CAP-003\` | \`BILLING\` | Crypto | \`[Backlog]\` | — | — | Backlog |\n`);
  writePlanFile(ctxNfrDir, 'u1/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Numbered Phase Heading
## 1. Phase Index
1. [Phase 1](phase-01.md) — Task 1

## 5. Out of Scope
- [ ] Confirm SPEC-BILLING-CAP-003 is absent

## 6. Definition of Done
- [ ] Verify SPEC-BILLING-CAP-003 stays excluded
`);
  writePlanFile(ctxNfrDir, 'u1/phase-01.md', `## 1. Task: Implement charge
Covers SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, and SPEC-BILLING-NFR-001 without checkboxes.

## 2. Definition of Done
- [ ] Confirm SPEC-BILLING-CAP-003 is absent
`);
  const numberedSkipTrace = await traceSpecs(ctxNfrDir);
  assert.equal(
    numberedSkipTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage,
    'covered',
    'Numbered ## 1. Phase Index must still link phase-01.md for MVP coverage',
  );
  assert.equal(
    numberedSkipTrace.summary.leaked,
    0,
    'Checklists under numbered ## 5. Out of Scope / ## 6. Definition of Done must not trigger leaked',
  );

  // --- from 04-audit-fixes-and-impact.mjs:4 ---
  const roadmapEntrypoint = read('skills/aif-roadmap/SKILL.md');

  const singularPlanDir = path.join(TEMP_DIR, 'singular-task-plan-trace');
  ensureSpecProject(singularPlanDir);
  writeSpecFile(singularPlanDir, '00-overview.md', `---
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
| \`SPEC-SING-CAP-001\` | \`SING\` | Singular | \`[MVP]\` | \`SPEC-SING-REQ-001, SPEC-SING-AC-001\` | — | M1 |
`);
  writeSpecFile(singularPlanDir, '01-sing.md', `---
id: spec-sing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-SING-REQ-001\` [MVP]: Rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-SING-AC-001\` | \`SPEC-SING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writePlanFile(singularPlanDir, 'single-task.md', `# Singular Plan

## Task 1: Implement SPEC-SING-REQ-001
- Prose bullet mentioning SPEC-SING-AC-001.
`);
  const singularTrace = await traceSpecs(singularPlanDir);
  assert.equal(singularTrace.summary.mvpCovered, 1, 'Single-file plan with singular ## Task 1: heading must trace MVP coverage');

  // --- from 04-audit-fixes-and-impact.mjs:102 ---
  // 26. P1 Audit Fixes: multi-REQ/multi-AC trace completeness, missing CAP ID reporting, fail-closed config/spec_policy,
  //     active spec 4-case & inline/BOM/changelog hash hardening, pin depends_on & atomic write, and skill rule consistency.
  const implementCtxDoc = read('skills/aif-implement/references/IMPLEMENT-CONTEXT.md');
  assert.ok(
    implementCtxDoc.includes('is_active_spec') && !implementCtxDoc.includes('marked <!-- aif:spec-mode:modular --> or type: spec'),
    'IMPLEMENT-CONTEXT.md must require both modular marker and type: spec (not OR)',
  );
  assert.ok(
    roadmapEntrypoint.includes('do not satisfy `is_active_spec`'),
    'aif-roadmap SKILL.md Legacy Safety Check must protect partially marked files that fail is_active_spec',
  );

  // Active spec 4-case matrix + inline code marker + BOM
  const validSpecDoc = `---
id: spec-matrix
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

## 1. Requirements
- \`SPEC-MAT-REQ-001\` [MVP]: Supports inline marker \`<!-- aif:spec-mode:modular -->\` and tag \`<!-- aif:section:changelog -->\`.
`;
  const markerOnlyDoc = `<!-- aif:spec-mode:modular -->\n\n# Marker Only\n`;
  const frontmatterOnlyDoc = `---\nid: spec-fm-only\ntype: spec\nstatus: accepted\nversion: 1.0.0\n---\n\n# Frontmatter Only\n`;
  const duplicateMarkerDoc = `${validSpecDoc}\n<!-- aif:spec-mode:modular -->\n`;
  assert.equal(isActiveSpecContent(markerOnlyDoc), false, 'Marker-only file must not be active');
  assert.equal(isActiveSpecContent(frontmatterOnlyDoc), false, 'Frontmatter-only file without marker must not be active');
  assert.equal(isActiveSpecContent(duplicateMarkerDoc), false, 'Duplicate marker outside fences must not be active');
  assert.equal(isActiveSpecContent(validSpecDoc), true, 'Valid spec with inline-code marker mention must remain active');
  assert.equal(isActiveSpecContent(`\uFEFF${validSpecDoc}`), true, 'UTF-8 BOM must not deactivate a valid spec');
  assert.ok(parseSpecFrontmatter(`\uFEFF${validSpecDoc}`)?.id === 'spec-matrix', 'UTF-8 BOM must not break frontmatter parsing');
  assert.equal(
    computeSpecHash(`\uFEFF${validSpecDoc}`),
    computeSpecHash(validSpecDoc),
    'UTF-8 BOM must not change normalized spec SHA-256',
  );
  const modifiedNormativeWithInlineTag = validSpecDoc.replace('Supports inline marker', 'Updated normative text');
  assert.notEqual(
    computeSpecHash(validSpecDoc),
    computeSpecHash(modifiedNormativeWithInlineTag),
    'Inline backtick `<!-- aif:section:changelog -->` must not exclude normative section from SHA-256',
  );

  // Invalid workflow.spec_policy (typo, wrong type, empty) and malformed YAML must fail closed
  const badPolicyDir = path.join(TEMP_DIR, 'bad-spec-policy');
  fs.mkdirSync(path.join(badPolicyDir, '.ai-factory'), { recursive: true });
  for (const [label, policyYaml] of [
    ['typo', 'workflow:\n  spec_policy: requierd\n'],
    ['wrong type', 'workflow:\n  spec_policy: 123\n'],
    ['empty string', 'workflow:\n  spec_policy: ""\n'],
    ['null', 'workflow:\n  spec_policy:\n'],
  ]) {
    writeConfig(badPolicyDir, policyYaml);
    await assert.rejects(
      checkSpecs(badPolicyDir),
      /Invalid "\.ai-factory\/config\.yaml":.*spec_policy/,
      `checkSpecs must fail closed on invalid workflow.spec_policy (${label})`,
    );
  }
  writeConfig(badPolicyDir, 'workflow:\n  spec_policy: [unclosed\n');
  await assert.rejects(
    checkSpecs(badPolicyDir),
    /Failed to parse "\.ai-factory\/config\.yaml"/,
    'checkSpecs must fail closed on malformed config.yaml',
  );

  // Multi-REQ / multi-AC partial coverage, missing CAP ID detection, changelog trailing-content check, and pin depends_on failure
  const completenessDir = path.join(TEMP_DIR, 'trace-completeness-audit');
  ensureSpecProject(completenessDir);
  writeRoadmap(completenessDir, '- [ ] **M1** — Core\n');
  writeSpecFile(completenessDir, '00-overview.md', `---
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
| \`SPEC-AUD-CAP-001\` | \`AUD\` | Full CRUD | \`[MVP]\` | \`SPEC-AUD-REQ-001, SPEC-AUD-REQ-002, SPEC-AUD-REQ-003, SPEC-AUD-REQ-004, SPEC-AUD-AC-001, SPEC-AUD-AC-002, SPEC-AUD-AC-003\` | — | M1 |
|  | \`AUD\` | Missing Cap | \`[MVP]\` | \`SPEC-AUD-REQ-001, SPEC-AUD-AC-001\` | — | M1 |
`);
  writeSpecFile(completenessDir, '01-aud.md', `---
id: spec-aud
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 6. Requirements
- \`SPEC-AUD-REQ-001\` [MVP]: Create.
- \`SPEC-AUD-REQ-002\` [MVP]: Update.
- \`SPEC-AUD-REQ-003\` [MVP]: Delete.
- \`SPEC-AUD-REQ-004\` [MVP]: Restore.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUD-AC-001\` | \`SPEC-AUD-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUD-AC-002\` | \`SPEC-AUD-REQ-002\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUD-AC-003\` | \`SPEC-AUD-REQ-003\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writePlanFile(completenessDir, 'crud-plan.md', `# CRUD Plan

## Tasks
- [ ] Task 1: Implement SPEC-AUD-REQ-001, SPEC-AUD-REQ-002, SPEC-AUD-REQ-003, SPEC-AUD-REQ-004 and verify SPEC-AUD-AC-001
`);

  const oneOfThreeAcTrace = await traceSpecs(completenessDir);
  const audCapPartial = oneOfThreeAcTrace.capabilities.find(c => c.capId === 'SPEC-AUD-CAP-001');
  assert.equal(audCapPartial?.coverage, 'partial', 'Capability with 3 ACs and only 1 AC in plan must be partial');
  assert.deepEqual(audCapPartial?.missingAcs, ['SPEC-AUD-AC-002', 'SPEC-AUD-AC-003']);
  assert.equal(
    oneOfThreeAcTrace.capabilities.some(c => c.capId === '(missing)' && c.coverage === 'unknown'),
    true,
    'Scope row with missing Cap ID must appear in trace with coverage: unknown instead of disappearing',
  );
  const strictMissingCapTrace = await traceSpecs(completenessDir, undefined, { strict: true });
  assert.equal(strictMissingCapTrace.status, 'fail', 'trace --strict must fail when Scope Register has missing Cap ID');

  const missingCapCheck = await checkSpecs(completenessDir);
  assert.ok(
    missingCapCheck.findings.some(f => f.code === 'spec-malformed-table' && f.level === 'fail'),
    'checkSpecs must fail when Scope Register row is missing Cap ID',
  );

  // Fix missing Cap ID row and add trailing non-changelog content after Spec Changelog to verify detection
  writeSpecFile(completenessDir, '00-overview.md', `---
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
| \`SPEC-AUD-CAP-001\` | \`AUD\` | Full CRUD | \`[MVP]\` | \`SPEC-AUD-REQ-001, SPEC-AUD-REQ-002, SPEC-AUD-REQ-003, SPEC-AUD-REQ-004, SPEC-AUD-AC-001, SPEC-AUD-AC-002, SPEC-AUD-AC-003\` | — | M1 |

## 7. Spec Changelog <!-- aif:section:changelog -->
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes | Affected Downstream Artifacts |
|---|---|---|---|---|
| 1.0.0 | 2026-12-06 | init | Initial | \`—\` |

Unexpected normative prose after changelog table.
`);
  const changelogTailCheck = await checkSpecs(completenessDir);
  assert.ok(
    changelogTailCheck.findings.some(f => f.code === 'spec-changelog-unexpected-content' && f.level === 'fail'),
    'checkSpecs must reject unexpected content inside/after Spec Changelog',
  );

  // Covering only 1 of 4 REQs without the rest must stay partial with missingReqs populated
  writePlanFile(completenessDir, 'crud-plan.md', `# CRUD Plan

## Tasks
- [ ] Task 1: Implement SPEC-AUD-REQ-001
`);
  const oneOfFourReqTrace = await traceSpecs(completenessDir);
  const audCapReqPartial = oneOfFourReqTrace.capabilities.find(c => c.capId === 'SPEC-AUD-CAP-001');
  assert.equal(audCapReqPartial?.coverage, 'partial', 'Capability with 4 REQs and only 1 REQ in plan must be partial');
  assert.deepEqual(audCapReqPartial?.missingReqs, ['SPEC-AUD-REQ-002', 'SPEC-AUD-REQ-003', 'SPEC-AUD-REQ-004']);

  // Covering all 4 REQs and all 3 ACs transitions capability to covered
  writePlanFile(completenessDir, 'crud-plan.md', `# CRUD Plan

## Tasks
- [ ] Task 1: Implement SPEC-AUD-REQ-001, SPEC-AUD-REQ-002, SPEC-AUD-REQ-003, SPEC-AUD-REQ-004
- [ ] Task 2: Verify SPEC-AUD-AC-001, SPEC-AUD-AC-002, SPEC-AUD-AC-003
`);
  const fullAudTrace = await traceSpecs(completenessDir);
  assert.equal(fullAudTrace.capabilities.find(c => c.capId === 'SPEC-AUD-CAP-001')?.coverage, 'covered');

  // pinPlanSpecContext must fail on unresolved depends_on and leave no temp files after atomic write
  await pinPlanSpecContext(completenessDir, '.ai-factory/plans/crud-plan.md');
  const planDirEntries = fs.readdirSync(path.join(completenessDir, '.ai-factory/plans'));
  assert.ok(
    !planDirEntries.some(name => name.includes('.tmp-')),
    `Atomic spec pin must not leave temp files behind: ${planDirEntries.join(', ')}`,
  );

  writeSpecFile(completenessDir, '02-broken-dep.md', `---
id: spec-broken-dep
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-nonexistent]
---
<!-- aif:spec-mode:modular -->
# Broken Dep
`);
  await assert.rejects(
    pinPlanSpecContext(completenessDir, '.ai-factory/plans/crud-plan.md', { specs: ['.ai-factory/specs/02-broken-dep.md'] }),
    /was not found among active specifications/,
    'pinPlanSpecContext must fail on unresolved depends_on target',
  );

  // --- from 05-comprehensive-audit-fixes.mjs:217 ---
  // (c) spec trace --milestone M1 --strict & --planned-only --strict pass even while M2 is unplanned
  const fullTraceUnplanned = await traceSpecs(auditFixDir, undefined, { strict: true });
  assert.equal(fullTraceUnplanned.status, 'fail', 'Full trace --strict without milestone filter fails while M2 is unplanned');
  assert.equal(fullTraceUnplanned.summary.mvpUnplanned, 1);

  const fullTraceText = execFileSync(process.execPath, [
    cliPath, 'spec', 'trace',
  ], { cwd: auditFixDir, encoding: 'utf8' });
  assert.ok(fullTraceText.includes('mvpUnplanned=1'), `spec trace text summary must include mvpUnplanned=1, got:\n${fullTraceText}`);

  const m1TraceOut = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'trace', '--milestone', 'M1', '--strict', '--json',
  ], { cwd: auditFixDir, encoding: 'utf8' }));
  assert.equal(m1TraceOut.status, 'pass', 'spec trace --milestone M1 --strict must pass when M1 is covered');
  assert.equal(m1TraceOut.capabilities.filter(c => c.targetMilestone === 'M1').length, 1);

  // `M1 (Core)` (code + parenthesized subtitle) must resolve to the `M1` milestone.
  const m1SubtitleTrace = JSON.parse(execFileSync(process.execPath, [
    cliPath, 'spec', 'trace', '--milestone', 'M1 (Core)', '--strict', '--json',
  ], { cwd: auditFixDir, encoding: 'utf8' }));
  assert.equal(m1SubtitleTrace.status, 'pass', 'spec trace --milestone "M1 (Core)" --strict must resolve the bare M1 milestone');
  assert.equal(m1SubtitleTrace.capabilities.filter(c => c.targetMilestone === 'M1').length, 1);

  const plannedOnlyTrace = await traceSpecs(auditFixDir, undefined, { strict: true, plannedOnly: true });
  assert.equal(plannedOnlyTrace.status, 'pass', 'spec trace --planned-only --strict must ignore unplanned M2 capability');
  const plannedOnlyNonStrictTrace = await traceSpecs(auditFixDir, undefined, { plannedOnly: true });
  assert.equal(plannedOnlyNonStrictTrace.status, 'pass', 'spec trace --planned-only must set status=pass and hasGaps=false');
  assert.equal(plannedOnlyNonStrictTrace.hasGaps, false);

  // --- from 05-comprehensive-audit-fixes.mjs:625 ---
  // (e) traceSpecs warns when --milestone filter matches no capabilities
  const unmatchedMilestoneTrace = await traceSpecs(auditFixDir, undefined, { milestones: ['M99'] });
  assert.equal(unmatchedMilestoneTrace.status, 'warn', 'traceSpecs must return warn status when --milestone matches 0 capabilities');
  assert.ok(
    unmatchedMilestoneTrace.warnings?.some(w => w.code === 'spec-trace-milestone-empty' && w.message.includes('M99')),
    `traceSpecs warnings must mention unmatched milestone M99, got: ${JSON.stringify(unmatchedMilestoneTrace.warnings)}`,
  );
  const unmatchedMilestoneRes = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99']);
  assert.equal(unmatchedMilestoneRes.status, 0);
  const unmatchedMilestoneText = unmatchedMilestoneRes.stdout;
  assert.ok(
    unmatchedMilestoneText.includes('WARN [spec-trace-milestone-empty]') && unmatchedMilestoneText.includes('M99'),
    `spec trace text output must print unmatched milestone warning, got:\n${unmatchedMilestoneText}`,
  );
  const unmatchedStrict = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99', '--strict']);
  assert.equal(
    unmatchedStrict.status,
    1,
    'spec trace --milestone M99 --strict must exit 1 so a mistyped milestone cannot silently pass CI',
  );
  const unmatchedStrictJson = await runSpecCliInProcess(auditFixDir, ['trace', '--milestone', 'M99', '--strict', '--json']);
  assert.equal(unmatchedStrictJson.status, 1);
  assert.equal(
    JSON.parse(unmatchedStrictJson.stdout).status,
    'fail',
    'spec trace --milestone M99 --strict --json must report status "fail" consistent with exit code 1',
  );

  // --- from 06-scope-and-metadata-checks.mjs:325 ---
  // (v) traceSpecs summary.byMilestone merges mixed-case milestone names (e.g. m1 and M1) case-insensitively
  const mixedCaseMsDir = path.join(TEMP_DIR, 'mixed-case-milestone');
  ensureSpecProject(mixedCaseMsDir);
  writeSpecFile(mixedCaseMsDir, '00-overview.md', `---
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
| \`SPEC-CORE-CAP-002\` | \`CORE\` | Logout | \`[MVP]\` | \`SPEC-CORE-REQ-002, SPEC-CORE-AC-002\` | — | m1 |
`);
  writeSpecFile(mixedCaseMsDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.
- \`SPEC-CORE-REQ-002\` [MVP]: Logout.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-CORE-AC-002\` | \`SPEC-CORE-REQ-002\` | \`Positive\` | **Given** d **When** e **Then** f | \`unit\` |
`);
  const mixedMsTrace = await traceSpecs(mixedCaseMsDir, undefined, { milestones: ['m1'] });
  assert.equal(mixedMsTrace.summary.byMilestone?.length, 1, `Expected 1 case-insensitive milestone bucket, got: ${JSON.stringify(mixedMsTrace.summary.byMilestone)}`);
  assert.equal(mixedMsTrace.summary.byMilestone?.[0]?.total, 2);

  // --- from 08-audit-and-review-fixes.mjs:176 ---
  // 6. Indented sub-bullets under out-of-section checkboxes must not count as taskAndPhaseTokens in traceSpecs
  //    and post-heading <!-- aif:section:phase-index --> / .MD links / end --> ## Tasks must work
  {
    const project = fs.mkdtempSync(path.join(TEMP_DIR, 'audit-fixes-plan-'));
    ensureSpecProject(project);
    writeConfig(project, 'workflow:\n  spec_policy: required\n');
    writeRoadmap(project, '# Roadmap\n\n## Milestones\n\n- [ ] **M1** - Core (Specs: `SPEC-AUTH-CAP-001`)\n');
    writeSpecFile(project, '00-overview.md', [
      '---',
      'id: spec-overview',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      'affects: [spec-auth]',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '',
      '# Overview',
      '',
      '## Bounded Contexts Map',
      '<!-- aif:section:contexts-map -->',
      '| # | Context ID | Spec File | Responsibility | Chosen Preset | Status |',
      '|---|---|---|---|---|---|',
      '| 01 | `AUTH` | [01-auth.md](01-auth.md) | Auth | Standard | `accepted` |',
      '',
      '## Master Scope Register',
      '<!-- aif:section:scope-register -->',
      '| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |',
      '|---|---|---|---|---|---|---|',
      '| `SPEC-AUTH-CAP-001` | `AUTH` | Login | `[MVP]` | `SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001` | `—` | M1 |',
      '',
    ].join('\n'));
    writeSpecFile(project, '01-auth.md', [
      '---',
      'id: spec-auth',
      'type: spec',
      'status: accepted',
      'owners: [team]',
      'version: 1.0.0',
      'updated: 2026-12-25',
      '---',
      '<!-- aif:spec-mode:modular -->',
      '',
      '# Auth',
      '',
      '## Layer 3 — Extensions',
      '<!-- aif:section:extensions -->',
      '| Cap ID | Item | Status | Linked Reqs | Extension Contract |',
      '|---|---|---|---|---|',
      '| `SPEC-AUTH-CAP-001` | Login | `[MVP]` | `SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001` | `—` |',
      '',
      '## Reference Data',
      '- `SPEC-AUTH-REQ-001`: WHEN a user submits credentials, THE SYSTEM SHALL create a session.',
      '',
      '## Acceptance Criteria',
      '<!-- aif:section:acceptance-criteria -->',
      '| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |',
      '|---|---|---|---|---|',
      '| `SPEC-AUTH-AC-001` | `SPEC-AUTH-REQ-001` | `Positive` | Given valid creds When login Then token issued | `unit` |',
      '',
      '## Open Questions',
      '<!-- aif:section:open-questions -->',
      '- None',
      '',
    ].join('\n'));

    // Also verify ## Reference Data was NOT treated as reference-only by extractDeclaredSpecIds
    assert.ok(
      extractDeclaredSpecIds(fs.readFileSync(path.join(project, '.ai-factory/specs/01-auth.md'), 'utf8'), false)
        .includes('SPEC-AUTH-REQ-001'),
      '## Reference Data must not be suppressed by isReferenceOnlySection',
    );

    const planPath = writePlanFile(project, 'auth.md', [
      '# Plan',
      '',
      '## Notes',
      '- [x] Checklist note outside Tasks',
      '  - Mentions SPEC-AUTH-CAP-001 SPEC-AUTH-REQ-001 SPEC-AUTH-AC-001',
      '',
      '<!-- comment --> ## Tasks',
      '- [ ] Placeholder task',
      '',
    ].join('\n'));
    await pinPlanSpecContext(project, planPath);

    const trace = await traceSpecs(project);
    const cap = trace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
    assert.ok(cap, 'CAP-001 must exist');
    assert.equal(
      cap.coverage,
      'partial',
      'indented sub-bullet under out-of-section checkbox in ## Notes must NOT mark SPEC-AUTH-CAP-001 covered',
    );
    assert.equal(cap.plans.length, 0, 'out-of-section checkbox sub-bullet must NOT attribute plan to capability');

    // Verify `end --> ## Tasks` heading recognition after closing multi-line comment
    writePlanFile(project, 'auth.md', [
      '# Plan',
      '',
      '<!-- multi',
      'end --> ## Tasks',
      '- [x] Implement SPEC-AUTH-CAP-001 SPEC-AUTH-REQ-001 SPEC-AUTH-AC-001',
      '',
    ].join('\n'));
    await pinPlanSpecContext(project, planPath);
    const traceAfter = await traceSpecs(project);
    assert.equal(
      traceAfter.capabilities[0].coverage,
      'covered',
      'heading following comment-closing --> on same line must open ## Tasks',
    );
  }

  // --- Single-rule supersede marker ([Superseded by SPEC-...]) must retire the old REQ ---
  // Protocol SPEC-UPDATE-AND-AUDIT §1.4 keeps the retired line with its ID plus the marker;
  // the CLI must classify it historical: no spec-orphan-requirement warn, no trace coverage gap.
  const supersedeDir = path.join(TEMP_DIR, 'single-rule-supersede');
  ensureSpecProject(supersedeDir);
  writeSpecFile(supersedeDir, '00-overview.md', `---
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
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Charge | \`[MVP]\` | \`SPEC-BILLING-REQ-002, SPEC-BILLING-AC-001\` | — | M1 |
`);
  writeSpecFile(supersedeDir, '01-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.1.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: THE SYSTEM SHALL charge the old way. [Superseded by SPEC-BILLING-REQ-002]
- \`SPEC-BILLING-REQ-002\` [MVP]: THE SYSTEM SHALL charge via the new payment rail.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-002\` | \`Positive\` | **Given** an order **When** checkout runs **Then** the new rail is charged | \`unit\` |
`);
  writePlanFile(supersedeDir, 'billing.md', `# Plan
## Tasks
- [ ] Implement SPEC-BILLING-REQ-002 and SPEC-BILLING-AC-001
`);
  const supersedeCheck = await checkSpecs(supersedeDir);
  assert.ok(
    !supersedeCheck.findings.some(f => f.id === 'SPEC-BILLING-REQ-001' && f.code === 'spec-orphan-requirement'),
    `Marker-retired REQ-001 must not warn spec-orphan-requirement: ${JSON.stringify(supersedeCheck.findings)}`,
  );
  assert.ok(
    !supersedeCheck.findings.some(f => f.code === 'spec-superseded-link' && f.id === 'SPEC-BILLING-AC-001'),
    'AC linking the replacement REQ must not report spec-superseded-link',
  );
  const supersedeTrace = await traceSpecs(supersedeDir, undefined, { strict: true });
  assert.equal(
    supersedeTrace.status,
    'pass',
    `trace --strict must pass with a marker-retired requirement: ${JSON.stringify({ findings: supersedeCheck.findings, trace: supersedeTrace })}`,
  );
  assert.equal(
    supersedeTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage,
    'covered',
    'CAP-001 must be covered through the replacement REQ-002/AC-001 only',
  );
  // Sanity: the retired ID is still declared (historical), so references to it resolve as superseded, not unknown.
  assert.ok(
    supersedeCheck.findings.every(f => f.code !== 'spec-broken-link' || f.id !== 'SPEC-BILLING-REQ-001'),
    'References to the marker-retired REQ must classify as superseded, not undeclared',
  );

  // --- Invalid supersede marker must NOT retire the requirement in the shared model ---
  // `[Superseded by SPEC-BILLING-REQ-999]` names an undeclared target: spec check fails
  // spec-invalid-supersedes and traceSpecs must keep REQ-001 active (coverage gap),
  // not silently treat it as historical.
  const invalidMarkerDir = path.join(TEMP_DIR, 'invalid-supersede-marker-trace');
  ensureSpecProject(invalidMarkerDir);
  writeSpecFile(invalidMarkerDir, '00-overview.md', `---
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
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Charge | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-REQ-002, SPEC-BILLING-AC-001\` | — | M1 |
`);
  writeSpecFile(invalidMarkerDir, '01-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.1.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: THE SYSTEM SHALL charge the old way. [Superseded by SPEC-BILLING-REQ-999]
- \`SPEC-BILLING-REQ-002\` [MVP]: THE SYSTEM SHALL charge via the new payment rail.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-002\` | \`Positive\` | **Given** an order **When** checkout runs **Then** the new rail is charged | \`unit\` |
`);
  writePlanFile(invalidMarkerDir, 'billing.md', `# Plan
## Tasks
- [ ] Implement SPEC-BILLING-REQ-002 and SPEC-BILLING-AC-001
`);
  const invalidMarkerCheck = await checkSpecs(invalidMarkerDir);
  assert.ok(
    invalidMarkerCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'SPEC-BILLING-REQ-001'),
    `Invalid marker target must fail spec check: ${JSON.stringify(invalidMarkerCheck.findings)}`,
  );
  const invalidMarkerTrace = await traceSpecs(invalidMarkerDir);
  assert.equal(
    invalidMarkerTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage,
    'partial',
    `Invalid marker must keep REQ-001 active so CAP-001 is only partially covered, got: ${JSON.stringify(invalidMarkerTrace.capabilities)}`,
  );

  Object.assign(shared, { ctxNfrDir, mixedCaseMsDir, singularPlanDir });
}
