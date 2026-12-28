// Covers: plan parsing: readPlanAndPhaseTokens, parsePlanSpecContext, scope leaks, negation, guardrails
// Moved from: 03-review-regressions, 05-comprehensive-audit-fixes, 06-scope-and-metadata-checks, 07-review-audit-regressions, 07b-app-context-and-lifecycle, 08-audit-and-review-fixes
import { extensionTable, pinRef } from './spec-test-fixtures.mjs';

export async function runPlanScan(ctx, shared = {}) {
  const { TEMP_DIR, assert, checkSpecs, computeSpecHash, countOpenQuestions, ensureSpecProject, ensureSpecsDir, extractDeclaredSpecIds, extractSectionsOutsideFences, fs, isActiveSpecContent, parsePlanSpecContext, path, pinPlanSpecContext, readPlanAndPhaseTokens, runSpecCliInProcess, traceSpecs, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { auditFixDir, bundleDir, changelogGuardDir, indexPath, isolatedExtDir, pinScopeDir, review3Dir } = shared;

  // --- from 03-review-regressions.mjs:7 ---
  //     (b) checklist items under ### Out of Scope, negative parent bullets, or ## Definition of Done must not leak
  const checklistLeakDir = path.join(TEMP_DIR, 'checklist-leak-fixture');
  ensureSpecsDir(checklistLeakDir);
  fs.mkdirSync(path.join(checklistLeakDir, '.ai-factory/plans/ultra-leak'), { recursive: true });
  writeSpecFile(checklistLeakDir, '00-overview.md', `---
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
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Core | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001, SPEC-APP-NFR-102\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | ExtHook | \`[Backlog + extension point]\` | \`SPEC-CORE-EXT-001, SPEC-CORE-AC-002, SPEC-APP-NFR-102\` | \`HookPort\` | Backlog |
| \`SPEC-CORE-CAP-003\` | \`CORE\` | Later | \`[Backlog]\` | — | — | Backlog |

## 6. Cross-Cutting NFRs
- \`SPEC-APP-NFR-102\` [MVP]: THE SYSTEM SHALL validate inputs.
`);
  writeSpecFile(checklistLeakDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: WHEN running, THE SYSTEM SHALL succeed.
- \`SPEC-CORE-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`HookPort\`.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-CORE-AC-002\` | \`SPEC-CORE-EXT-001\` | \`Extension-Contract\` | **Given** p **When** c **Then** ok | \`unit\` |
## 8. Open Questions
<!-- aif:section:open-questions -->
- None
`);
  // Also add a superseded context unlinked from 00-overview.md to verify checkSpecs skips superseded cross-checks
  writeSpecFile(checklistLeakDir, '02-retired.md', `---
id: spec-retired
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-core]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
${extensionTable(['\`SPEC-RETIRED-CAP-001\` | Retired | \`[MVP]\` | \`SPEC-RETIRED-REQ-001\` | — | Replaced'])}## 6. Requirements
- \`SPEC-RETIRED-REQ-001\` [MVP]: THE SYSTEM SHALL stop.
`);
  writeRoadmap(checklistLeakDir, '- [ ] **M1** — Core\n');
  writePlanFile(checklistLeakDir, 'ultra-leak/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Leak Guard Plan

## Phase Index
1. [Phase 1](phase-01.md) — Task 1

## Tasks
- [ ] Task 1: Implement SPEC-CORE-REQ-001 and SPEC-APP-NFR-102
- [ ] Do not implement:
  - [ ] SPEC-CORE-CAP-003

### Out of Scope
- [ ] Verify SPEC-CORE-CAP-003 remains disabled

## Definition of Done
- [ ] Confirm SPEC-CORE-CAP-003 is absent
`);
  writePlanFile(checklistLeakDir, 'ultra-leak/phase-01.md', `## Task 1: Core
Implements SPEC-CORE-REQ-001 and SPEC-APP-NFR-102.

### Out of Scope
- [ ] Keep SPEC-CORE-CAP-003 out of MVP
`);
  await pinPlanSpecContext(checklistLeakDir, '.ai-factory/plans/ultra-leak');
  // Clear Extension Points Reserved so CAP-002 should remain reserved despite shared SPEC-APP-NFR-102 in Task 1
  const ultraLeakIdx = path.join(checklistLeakDir, '.ai-factory/plans/ultra-leak/index.md');
  fs.writeFileSync(
    ultraLeakIdx,
    fs.readFileSync(ultraLeakIdx, 'utf8').replace(/Extension Points Reserved:[^\n]+/, 'Extension Points Reserved: —'),
  );
  const leakAndExtTrace = await traceSpecs(checklistLeakDir);
  assert.equal(leakAndExtTrace.summary.leaked, 0,
    'Checkboxes under ### Out of Scope, negative parent bullets, or ## Definition of Done must not trigger leaked');
  assert.equal(leakAndExtTrace.capabilities.find(c => c.capId === 'SPEC-CORE-CAP-002')?.coverage, 'reserved',
    'Shared SPEC-APP-NFR-102 must not mark [Backlog + extension point] capability as covered');

  const checkWithSupersededCtx = await checkSpecs(checklistLeakDir);
  assert.ok(
    !checkWithSupersededCtx.findings.some(f => f.file?.endsWith('02-retired.md') && (f.code === 'spec-unindexed-context' || f.code === 'spec-unknown-cap')),
    `checkSpecs must skip overview cross-checks on superseded context files, got: ${JSON.stringify(checkWithSupersededCtx.findings)}`,
  );

  // --- from 05-comprehensive-audit-fixes.mjs:320 ---
  // (c2) spec-scope-leak detected by checkSpecs (with accurate task line, skipping Deferred guardrail) and warned by pinPlanSpecContext
  const m1PlanPath = path.join(auditFixDir, '.ai-factory/plans/m1-plan.md');
  const m1CleanContent = fs.readFileSync(m1PlanPath, 'utf8');
  // In --dry-run mode, pinPlanSpecContext must evaluate nextContent rather than stale In-Scope Requirements on disk
  fs.writeFileSync(
    m1PlanPath,
    m1CleanContent.replace(/^In-Scope Requirements:.*$/m, 'In-Scope Requirements: SPEC-CORE-CAP-001, SPEC-CORE-CAP-003'),
  );
  const dryRunCleanPin = await pinPlanSpecContext(auditFixDir, '.ai-factory/plans/m1-plan.md', {
    contexts: ['core'],
    dryRun: true,
  });
  assert.ok(
    !dryRunCleanPin.warnings?.some(w => w.code === 'spec-scope-leak'),
    'pinPlanSpecContext --dry-run must evaluate nextContent instead of stale on-disk In-Scope Requirements',
  );
  fs.writeFileSync(m1PlanPath, `${m1CleanContent}\n- [ ] Leak SPEC-CORE-CAP-003\n`);
  const leakPinRes = await pinPlanSpecContext(auditFixDir, '.ai-factory/plans/m1-plan.md');
  assert.ok(
    leakPinRes.warnings?.some(w => w.code === 'spec-scope-leak'),
    'pinPlanSpecContext must warn spec-scope-leak when plan tasks reference Backlog/Out-of-Scope IDs',
  );
  const leakCheckRes = await checkSpecs(auditFixDir);
  const leakFinding = leakCheckRes.findings.find(f => f.code === 'spec-scope-leak' && f.level === 'fail');
  assert.ok(leakFinding, 'checkSpecs must fail with spec-scope-leak when plan tasks reference Backlog/Out-of-Scope IDs');
  const m1Lines = fs.readFileSync(m1PlanPath, 'utf8').split(/\r?\n/);
  const expectedLeakLine = m1Lines.findIndex(l => l.includes('- [ ] Leak SPEC-CORE-CAP-003')) + 1;
  assert.equal(
    leakFinding.line,
    expectedLeakLine,
    `spec-scope-leak line must point to task line ${expectedLeakLine} rather than Deferred (Backlog) guardrail`,
  );

  // --- from 05-comprehensive-audit-fixes.mjs:532 ---
  // (c) checkSpecs skips negative mention in phase-01.md and resolves exact phase-02.md file and line for spec-scope-leak
  const review3Check = await checkSpecs(review3Dir);
  const ultraPhaseLeak = review3Check.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/ultra-leak/phase-02.md',
  );
  assert.ok(ultraPhaseLeak, `checkSpecs must attribute ultra phase leak to phase-02.md: ${JSON.stringify(review3Check.findings)}`);
  assert.equal(ultraPhaseLeak.line, 4, 'ultra phase spec-scope-leak must point to line 4 in phase-02.md');
  assert.ok(
    !review3Check.findings.some(f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/ultra-leak/phase-01.md'),
    'Negative mention in phase-01.md must not trigger spec-scope-leak',
  );

  // Also verify multi-file ultra scope leak message notes additional matching phase files
  const ultraPhase01Path = path.join(review3Dir, '.ai-factory/plans/ultra-leak/phase-01.md');
  const ultraPhase01Orig = fs.readFileSync(ultraPhase01Path, 'utf8');
  fs.writeFileSync(ultraPhase01Path, `${ultraPhase01Orig}- [ ] Also implement SPEC-CORE-REQ-002\n`);
  const multiLeakCheck = await checkSpecs(review3Dir);
  const multiLeakFinding = multiLeakCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/ultra-leak/phase-01.md',
  );
  assert.ok(multiLeakFinding, 'Multi-file leak must resolve primary file to phase-01.md');
  assert.ok(
    multiLeakFinding.message.includes('.ai-factory/plans/ultra-leak/phase-02.md'),
    `Multi-file leak message must mention additional phase file phase-02.md, got: ${multiLeakFinding.message}`,
  );
  fs.writeFileSync(ultraPhase01Path, ultraPhase01Orig);

  // --- from 05-comprehensive-audit-fixes.mjs:653 ---
  // (f) Inline <!-- aif:section:tasks --> on H2 heading line works (and inline code backticks are ignored)
  const inlineTagPlanPath = path.join(review3Dir, '.ai-factory/plans/inline-tag.md');
  fs.writeFileSync(
    inlineTagPlanPath,
    '# Inline Tag Plan\n\n## Custom Heading `<!-- aif:section:tasks -->`\nPlain note SPEC-CORE-CAP-002\n\n## Active Work <!-- aif:section:tasks -->\nPlain bullet SPEC-CORE-CAP-002\n',
  );
  const inlineTagCheck = await checkSpecs(review3Dir);
  const inlineTagLeak = inlineTagCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/inline-tag.md',
  );
  assert.ok(inlineTagLeak, 'Inline <!-- aif:section:tasks --> on H2 heading must activate task scanning');
  assert.equal(
    inlineTagLeak.level,
    'fail',
    'spec-scope-leak stays fatal under spec_policy: optional (a scope violation is not policy-gated)',
  );
  assert.equal(
    inlineTagLeak.line,
    7,
    `Inline <!-- aif:section:tasks --> leak must point to line 7 (ignoring backticked marker on line 3), got line ${inlineTagLeak.line}`,
  );

  // --- from 05-comprehensive-audit-fixes.mjs:675 ---
  // (g) Out-of-section checklist sub-bullets inherit task state & detect scope leaks (while skipping negative mentions and unindented prose)
  const outOfSectionPlanPath = path.join(review3Dir, '.ai-factory/plans/out-of-section-checklist.md');
  fs.writeFileSync(
    outOfSectionPlanPath,
    '# Out-of-Section Checklist\n\n## Notes\n- [x] Verify SPEC-CORE-REQ-001\n  - Sub-item SPEC-CORE-CAP-002\n  - Do not implement SPEC-CORE-REQ-002\nUnindented prose SPEC-CORE-REQ-002\n',
  );
  const outOfSectionCheck = await checkSpecs(review3Dir);
  const outOfSectionLeak = outOfSectionCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/out-of-section-checklist.md',
  );
  assert.ok(outOfSectionLeak, 'Indented sub-bullet under out-of-section checklist must be scanned for spec-scope-leak');
  assert.equal(outOfSectionLeak.line, 5, `Out-of-section checklist sub-bullet leak must point to line 5, got ${outOfSectionLeak.line}`);
  assert.deepEqual(
    outOfSectionLeak.message.includes('SPEC-CORE-REQ-002'),
    false,
    `Negative mention and unindented prose under out-of-section checklist must not be flagged as leaks, got: ${outOfSectionLeak.message}`,
  );

  // --- from 05-comprehensive-audit-fixes.mjs:694 ---
  // (h) Pre-heading <!-- aif:section:tasks --> at end of ## Spec Context activates following custom H2 task section,
  //     spec check text output prints file:line, and spec trace markdown/mermaid emit warnings to stderr.
  const specCtxMarkerPlanPath = path.join(review3Dir, '.ai-factory/plans/spec-ctx-marker.md');
  fs.writeFileSync(
    specCtxMarkerPlanPath,
    '# Spec Context Marker Plan\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/01-core.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\nIn-Scope Requirements: SPEC-CORE-CAP-001\nExcluded (Out of Scope): SPEC-CORE-CAP-002\n\n<!-- aif:section:tasks -->\n## Custom Worklist\n- Plain bullet SPEC-CORE-CAP-002\n',
  );
  const specCtxMarkerCheck = await checkSpecs(review3Dir);
  const specCtxMarkerLeak = specCtxMarkerCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/spec-ctx-marker.md',
  );
  assert.ok(specCtxMarkerLeak, 'Pre-heading <!-- aif:section:tasks --> at end of ## Spec Context must activate task scanning');
  assert.equal(specCtxMarkerLeak.line, 11, `Expected spec-scope-leak at line 11, got ${specCtxMarkerLeak.line}`);

  const checkTextRes = await runSpecCliInProcess(review3Dir, ['check']);
  assert.equal(checkTextRes.status, 1, 'spec check must exit 1 on spec-scope-leak');
  assert.ok(
    checkTextRes.stdout.includes('.ai-factory/plans/spec-ctx-marker.md:11'),
    `spec check text output must include file:line, got:\n${checkTextRes.stdout}`,
  );

  for (const fmt of ['markdown', 'mermaid']) {
    const traceFmtRes = await runSpecCliInProcess(auditFixDir, ['trace', '--format', fmt, '--milestone', 'M99', '--strict']);
    assert.equal(traceFmtRes.status, 1, `spec trace --format ${fmt} --milestone M99 --strict must exit 1`);
    assert.ok(
      traceFmtRes.stderr.includes('WARN [spec-trace-milestone-empty]') && traceFmtRes.stderr.includes('M99'),
      `spec trace --format ${fmt} must emit unmatched milestone warning to stderr, got:\n${traceFmtRes.stderr}`,
    );
  }

  // --- from 05-comprehensive-audit-fixes.mjs:736 ---
  // (j) Empty skipped H2 (e.g. ## Out of Scope) does not swallow trailing <!-- aif:section:tasks -->
  const emptySkippedThenTasksPlanPath = path.join(review3Dir, '.ai-factory/plans/empty-skipped-then-tasks.md');
  fs.writeFileSync(
    emptySkippedThenTasksPlanPath,
    '# Empty Skipped Then Tasks\n\n## Out of Scope\n\n<!-- aif:section:tasks -->\n## Custom Worklist\n- Plain bullet SPEC-CORE-CAP-002\n',
  );
  const emptySkippedCheck = await checkSpecs(review3Dir);
  const emptySkippedLeak = emptySkippedCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/empty-skipped-then-tasks.md',
  );
  assert.ok(emptySkippedLeak, 'Empty skipped H2 must not swallow trailing <!-- aif:section:tasks -->');
  assert.equal(emptySkippedLeak.line, 7, `Expected spec-scope-leak at line 7, got ${emptySkippedLeak.line}`);

  // --- from 05-comprehensive-audit-fixes.mjs:749 ---
  // (k) Multiple inline section markers on H2 heading and HTML comment before <!-- aif:section:tasks -->
  const multiMarkerAndCommentPlanPath = path.join(review3Dir, '.ai-factory/plans/multi-marker-comment.md');
  fs.writeFileSync(
    multiMarkerAndCommentPlanPath,
    '# Multi Marker And Comment\n\n## Work <!-- aif:section:notes --> <!-- aif:section:tasks -->\n- Plain bullet SPEC-CORE-CAP-002\n\n## Followup\n<!-- author note -->\n<!-- aif:section:tasks -->\n- Plain bullet SPEC-CORE-REQ-002\n',
  );
  const multiMarkerCheck = await checkSpecs(review3Dir);
  const multiMarkerLeak = multiMarkerCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/multi-marker-comment.md',
  );
  assert.ok(multiMarkerLeak, 'Multiple inline section markers and comment-preceded tasks marker must detect spec-scope-leak');
  assert.equal(multiMarkerLeak.line, 4, `Expected spec-scope-leak at line 4, got ${multiMarkerLeak.line}`);
  assert.ok(
    multiMarkerLeak.message.includes('SPEC-CORE-REQ-002'),
    `Comment before <!-- aif:section:tasks --> must still activate task section on line 9, got: ${multiMarkerLeak.message}`,
  );

  // --- from 05-comprehensive-audit-fixes.mjs:766 ---
  // (l) Multi-line HTML comment before <!-- aif:section:tasks --> and inside task section
  const multilineCommentPlanPath = path.join(review3Dir, '.ai-factory/plans/multiline-comment.md');
  fs.writeFileSync(
    multilineCommentPlanPath,
    '# Multiline Comment\n\n## Followup\n<!--\nauthor note\n-->\n<!-- aif:section:tasks -->\n<!--\ncommented out SPEC-CORE-REQ-002\n-->\n- Plain bullet SPEC-CORE-CAP-002\n',
  );
  const multilineCommentCheck = await checkSpecs(review3Dir);
  const multilineCommentLeak = multilineCommentCheck.findings.find(
    f => f.code === 'spec-scope-leak' && f.file === '.ai-factory/plans/multiline-comment.md',
  );
  assert.ok(multilineCommentLeak, 'Multi-line HTML comment before <!-- aif:section:tasks --> must activate task scanning');
  assert.equal(multilineCommentLeak.line, 11, `Expected spec-scope-leak at line 11, got ${multilineCommentLeak.line}`);
  assert.ok(
    !multilineCommentLeak.message.includes('SPEC-CORE-REQ-002'),
    `Tokens inside multi-line HTML comment must not trigger spec-scope-leak, got: ${multilineCommentLeak.message}`,
  );

  // --- from 05-comprehensive-audit-fixes.mjs:890 ---
  // (q) Markdown scanning regressions: indented code blocks and commented Phase Index entries
  //     must not contribute coverage tokens.
  const scanRegressionDir = path.join(TEMP_DIR, 'plan-scan-regressions');
  fs.mkdirSync(scanRegressionDir, { recursive: true });
  // Use the canonical root for both the API root and the fixture paths: on macOS os.tmpdir()
  // is /var/... whose realpath is /private/var/..., and mixing the two forms makes path
  // containment checks fail for reasons unrelated to the behavior under test.
  const canonicalScanRoot = fs.realpathSync(scanRegressionDir);

  const indentedPlanPath = path.join(canonicalScanRoot, 'indented.md');
  fs.writeFileSync(
    indentedPlanPath,
    '# Indented\n\n## Tasks\n\n    SPEC-AUTH-CAP-001\n\n- [ ] Real task SPEC-AUTH-CAP-002\n\n- [ ] Nested task\n\n        SPEC-AUTH-CAP-003\n',
  );
  const indentedScan = await readPlanAndPhaseTokens(canonicalScanRoot, indentedPlanPath);
  assert.deepEqual(
    [...indentedScan.taskAndPhaseTokens].sort(),
    ['SPEC-AUTH-CAP-002'],
    `Indented code block identifiers must not count as tasks, got: ${JSON.stringify([...indentedScan.taskAndPhaseTokens])}`,
  );

  const ultraScanDir = path.join(canonicalScanRoot, 'ultra');
  fs.mkdirSync(ultraScanDir, { recursive: true });
  fs.writeFileSync(
    path.join(ultraScanDir, 'index.md'),
    '<!-- aif:plan-mode:ultra -->\n# Ultra\n\n## Phase Index\n1. [Phase 1](phase-01.md)\n<!-- 2. [Future](phase-02.md) -->\n',
  );
  fs.writeFileSync(path.join(ultraScanDir, 'phase-01.md'), '## Tasks\n- [ ] SPEC-AUTH-CAP-001\n');
  fs.writeFileSync(path.join(ultraScanDir, 'phase-02.md'), '## Tasks\n- [ ] SPEC-AUTH-CAP-002\n');
  const ultraScan = await readPlanAndPhaseTokens(canonicalScanRoot, path.join(ultraScanDir, 'index.md'));
  assert.deepEqual(
    [...ultraScan.taskAndPhaseTokens].sort(),
    ['SPEC-AUTH-CAP-001'],
    `A commented-out Phase Index entry must not be scanned, got: ${JSON.stringify([...ultraScan.taskAndPhaseTokens])}`,
  );
  assert.deepEqual(
    ultraScan.phaseFiles.map(file => path.basename(file.fileRel)),
    ['phase-01.md'],
    `Only Phase Index phases may be scanned, got: ${JSON.stringify(ultraScan.phaseFiles.map(file => file.fileRel))}`,
  );

  const noIndexDir = path.join(scanRegressionDir, 'no-phase-index');
  fs.mkdirSync(noIndexDir, { recursive: true });
  fs.writeFileSync(path.join(noIndexDir, 'index.md'), '# Ultra\n\nSee [Phase 1](phase-01.md) for details.\n');
  fs.writeFileSync(path.join(noIndexDir, 'phase-01.md'), '## Tasks\n- [ ] SPEC-AUTH-CAP-001\n');
  const noIndexScan = await readPlanAndPhaseTokens(canonicalScanRoot, path.join(noIndexDir, 'index.md'));
  assert.deepEqual(
    noIndexScan.phaseFiles,
    [],
    'Without a Phase Index section, index.md prose links must not be scanned as phases',
  );

  // --- from 06-scope-and-metadata-checks.mjs:64 ---
  // (r) parsePlanSpecContext ignores HTML-commented spec bullets inside ## Spec Context,
  //     and frontmatter graph findings report file & line
  const fmLineDir = path.join(TEMP_DIR, 'fm-graph-lines');
  ensureSpecProject(fmLineDir);
  writeSpecFile(fmLineDir, '00-overview.md', `---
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
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | TBD |
`);
  writeSpecFile(fmLineDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
depends_on:
  - spec-missing-dep
  - spec-old
affects:
  - spec-missing-affect
---
<!-- aif:spec-mode:modular -->
## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeSpecFile(fmLineDir, '02-old.md', `---
id: spec-old
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-old]
---
<!-- aif:spec-mode:modular -->
`);
  writePlanFile(fmLineDir, 'commented-ref.md', `# Plan

## Spec Context
Specs:
<!--
- \`.ai-factory/specs/99-ghost.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
-->
<!-- - \`.ai-factory/specs/98-ghost.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified) -->
- \`.ai-factory/specs/01-core.md\` (Version: 1.0.0, Status: accepted, SHA256: ${computeSpecHash(fs.readFileSync(path.join(fmLineDir, '.ai-factory/specs/01-core.md'), 'utf8'))})
`);
  const fmCheck = await checkSpecs(fmLineDir);
  assert.ok(
    !fmCheck.findings.some(f => f.message.includes('99-ghost.md') || f.message.includes('98-ghost.md')),
    `Commented spec bullets in ## Spec Context must be ignored, got: ${JSON.stringify(fmCheck.findings)}`,
  );
  const unkDep = fmCheck.findings.find(f => f.code === 'spec-unknown-dependency');
  assert.equal(unkDep?.file, '.ai-factory/specs/01-core.md');
  assert.equal(unkDep?.line, 7);
  const supDep = fmCheck.findings.find(f => f.code === 'spec-depends-on-superseded');
  assert.equal(supDep?.file, '.ai-factory/specs/01-core.md');
  assert.equal(supDep?.line, 8);
  const unkAffect = fmCheck.findings.find(f => f.code === 'spec-unknown-link');
  assert.equal(unkAffect?.file, '.ai-factory/specs/01-core.md');
  assert.equal(unkAffect?.line, 10);
  const invSup = fmCheck.findings.find(f => f.code === 'spec-invalid-supersedes');
  assert.equal(invSup?.file, '.ai-factory/specs/02-old.md');
  assert.equal(invSup?.line, 6);

  // --- from 07-review-audit-regressions.mjs:1491 ---
  // 21. Mixed positive/negative clauses: a positive obligation after a negation must not be lost,
  // while coordinated objects of one negation stay negative.
  const negationPlanPath = path.join(changelogGuardDir, '.ai-factory/plans/mixed-negation.md');
  fs.writeFileSync(negationPlanPath, `# Mixed Negation

## Tasks
- [ ] SPEC-CORE-CAP-002 must not be implemented and SPEC-CORE-CAP-003 must be implemented
- [ ] Do not implement SPEC-CORE-CAP-002, but implement SPEC-CORE-CAP-003
- [ ] Deferred (Backlog): SPEC-CORE-CAP-002 later; implement SPEC-CORE-CAP-003 as stretch goal
- [ ] Do not implement SPEC-CORE-CAP-004 and SPEC-CORE-CAP-005
- [ ] Users cannot implement OAuth themselves; SPEC-CORE-CAP-006 covers the built-in flow
`);
  const negationTokens = await readPlanAndPhaseTokens(changelogGuardDir, negationPlanPath);
  assert.ok(negationTokens.taskAndPhaseTokens.has('SPEC-CORE-CAP-003'),
    'A positive clause after a negation must still contribute spec tokens');
  assert.ok(!negationTokens.taskAndPhaseTokens.has('SPEC-CORE-CAP-002'),
    'Negated clauses must not contribute spec tokens');
  assert.ok(
    !negationTokens.taskAndPhaseTokens.has('SPEC-CORE-CAP-004') &&
      !negationTokens.taskAndPhaseTokens.has('SPEC-CORE-CAP-005'),
    'Coordinated objects of one negation must stay negative',
  );
  assert.ok(negationTokens.taskAndPhaseTokens.has('SPEC-CORE-CAP-006'),
    'A positive clause after "cannot implement" must not be swallowed');

  // --- from 07-review-audit-regressions.mjs:2233 ---
  // 33. Parser consistency: lenient-region notes, nested markers, inline markers, checkbox state.
  const manualSection =
    '# Plan\n\n## Spec Context\nPinned manually:\n- `docs/design.md`\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n\n## Tasks\n- [ ] Task 1\n';
  assert.deepEqual(
    parsePlanSpecContext(manualSection).map(r => r.specFile),
    ['.ai-factory/specs/00-overview.md'],
    'A bare .md bullet without pin metadata is a note, not a reference',
  );
  const manualPlanAbs = path.join(pinScopeDir, '.ai-factory/plans/manual-notes.md');
  fs.writeFileSync(manualPlanAbs, manualSection);
  await pinPlanSpecContext(pinScopeDir, manualPlanAbs);
  assert.ok(fs.readFileSync(manualPlanAbs, 'utf8').includes('- `docs/design.md`'),
    'A bare .md note in a hand-written ## Spec Context must survive pin');

  const commentedMarkerSpec =
    '---\nid: spec-marker-comment\ntype: spec\nstatus: accepted\n---\n<!-- <!-- aif:spec-mode:modular --> -->\nBody\n';
  assert.equal(isActiveSpecContent(commentedMarkerSpec), false,
    'A marker nested inside another HTML comment must not activate a spec');

  const notesPlan =
    '# P\n\n## Notes\n- [x] note: SPEC-NOTES-REQ-001\n\n## Tasks\n- [ ] Task 1: SPEC-TASK-REQ-001\n';
  const notesTokens = await readPlanAndPhaseTokens(TEMP_DIR, path.join(TEMP_DIR, 'notes-plan.md'), notesPlan);
  assert.ok(!notesTokens.doneTokens.has('SPEC-NOTES-REQ-001'),
    'A checkbox outside a task section must not mark a token done');
  assert.ok(notesTokens.taskAndPhaseTokens.has('SPEC-TASK-REQ-001'),
    'Task-section tokens must still be collected');

  const inlineMarkerPlan = '# P\n\n## Notes\n`<!-- aif:section:tasks -->`\n- [x] note: SPEC-INLINE-REQ-001\n';
  const inlineMarkerTokens = await readPlanAndPhaseTokens(
    TEMP_DIR,
    path.join(TEMP_DIR, 'inline-marker.md'),
    inlineMarkerPlan,
  );
  assert.ok(!inlineMarkerTokens.doneTokens.has('SPEC-INLINE-REQ-001'),
    'A backticked section marker must not turn Notes into a task section');

  const multiRefs = parsePlanSpecContext(
    '## Spec Context\nSpecs:\n- `a.md` (Version: 1.0.0, Status: accepted, SHA256: unverified) and `b.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  assert.deepEqual(multiRefs.map(r => r.specFile), ['a.md', 'b.md'],
    'All connector-joined refs on one bullet must be parsed');
  const noteRefs = parsePlanSpecContext(
    '## Spec Context\nSpecs:\n- `a.md` (Version: 1.0.0, Status: accepted, SHA256: unverified) explains `b.md`\n',
  );
  assert.deepEqual(noteRefs.map(r => r.specFile), ['a.md'],
    'A note mention after a pin is not a second pin');

  const { evaluatePlanSpecPinRef } = await import('../../dist/core/spec/plan-scan.js');
  assert.equal(
    evaluatePlanSpecPinRef(pinRef('v1.2.3'), { sha256: 'a'.repeat(64), version: '1.2.3', status: 'accepted' }).isVersionStale,
    false,
    'v-prefixed versions must compare equal',
  );
  assert.equal(
    evaluatePlanSpecPinRef(pinRef('1.2.3'), { sha256: 'a'.repeat(64), version: '1.3.0', status: 'accepted' }).isVersionStale,
    true,
    'A real version change must stay version-stale',
  );

  // --- from 07-review-audit-regressions.mjs:2413 ---
  // 39. "Do not add X and Y" is a prohibition, not task evidence.
  const negationDir = path.join(TEMP_DIR, 'negation-scan');
  ensureSpecProject(negationDir);
  writePlanFile(negationDir, 'negation-plan.md', `# Negation Plan

## Tasks
- [ ] Do not add SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001 yet
`);
  const prohibitionTokens = await readPlanAndPhaseTokens(negationDir, path.join(negationDir, '.ai-factory/plans/negation-plan.md'));
  assert.equal(
    prohibitionTokens.taskAndPhaseTokens.size,
    0,
    `"Do not add X and Y" must not count as task evidence: ${JSON.stringify([...prohibitionTokens.taskAndPhaseTokens])}`,
  );

  // --- from 07-review-audit-regressions.mjs:2428 ---
  // 40. Checkboxes outside ## Tasks are mentions, not implementation evidence.
  writePlanFile(negationDir, 'notes-plan.md', `# Notes Plan

## Notes
- [ ] SPEC-AUTH-CAP-001 is still under discussion; SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001 not started
`);
  const notesMentionTokens = await readPlanAndPhaseTokens(negationDir, path.join(negationDir, '.ai-factory/plans/notes-plan.md'));
  assert.equal(
    notesMentionTokens.taskAndPhaseTokens.size,
    0,
    `A checkbox outside ## Tasks must stay a mention: ${JSON.stringify([...notesMentionTokens.taskAndPhaseTokens])}`,
  );

  // --- from 07-review-audit-regressions.mjs:2441 ---
  // 41. Multi-line scope lists keep their label so the leak gate still sees them.
  const multiScopeDir = path.join(TEMP_DIR, 'multiline-scope');
  ensureSpecProject(multiScopeDir);
  writePlanFile(multiScopeDir, 'multi-scope.md', `# Multi Scope

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
In-Scope Requirements:
- SPEC-AUTH-CAP-002

## Tasks
- [ ] Task 1
`);
  const multiScopeTokens = await readPlanAndPhaseTokens(multiScopeDir, path.join(multiScopeDir, '.ai-factory/plans/multi-scope.md'));
  assert.ok(
    multiScopeTokens.inScopeTokens.has('SPEC-AUTH-CAP-002'),
    'A bullet under In-Scope Requirements: must stay in scope',
  );

  // --- from 07-review-audit-regressions.mjs:2461 ---
  // 42. Clause splitting stays linear on crafted whitespace runs.
  writePlanFile(negationDir, 'whitespace-plan.md', `# Whitespace Plan

## Tasks
- [ ] Task 1: SPEC-AUTH-REQ-001${' '.repeat(40000)}tail
`);
  const whitespaceStart = Date.now();
  await readPlanAndPhaseTokens(negationDir, path.join(negationDir, '.ai-factory/plans/whitespace-plan.md'));
  const whitespaceElapsed = Date.now() - whitespaceStart;
  assert.ok(whitespaceElapsed < 10000, `Clause splitting must stay linear on whitespace runs, took ${whitespaceElapsed}ms`);

  // --- from 07-review-audit-regressions.mjs:2706 ---
  // 53. A section marker inside a multi-line inline code span must not switch sections.
  const spanSections = extractSectionsOutsideFences('## Tasks\n`example\n<!-- aif:section:scope-register -->\ntext`\n## Next\n');
  assert.equal(
    spanSections[0]?.tag,
    undefined,
    `A section marker inside a multi-line code span must stay inert: ${JSON.stringify(spanSections.map(s => s.tag))}`,
  );

  // --- from 07-review-audit-regressions.mjs:3008 ---
  // 68. Heading-line HTML comments update comment state and never leak tokens.
  const headingCommentPlanAbs = path.join(isolatedExtDir, '.ai-factory', 'plans', 'heading-comment.md');
  fs.writeFileSync(
    headingCommentPlanAbs,
    `# Plan\n\n## Tasks <!-- SPEC-BACKLOG-CAP-001 -->\n## Notes <!-- TODO:\n- [ ] SPEC-BACKLOG-CAP-002\n-->\n`,
  );
  const headingCommentTokens = await readPlanAndPhaseTokens(isolatedExtDir, headingCommentPlanAbs);
  assert.equal(headingCommentTokens.taskAndPhaseTokens.has('SPEC-BACKLOG-CAP-001'), false);
  assert.equal(headingCommentTokens.taskAndPhaseTokens.has('SPEC-BACKLOG-CAP-002'), false);
  assert.equal(extractSectionsOutsideFences(`## A <!--\n## B\n-->\n`).length, 1);

  // --- from 07-review-audit-regressions.mjs:3019 ---
  // 69. countOpenQuestions ignores fenced code and extractDeclaredSpecIds ignores backticked/commented section markers.
  const fencedOqSecs = extractSectionsOutsideFences(`## Open Questions\n\`\`\`md\n- [ ] example\n\`\`\`\n`);
  assert.equal(countOpenQuestions(fencedOqSecs), 0, 'Fenced example in Open Questions must not count');
  assert.deepEqual(
    extractDeclaredSpecIds(`## Requirements\nNote \`<!-- aif:section:references -->\`.\n- \`SPEC-AUTH-REQ-001\`: THE SYSTEM SHALL work.\n`, false),
    ['SPEC-AUTH-REQ-001'],
  );
  assert.deepEqual(
    extractDeclaredSpecIds(`## Requirements\n<!-- <!-- aif:section:references --> -->\n- \`SPEC-AUTH-REQ-001\`: THE SYSTEM SHALL work.\n`, false),
    ['SPEC-AUTH-REQ-001'],
    'Nested commented section marker must not silence declarations',
  );
  assert.deepEqual(
    extractDeclaredSpecIds(`## Requirements\n<!--\n<!-- aif:section:references -->\n-->\n- \`SPEC-AUTH-REQ-002\`: THE SYSTEM SHALL verify.\n`, false),
    ['SPEC-AUTH-REQ-002'],
    'Multi-line commented section marker must not silence declarations',
  );

  // --- from 07b-app-context-and-lifecycle.mjs:971 ---
  // 80. Mixed positive/negative bullet lines must still scan indented sub-bullets, while pure
  // negative bullets keep suppressing their children and do not mutate task state.
  const mixedBulletDir = path.join(TEMP_DIR, 'mixed-negative-bullet-sub');
  ensureSpecProject(mixedBulletDir);
  writeSpecFile(mixedBulletDir, '00-overview.md', `---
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
| \`SPEC-CORE-CAP-001\` | Core | Primary flow | \`[MVP]\` | \`SPEC-CORE-REQ-001\` | N/A | M1 |
| \`SPEC-CORE-CAP-002\` | Core | Forbidden OAuth | \`[Out of Scope]\` | N/A | N/A | Later |
| \`SPEC-CORE-CAP-003\` | Core | Forbidden SSO | \`[Out of Scope]\` | N/A | N/A | Later |
`);
  writeSpecFile(mixedBulletDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## Behavioral Requirements <!-- aif:section:requirements -->
- \`SPEC-CORE-REQ-001\` [MVP]: Validate local password credentials.

## Acceptance Criteria <!-- aif:section:acceptance-criteria -->
| AC ID | Requirement | Given | When | Then | Priority |
|---|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | User | Password login | Succeeds | P0 |
`);
  const mixedPlanContent = `# Core Feature Plan

## Tasks
- [x] Task 1: Primary auth (do not implement SPEC-CORE-CAP-002)
  - Enforce SPEC-CORE-REQ-001 and SPEC-CORE-AC-001
  - Accidentally keep legacy fallback for SPEC-CORE-CAP-002
- [x] Do not implement SPEC-CORE-CAP-003
  - Should remain ignored even on sub-bullet (SPEC-CORE-CAP-003)
1. Do not implement SPEC-CORE-CAP-003
   - Numbered pure-negative child stays ignored (SPEC-CORE-CAP-003)
`;
  writePlanFile(mixedBulletDir, 'mixed-bullet.md', mixedPlanContent);
  await pinPlanSpecContext(mixedBulletDir, '.ai-factory/plans/mixed-bullet.md');
  const mixedTrace = await traceSpecs(mixedBulletDir);
  const cap001 = mixedTrace.capabilities.find(c => c.capId === 'SPEC-CORE-CAP-001');
  assert.equal(cap001?.coverage, 'covered', 'Indented sub-bullets under mixed positive/negative task must count toward CAP coverage');
  assert.equal(cap001?.implementationState, 'done', 'Done mixed task with indented SPEC-CORE-REQ-001/AC-001 must count as done');
  const mixedCheck = await checkSpecs(mixedBulletDir);
  assert.ok(
    mixedCheck.findings.some(f => f.code === 'spec-scope-leak' && f.id === 'SPEC-CORE-CAP-002'),
    `Indented scope leak under mixed positive/negative bullet must still be flagged, got: ${JSON.stringify(mixedCheck.findings)}`,
  );
  assert.ok(
    !mixedCheck.findings.some(f => f.id === 'SPEC-CORE-CAP-003'),
    `Indented sub-bullet under pure negative checkbox must stay suppressed, got: ${JSON.stringify(mixedCheck.findings)}`,
  );

  // --- from 08-audit-and-review-fixes.mjs:291 ---
  // 7. Ultra post-heading <!-- aif:section:phase-index --> and .MD phase link
  {
    const project = fs.mkdtempSync(path.join(TEMP_DIR, 'audit-fixes-ultra-phase-'));
    ensureSpecProject(project);
    const bundleDir = path.join(project, '.ai-factory', 'plans', 'ultra-auth');
    fs.mkdirSync(bundleDir, { recursive: true });
    const indexPath = path.join(bundleDir, 'index.md');
    fs.writeFileSync(indexPath, [
      '<!-- aif:plan-mode:ultra -->',
      '# Ultra Plan',
      '',
      '## Phases',
      '<!-- aif:section:phase-index -->',
      '- [Phase 1](01-PHASE.MD)',
      '',
      '## Tasks',
      '- [x] Task 1',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(bundleDir, '01-PHASE.MD'), [
      '# Phase 1',
      '## Task 1',
      'Implement SPEC-AUTH-REQ-001',
      '',
    ].join('\n'));
    const tokens = await readPlanAndPhaseTokens(project, indexPath);
    assert.ok(
      tokens.taskAndPhaseTokens.has('SPEC-AUTH-REQ-001'),
      'post-heading <!-- aif:section:phase-index --> and uppercase .MD phase links must be scanned',
    );
  }

}
