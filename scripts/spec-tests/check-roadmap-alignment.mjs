// Covers: spec check ROADMAP.md parsing, (Specs: ...), milestone order, Target Milestone alignment
// Moved from: 06-scope-and-metadata-checks, 07-review-audit-regressions, 07b-app-context-and-lifecycle
import { createSpecFixtures, pinLine, specHeader } from './spec-test-fixtures.mjs';

export async function runCheckRoadmapAlignment(ctx, shared = {}) {
  const { TEMP_DIR, assert, checkSpecs, computeSpecHash, ensureSpecProject, expectFinding, fs, parsePlanSpecContext, parseRoadmapMilestones, path, pinPlanSpecContext, readPlanAndPhaseTokens, resolveRoadmapMilestone, runSpecCliInProcess, traceSpecs, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { pinScopeDir, pinScopePlanAbs, pinScopePlanRel } = shared;
  const { writeOverview, writeContext } = createSpecFixtures(ctx);

  // --- from 06-scope-and-metadata-checks.mjs:1166 ---
  // (t) Milestone dependency order and CAP placement against `(Specs: ...)` annotations.
  const milestoneOrderDir = path.join(TEMP_DIR, 'spec-milestone-order');
  ensureSpecProject(milestoneOrderDir);
  writeSpecFile(milestoneOrderDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M2 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog]\` | — | — | Backlog |
`);
  writeSpecFile(milestoneOrderDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL log in.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeRoadmap(milestoneOrderDir, `# Project Roadmap

## Milestones

- [ ] **M2** - Auth delivery; depends on M1
- [ ] **M1** - Core foundation (Specs: \`SPEC-AUTH-CAP-001\`)
- [ ] **M3** - Backlog delivery (Specs: \`SPEC-AUTH-CAP-002\`)
- [ ] **Auth** - Auth shell
- [ ] **Billing** - Billing delivery; depends on Auth Service
`);
  const milestoneOrderCheck = await checkSpecs(milestoneOrderDir);
  assert.ok(milestoneOrderCheck.findings.some(f => f.code === 'spec-milestone-dependency-order'),
    `A milestone depending on a later milestone must warn spec-milestone-dependency-order, got: ${JSON.stringify(milestoneOrderCheck.findings)}`);
  assert.ok(milestoneOrderCheck.findings.some(f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-001'),
    `A CAP listed under a different milestone than its Target Milestone must warn spec-roadmap-mismatch, got: ${JSON.stringify(milestoneOrderCheck.findings)}`);
  assert.ok(
    milestoneOrderCheck.findings.some(
      f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-002' && f.message.includes('[Backlog]'),
    ),
    `A [Backlog] CAP under an active milestone must warn spec-roadmap-mismatch, got: ${JSON.stringify(milestoneOrderCheck.findings)}`,
  );
  assert.ok(
    milestoneOrderCheck.findings.some(
      f => f.code === 'spec-roadmap-mismatch' && f.message.includes('unknown milestone "Auth Service"'),
    ),
    `A dependency must not prefix-match a shorter milestone name, got: ${JSON.stringify(milestoneOrderCheck.findings)}`,
  );

  // --- from 06-scope-and-metadata-checks.mjs:1299 ---
  // (v) Cross-context depends_on milestone ordering is checked deterministically.
  const ctxOrderDir = path.join(TEMP_DIR, 'spec-context-milestone-order');
  ensureSpecProject(ctxOrderDir);
  writeSpecFile(ctxOrderDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`BILLING\` | [02-billing.md](02-billing.md) | Billing | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M2 |
`);
  const authOrderSpec = `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview, spec-billing]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL log in.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`;
  const billingOrderSpec = `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-BILLING-CAP-001\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | Core |

## 6. Behavioral Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: THE SYSTEM SHALL issue invoices.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`;
  writeSpecFile(ctxOrderDir, '01-auth.md', authOrderSpec);
  writeSpecFile(ctxOrderDir, '02-billing.md', billingOrderSpec);
  writeRoadmap(ctxOrderDir, `# Project Roadmap

## Milestones

- [ ] **M1 Auth** - Auth delivery (Specs: \`SPEC-AUTH-CAP-001\`)
- [ ] **M2 Billing** - Billing delivery (Specs: \`SPEC-BILLING-CAP-001\`)
`);
  const ctxOrderCheck = await checkSpecs(ctxOrderDir);
  assert.ok(
    ctxOrderCheck.findings.some(
      f => f.code === 'spec-milestone-dependency-order' && f.id === 'spec-auth' && f.message.includes('spec-billing'),
    ),
    `A context scheduled before a milestone of a context it depends_on must warn, got: ${JSON.stringify(ctxOrderCheck.findings)}`,
  );
  writeSpecFile(ctxOrderDir, '01-auth.md', authOrderSpec.replace('depends_on: [spec-overview, spec-billing]', 'depends_on: [spec-overview]'));
  writeSpecFile(ctxOrderDir, '02-billing.md', billingOrderSpec.replace('depends_on: [spec-overview]', 'depends_on: [spec-overview, spec-auth]'));
  const ctxOrderOk = await checkSpecs(ctxOrderDir);
  assert.ok(
    !ctxOrderOk.findings.some(f => f.code === 'spec-milestone-dependency-order'),
    `Correct context dependency order must not warn, got: ${JSON.stringify(ctxOrderOk.findings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:755 ---
  // 14. Roadmap alignment regressions (M1 depends on + Specs suffix, M2 unified milestone matching, M3 unmentioned CAP).
  const roadmapSyncDir = path.join(TEMP_DIR, 'roadmap-milestone-alignment');
  ensureSpecProject(roadmapSyncDir);
  writeSpecFile(roadmapSyncDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
---   
<!-- aif:spec-mode:modular -->

## Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |

## Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | Logout | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M2 |
`);
  writeSpecFile(roadmapSyncDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |
| \`SPEC-AUTH-CAP-002\` | Logout | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | Core |

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL log in.
- \`SPEC-AUTH-REQ-002\` [MVP]: THE SYSTEM SHALL log out.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** u **When** l **Then** ok | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** u **When** o **Then** ok | \`unit\` |
`);
  writeRoadmap(roadmapSyncDir, `# Project Roadmap

## Milestones

- [ ] **M1 Foundation** — Core login (Specs: \`SPEC-AUTH-CAP-001\`)
- [ ] **M2 Data** — Session management; depends on M1 Foundation (Specs: \`SPEC-AUTH-CAP-002\`)
`);
  const cleanMilestoneCheck = await checkSpecs(roadmapSyncDir);
  assert.ok(
    !cleanMilestoneCheck.findings.some(f => f.code === 'spec-roadmap-mismatch' || f.code === 'spec-milestone-dependency-order'),
    `depends on + (Specs:) and M1 -> M1 Foundation resolution must not produce false mismatch findings, got: ${JSON.stringify(cleanMilestoneCheck.findings)}`,
  );

  // Unified milestone matching in traceSpecs (--milestone M1 Foundation matches Target Milestone M1 and vice versa).
  const traceByFullName = await traceSpecs(roadmapSyncDir, undefined, { milestones: ['M1 Foundation'] });
  assert.deepEqual(
    traceByFullName.capabilities.map(c => c.capId),
    ['SPEC-AUTH-CAP-001'],
    `spec trace --milestone "M1 Foundation" must resolve Target Milestone M1, got: ${JSON.stringify(traceByFullName.capabilities)}`,
  );
  const traceByShortCode = await traceSpecs(roadmapSyncDir, undefined, { milestones: ['M1'] });
  assert.deepEqual(
    traceByShortCode.capabilities.map(c => c.capId),
    ['SPEC-AUTH-CAP-001'],
  );

  // --planned-only contract: not-yet-planned MVP capabilities stop counting as partial gaps,
  // while unlinked capabilities and scope leaks stay counted.
  const traceAdvisory = await traceSpecs(roadmapSyncDir);
  assert.equal(traceAdvisory.hasGaps, true, 'unplanned MVP capabilities must count as partial gaps by default');
  const tracePlannedOnly = await traceSpecs(roadmapSyncDir, undefined, { plannedOnly: true });
  assert.equal(tracePlannedOnly.capabilities.length, traceAdvisory.capabilities.length,
    '--planned-only must not hide capabilities from the report, only from the gap count');

  // A milestone name containing a comma must survive CLI option parsing as one value.
  writeRoadmap(roadmapSyncDir, `# Project Roadmap

## Milestones

- [ ] **M1 Foundation (Core, Auth)** — Core login (Specs: \`SPEC-AUTH-CAP-001\`)
- [ ] **M2 Data** — Session management (Specs: \`SPEC-AUTH-CAP-002\`)
`);
  const commaMilestoneRes = await runSpecCliInProcess(roadmapSyncDir, [
    'trace',
    '--milestone',
    'M1 Foundation (Core, Auth)',
    '--json',
  ]);
  assert.equal(commaMilestoneRes.status, 0, `comma milestone trace must succeed, got: ${commaMilestoneRes.stderr}`);
  assert.deepEqual(
    JSON.parse(commaMilestoneRes.stdout).capabilities.map(c => c.capId),
    ['SPEC-AUTH-CAP-001'],
    'A milestone name with commas must not be split into several filters',
  );

  // M3: Omitting an [MVP] CAP with a valid Target Milestone from all (Specs: ...) annotations must warn.
  writeRoadmap(roadmapSyncDir, `# Project Roadmap

## Milestones

- [ ] **M1 Foundation** — Core login (Specs: \`SPEC-AUTH-CAP-001\`)
- [ ] **M2 Data** — Session management; depends on M1 Foundation
`);
  const missingSpecsAnnotationCheck = await checkSpecs(roadmapSyncDir);
  assert.ok(
    missingSpecsAnnotationCheck.findings.some(
      f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-002' && f.message.includes('not listed under any milestone'),
    ),
    `[MVP] CAP omitted from (Specs: ...) when ultra annotations are present must warn spec-roadmap-mismatch, got: ${JSON.stringify(missingSpecsAnnotationCheck.findings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:1063 ---
  // 17. ROADMAP short-code `depends on M1`, trailing prose, dash-containing names, parenthesized deps, and indented sub-checkboxes.
  const {
    extractRoadmapMilestoneDependencies,
  } = await import('../../dist/core/spec/roadmap.js');
  const roadmapWithSubtask = `# Project Roadmap

## Milestones

- [ ] **M1 Foundation** — Core login (Specs: \`SPEC-AUTH-CAP-001\`)
  - [ ] **Subtask A** — Indented checklist detail
- [ ] **M2 Data** — Session management; depends on M1 — trailing note (Specs: \`SPEC-AUTH-CAP-002\`)
`;
  const parsedMilestones = parseRoadmapMilestones(roadmapWithSubtask);
  assert.deepEqual(
    parsedMilestones.map(m => m.name),
    ['M1 Foundation', 'M2 Data'],
    'Indented sub-checkbox Subtask A must not be parsed as a top-level roadmap milestone',
  );
  writeRoadmap(roadmapSyncDir, roadmapWithSubtask);
  const shortCodeDepCheck = await checkSpecs(roadmapSyncDir);
  assert.ok(
    !shortCodeDepCheck.findings.some(f => f.code === 'spec-roadmap-mismatch' || f.code === 'spec-milestone-dependency-order'),
    `depends on M1 with trailing prose and indented sub-checkboxes must not produce false mismatch findings, got: ${JSON.stringify(shortCodeDepCheck.findings)}`,
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2** — Data (depends on M1 Foundation) (Specs: `SPEC-AUTH-CAP-001`)'),
    ['M1 Foundation'],
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2** — depends on M1 - note, M2'),
    ['M1', 'M2'],
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2** — depends on Auth — Core', [
      { name: 'Auth — Core', order: 0, done: true, line: 1, rawLine: '' },
      { name: 'M2', order: 1, done: false, line: 2, rawLine: '' },
    ]),
    ['Auth — Core'],
  );

  // --- from 07-review-audit-regressions.mjs:1284 ---
  // 13. Cross-review regressions: passive negative mentions, fenced/commented roadmap
  //     milestones, one canonical CAP validator, bare guardrail regeneration, and
  //     CommonMark list-content indentation.
  const crossDir = path.join(TEMP_DIR, 'cross-review-fixes');
  ensureSpecProject(crossDir);
  writeSpecFile(crossDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [team]
---
<!-- aif:spec-mode:modular -->

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Active | \`[MVP]\` | \`SPEC-CORE-REQ-001\` | — | M1 |
| \`SPEC-CORE-CAP-002\` | \`CORE\` | Deferred EN | \`[Backlog]\` | \`SPEC-CORE-REQ-002\` | — | Backlog |
| \`SPEC-CORE-CAP-003\` | \`CORE\` | Deferred RU | \`[Backlog]\` | \`SPEC-CORE-REQ-003\` | — | Backlog |
| \`SPEC-CORE-CAP-004\` | \`CORE\` | Deferred mixed | \`[Backlog]\` | \`SPEC-CORE-REQ-004\` | — | Backlog |
`);
  writePlanFile(crossDir, 'negative.md', `# Plan
## Tasks
- [ ] Task 1: SPEC-CORE-CAP-002 must not be implemented in this phase
- [ ] Task 2: SPEC-CORE-CAP-003 must not be implemented in this phase
- [ ] Task 3: SPEC-CORE-CAP-004 (do not implement legacy foo)
`);
  const negativeCheck = await checkSpecs(crossDir);
  const leakedCaps = new Set(
    negativeCheck.findings.filter(f => f.code === 'spec-scope-leak').map(f => f.id),
  );
  assert.ok(
    !leakedCaps.has('SPEC-CORE-CAP-002') && !leakedCaps.has('SPEC-CORE-CAP-003'),
    `Passive prohibitions must not count their subject as positive scope, got: ${JSON.stringify([...leakedCaps])}`,
  );
  assert.ok(
    leakedCaps.has('SPEC-CORE-CAP-004'),
    `Active "do not implement" must keep the positive prefix, got: ${JSON.stringify([...leakedCaps])}`,
  );

  writePlanFile(crossDir, 'guard.md', `# Plan
## Spec Context
Specs:
${pinLine('.ai-factory/specs/00-overview.md', { sha256: '0'.repeat(64) })}
In-Scope Requirements: SPEC-CORE-CAP-001
Extension Points Reserved: —
Deferred (Backlog): SPEC-CORE-CAP-002 (Deferred item explanation)
Excluded (Out of Scope): —

## Tasks
- [ ] Task 1: implement SPEC-CORE-REQ-001
`);
  const guardPin = await pinPlanSpecContext(crossDir, '.ai-factory/plans/guard.md', { dryRun: true });
  assert.ok(
    guardPin.specContextBlock.includes('Deferred (Backlog): SPEC-CORE-CAP-002'),
    `Guardrail lines must regenerate as bare CAP IDs, got:\n${guardPin.specContextBlock}`,
  );
  assert.ok(
    !guardPin.specContextBlock.includes('Deferred item explanation'),
    'Guardrail annotations are not preserved by spec pin (documented canonical output)',
  );

  writePlanFile(crossDir, 'indent.md', `# Plan
## Tasks
- [ ] Task 1: do it

    SPEC-IND-REQ-001

- [ ] Task 2: do more

      SPEC-IND-REQ-002
`);
  const indentTokens = await readPlanAndPhaseTokens(crossDir, path.join(crossDir, '.ai-factory/plans/indent.md'));
  assert.ok(
    indentTokens.taskAndPhaseTokens.has('SPEC-IND-REQ-001'),
    '4-space continuation under a "- " list item is content, not an indented code block',
  );
  assert.ok(
    !indentTokens.taskAndPhaseTokens.has('SPEC-IND-REQ-002'),
    '6-space line under a "- " list item is a real indented code block',
  );

  const roadmapSample = `# Roadmap
## Milestones
- [ ] **M1 Foundation** - real
\`\`\`markdown
- [ ] **M99 Fenced** - example
\`\`\`
<!--
- [ ] **M100 Commented** - disabled
-->
- [x] **M2 Done** - finished
`;
  assert.deepEqual(
    parseRoadmapMilestones(roadmapSample).map(m => m.name),
    ['M1 Foundation', 'M2 Done'],
    'Fenced and HTML-commented roadmap entries are examples, not milestones',
  );
  const numberedRoadmap = `# Roadmap
## 3. Milestones
- [ ] **M1 Foundation** - real
## 4. Decisions
- [ ] **Not a milestone** - decision note
`;
  assert.deepEqual(
    parseRoadmapMilestones(numberedRoadmap).map(m => m.name),
    ['M1 Foundation'],
    'A numbered `## N. Milestones` heading must delimit the milestone section',
  );

  const changelogSuffixA = `---
id: spec-changelog-suffix
type: spec
status: accepted
---
## Changelog (History) <!-- aif:section:changelog -->
| 1.0.0 | 2026-12-01 | init |
## Requirements
A
`;
  const changelogSuffixB = changelogSuffixA.replace('init', 'changed');
  assert.equal(
    computeSpecHash(changelogSuffixA),
    computeSpecHash(changelogSuffixB),
    'An anchored changelog heading with a parenthesized suffix must be excluded from the hash',
  );

  // --- from 07-review-audit-regressions.mjs:1915 ---
  // 30. Batch 2: unclosed comments, Spec Context ref region, roadmap deps, nested escapes, finding codes.
  const { findSpecContextSectionLines, findPlanLeakLineInContent } = await import('../../dist/core/spec/plan-scan.js');

  // An unclosed HTML comment must not hide the tail from scanners; a closed one still hides.
  const unclosedPlan = '# P\n<!-- unclosed\n## Spec Context\nSpecs:\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n';
  assert.equal(parsePlanSpecContext(unclosedPlan).length, 1,
    'An unclosed HTML comment must not hide ## Spec Context from the parser');
  assert.equal(findSpecContextSectionLines(unclosedPlan).length, 1,
    'An unclosed HTML comment must not hide ## Spec Context from the section scanner');
  assert.equal(
    findPlanLeakLineInContent('## Tasks\n- [ ] Task 1: x\n<!-- unclosed\n- [ ] Task 2: SPEC-BACK-CAP-9\n', ['SPEC-BACK-CAP-9']),
    4,
    'An unclosed HTML comment must not hide a scope leak from the positive scanner',
  );
  assert.equal(
    findPlanLeakLineInContent('## Tasks\n<!--\n- [ ] Task 2: SPEC-BACK-CAP-9\n-->\n', ['SPEC-BACK-CAP-9']),
    undefined,
    'A closed HTML comment must keep hiding its content',
  );

  // Inline-code tracking uses absolute offsets: an earlier fenced block must not shift them
  // and turn an unclosed `<!--` into a comment that hides the rest of the plan.
  const unclosedAfterFencePlan =
    '```\nx\n```\n`literal` <!--\n## Spec Context\nSpecs:\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n';
  assert.equal(findSpecContextSectionLines(unclosedAfterFencePlan).length, 1,
    'A fenced block must not make an unclosed HTML comment hide ## Spec Context');
  assert.equal(parsePlanSpecContext(unclosedAfterFencePlan).length, 1,
    'A fenced block must not make an unclosed HTML comment hide pinned refs');
  for (const [label, prefix] of [
    ['tilde fence', '~~~\nx\n~~~\n'],
    ['longer fence', '````\n```\nx\n````\n'],
    ['multi-line inline span', '```\nx\n```\n`span\ncontinues` '],
  ]) {
    const plan = `${prefix}<!--\n## Spec Context\nSpecs:\n- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n`;
    assert.equal(findSpecContextSectionLines(plan).length, 1,
      `A ${label} must not desynchronize unclosed-comment detection`);
  }

  // A fence-looking line inside a closed HTML comment is literal text (CommonMark), so it must
  // not swallow the rest of the plan.
  const phantomFencePlan =
    '# P\n<!--\n```md\n-->\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n\n## Tasks\n- [ ] Task 1\n';
  assert.equal(findSpecContextSectionLines(phantomFencePlan).length, 1,
    'A fence inside a closed HTML comment must not hide ## Spec Context');
  assert.equal(parsePlanSpecContext(phantomFencePlan).length, 1,
    'A fence inside a closed HTML comment must not hide pinned refs');

  // A preserved note bullet survives re-pin instead of being treated as a pin.
  fs.writeFileSync(pinScopePlanAbs, fs.readFileSync(pinScopePlanAbs, 'utf8').replace(
    '\n## Tasks',
    '\n- `docs/notes.md` explains the domain model.\n\n## Tasks',
  ));
  await pinPlanSpecContext(pinScopeDir, pinScopePlanRel);
  assert.ok(fs.readFileSync(pinScopePlanAbs, 'utf8').includes('docs/notes.md` explains'),
    'A preserved note bullet must survive re-pin');

  // Bare-path note bullets and pin-like bullets inside a ### subsection are user content too.
  fs.writeFileSync(pinScopePlanAbs, fs.readFileSync(pinScopePlanAbs, 'utf8').replace(
    '\n## Tasks',
    '\n- `docs/bare-note.md`\n\n### Preserved Notes\n- `docs/subsection-note.md`\n\n## Tasks',
  ));
  await pinPlanSpecContext(pinScopeDir, pinScopePlanRel);
  const preservedNotesText = fs.readFileSync(pinScopePlanAbs, 'utf8');
  assert.ok(preservedNotesText.includes('- `docs/bare-note.md`'),
    'A bare-path note bullet outside the Specs region must survive re-pin');
  assert.ok(preservedNotesText.includes('- `docs/subsection-note.md`'),
    'A pin-like bullet inside a ### subsection must survive re-pin');

  // Roadmap dependency parsing: colon and parenthesized list forms.
  const roadmapEntries = [
    { name: 'M1 Foundation', order: 0, done: false, line: 1, rawLine: '' },
    { name: 'M2 API', order: 1, done: false, line: 2, rawLine: '' },
  ];
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2 API** - depends on: M1 Foundation', roadmapEntries),
    ['M1 Foundation'],
    'depends on: with a colon must be parsed',
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2 API** - depends on (M1 Foundation, M2 API)', roadmapEntries),
    ['M1 Foundation', 'M2 API'],
    'A parenthesized dependency list must be parsed',
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2 API** - depends on M1 (Core)', [
      { name: 'M1 (Core)', order: 0, done: false, line: 1, rawLine: '' },
      { name: 'M2 API', order: 1, done: false, line: 2, rawLine: '' },
    ]),
    ['M1 (Core)'],
    'Nested parentheses in a depends on clause must stay one milestone name',
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2 API** - depends on M1 (Core, Auth), M3 UI', [
      { name: 'M1 (Core, Auth)', order: 0, done: false, line: 1, rawLine: '' },
      { name: 'M2 API', order: 1, done: false, line: 2, rawLine: '' },
      { name: 'M3 UI', order: 2, done: false, line: 3, rawLine: '' },
    ]),
    ['M1 (Core, Auth)', 'M3 UI'],
    'Commas inside parentheses must not split a milestone name',
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M3 UI** - depends on M1 Foundation and M2 API', [
      { name: 'M1 Foundation', order: 0, done: false, line: 1, rawLine: '' },
      { name: 'M2 API', order: 1, done: false, line: 2, rawLine: '' },
      { name: 'M3 UI', order: 2, done: false, line: 3, rawLine: '' },
    ]),
    ['M1 Foundation', 'M2 API'],
    '`depends on M1 and M2` must split into two milestones',
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2 API** - depends on M1 Foundation for login', [
      { name: 'M1 Foundation', order: 0, done: false, line: 1, rawLine: '' },
      { name: 'M2 API', order: 1, done: false, line: 2, rawLine: '' },
    ]),
    ['M1 Foundation for login'],
    'Trailing prose must stay in the dependency name so an unknown milestone is reported, not prefix-matched',
  );
  assert.deepEqual(
    parseRoadmapMilestones(
      '# Roadmap\n\n## Milestones\n\n- [ ] **M1 Foundation**\n- [ ] **M2 API**\n\n## Decisions\n\n- [ ] **D1 Prepare migration**\n',
    ).map(m => m.name),
    ['M1 Foundation', 'M2 API'],
    'A Milestones heading must delimit the milestone section',
  );
  assert.deepEqual(
    parseRoadmapMilestones(
      '# Roadmap\n\n## Этапы\n\n- [ ] **M1 Foundation**\n- [ ] **M2 API**\n\n## Дополнительные решения\n\n- [ ] **D1 Prepare migration**\n',
    ).map(m => m.name),
    ['M1 Foundation', 'M2 API', 'D1 Prepare migration'],
    'Translated headings are not special: only canonical English section names delimit milestones',
  );

  // A nested symlink directory escaping the project is a finding, not silence.
  const nestedEscapeDir = path.join(TEMP_DIR, 'nested-escape');
  ensureSpecProject(nestedEscapeDir);
  const nestedOutsideDir = path.join(TEMP_DIR, 'nested-escape-outside');
  fs.mkdirSync(nestedOutsideDir, { recursive: true });
  fs.writeFileSync(path.join(nestedOutsideDir, 'x.md'), '# x\n');
  let nestedSymlinkOk = false;
  try {
    fs.symlinkSync(nestedOutsideDir, path.join(nestedEscapeDir, '.ai-factory/specs/nested'), process.platform === 'win32' ? 'junction' : 'dir');
    nestedSymlinkOk = true;
  } catch (err) {
    nestedSymlinkOk = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping nested escape symlink test`);
  }
  if (nestedSymlinkOk) {
    const nestedEscapeCheck = await checkSpecs(nestedEscapeDir);
    assert.ok(
      nestedEscapeCheck.findings.some(f => f.code === 'spec-path-escape'),
      `An escaping nested symlink directory must be reported, got: ${JSON.stringify(nestedEscapeCheck.findings)}`,
    );
  }

  // A broken spec symlink must not be silently omitted by hash/pin consumers.
  const brokenLinkDir = path.join(TEMP_DIR, 'broken-spec-symlink');
  ensureSpecProject(brokenLinkDir);
  writeOverview(brokenLinkDir);
  let brokenLinkOk = false;
  try {
    fs.symlinkSync(path.join(brokenLinkDir, 'missing-target.md'), path.join(brokenLinkDir, '.ai-factory/specs/02-broken.md'));
    brokenLinkOk = true;
  } catch (err) {
    brokenLinkOk = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping broken spec symlink test`);
  }
  if (brokenLinkOk) {
    const brokenCheck = await checkSpecs(brokenLinkDir);
    assert.ok(
      brokenCheck.findings.some(f => f.code === 'spec-broken-symlink'),
      `spec check must warn about a broken symlink, got: ${JSON.stringify(brokenCheck.findings)}`,
    );
    const brokenHashRes = await runSpecCliInProcess(brokenLinkDir, ['hash']);
    assert.equal(brokenHashRes.status, 1, 'spec hash must fail on a broken spec symlink instead of omitting it');
    assert.ok(/broken/i.test(brokenHashRes.stderr), `spec hash must explain the broken symlink, got: ${brokenHashRes.stderr}`);
  }

  // Every documented finding code has at least one asserted emission.
  const specFixtureHeader = (id, status = 'accepted', extra = '') => specHeader({ id, status, extra });
  const assertFinding = async (dir, code, label) => expectFinding(await checkSpecs(dir), code, () => true, label);

  const invalidOverviewDir = path.join(TEMP_DIR, 'finding-invalid-overview');
  ensureSpecProject(invalidOverviewDir);
  writeSpecFile(invalidOverviewDir, '00-overview.md', '# Overview without marker or type\n');
  await assertFinding(invalidOverviewDir, 'spec-invalid-overview', 'unmarked 00-overview');

  const overviewMissingDir = path.join(TEMP_DIR, 'finding-overview-missing');
  ensureSpecProject(overviewMissingDir);
  writeSpecFile(overviewMissingDir, '01-core.md', `${specFixtureHeader('spec-core')}## 6. Requirements\n- \`SPEC-CORE-REQ-001\` [MVP]: THE SYSTEM SHALL work.\n`);
  await assertFinding(overviewMissingDir, 'spec-overview-missing', 'context without overview');

  const missingIdDir = path.join(TEMP_DIR, 'finding-missing-id');
  ensureSpecProject(missingIdDir);
  writeSpecFile(missingIdDir, '01-core.md', `---\ntype: spec\nstatus: accepted\nversion: 1.0.0\nowners: [product]\n---\n<!-- aif:spec-mode:modular -->\n## 6. Requirements\n- \`SPEC-CORE-REQ-001\` [MVP]: THE SYSTEM SHALL work.\n`);
  await assertFinding(missingIdDir, 'spec-missing-id', 'frontmatter without id');

  const sectionMissingDir = path.join(TEMP_DIR, 'finding-section-missing');
  ensureSpecProject(sectionMissingDir);
  writeSpecFile(sectionMissingDir, '00-overview.md', `${specFixtureHeader('spec-overview')}## 1. Product Goal\nNo scope register here.\n`);
  await assertFinding(sectionMissingDir, 'spec-section-missing', 'overview without Master Scope Register');

  const extMissingLinksDir = path.join(TEMP_DIR, 'finding-ext-missing-links');
  ensureSpecProject(extMissingLinksDir);
  writeSpecFile(extMissingLinksDir, '00-overview.md', `${specFixtureHeader('spec-overview')}## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Ext | \`[Backlog + extension point]\` | \`SPEC-CORE-REQ-001\` | \`HookPort\` | Backlog |
`);
  writeSpecFile(extMissingLinksDir, '01-core.md', `${specFixtureHeader('spec-core')}## 6. Requirements\n- \`SPEC-CORE-REQ-001\` [Backlog]: THE SYSTEM SHALL work.\n`);
  await assertFinding(extMissingLinksDir, 'spec-ext-missing-links', 'extension capability without EXT link');

  const capStatusDir = path.join(TEMP_DIR, 'finding-cap-status');
  ensureSpecProject(capStatusDir);
  writeSpecFile(capStatusDir, '00-overview.md', `${specFixtureHeader('spec-overview')}## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Core | \`[MVP]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | M1 |
`);
  writeSpecFile(capStatusDir, '01-core.md', `${specFixtureHeader('spec-core')}## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | Core | \`[Backlog]\` | \`SPEC-CORE-REQ-001, SPEC-CORE-AC-001\` | — | mismatch |
## 6. Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: THE SYSTEM SHALL work.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
## 8. Open Questions
<!-- aif:section:open-questions -->
- None
`);
  await assertFinding(capStatusDir, 'spec-cap-status-mismatch', 'Layer 3 status disagrees with overview');

  const pinSupersededDir = path.join(TEMP_DIR, 'finding-pin-superseded');
  ensureSpecProject(pinSupersededDir);
  writeSpecFile(pinSupersededDir, '01-core.md', `${specFixtureHeader('spec-core')}## 6. Requirements\n- \`SPEC-CORE-REQ-001\` [MVP]: THE SYSTEM SHALL work.\n`);
  writeSpecFile(pinSupersededDir, '02-old.md', `${specFixtureHeader('spec-old', 'superseded', 'supersedes: [spec-core]\n')}## 6. Requirements\n- \`SPEC-OLD-REQ-001\` [MVP]: THE SYSTEM SHALL stop.\n`);
  writePlanFile(pinSupersededDir, 'pinned.md', '# Pinned\n\n## Spec Context\nSpecs:\n- `.ai-factory/specs/02-old.md` (Version: 1.0.0, Status: superseded, SHA256: unverified)\n\n## Tasks\n- [ ] Task 1\n');
  await assertFinding(pinSupersededDir, 'spec-superseded', 'plan pins a superseded spec');

  // --- from 07-review-audit-regressions.mjs:2666 ---
  // 51. A ROADMAP milestone that depends on itself is reported.
  const selfDepDir = path.join(TEMP_DIR, 'roadmap-self-dependency');
  ensureSpecProject(selfDepDir);
  writeOverview(selfDepDir);
  writeRoadmap(selfDepDir, '# Roadmap\n\n## Milestones\n- [ ] **M1 Foundation** (Specs: `SPEC-AUTH-CAP-001`) depends on M1 Foundation\n');
  const selfDepReport = await checkSpecs(selfDepDir);
  assert.ok(
    selfDepReport.findings.some(f => f.code === 'spec-milestone-dependency-order' && /itself/.test(f.message)),
    `A self-dependent milestone must be reported: ${JSON.stringify(selfDepReport.findings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:2947 ---
  // 64. Milestone resolution strips markdown/quote formatting from both sides.
  const milestoneEntries = parseRoadmapMilestones('- [ ] **M1 `Core` Auth** - Login\n- [ ] **"Quoted" Milestone**\n');
  assert.equal(
    resolveRoadmapMilestone(milestoneEntries, 'M1 Core Auth')?.name,
    'M1 `Core` Auth',
    'A target without backticks must resolve a backticked milestone',
  );
  assert.equal(
    resolveRoadmapMilestone(milestoneEntries, 'Quoted Milestone')?.name,
    '"Quoted" Milestone',
    'A target without quotes must resolve a quoted milestone',
  );

  // Milestone resolution: whitespace after a code separator and parenthesized subtitles.
  const separatorEntries = parseRoadmapMilestones('- [ ] **M1: Foundation**\n- [ ] **M2 API**\n');
  assert.equal(
    resolveRoadmapMilestone(separatorEntries, 'M1')?.name,
    'M1: Foundation',
    'A code target must resolve `M1: Foundation` (space after the colon)',
  );
  const subtitleEntries = parseRoadmapMilestones('- [ ] **M1 Foundation**\n- [ ] **M2 API**\n');
  assert.equal(
    resolveRoadmapMilestone(subtitleEntries, 'M1 (Core)')?.name,
    'M1 Foundation',
    '`M1 (Core)` must resolve the unique `M1 Foundation` milestone by its bare code',
  );
  assert.deepEqual(
    extractRoadmapMilestoneDependencies('- [ ] **M2 API** — Auth (depends on M1 (Core))', subtitleEntries),
    ['M1 (Core)'],
    'A parenthesized subtitle must stay in the extracted dependency text',
  );
  assert.equal(
    resolveRoadmapMilestone(subtitleEntries, extractRoadmapMilestoneDependencies('- [ ] **M2 API** — Auth (depends on M1 (Core))', subtitleEntries)[0])?.name,
    'M1 Foundation',
    'The extracted `M1 (Core)` dependency must resolve to `M1 Foundation`',
  );
  const ambiguousSubtitleEntries = parseRoadmapMilestones('- [ ] **M1 Foundation**\n- [ ] **M1 Billing**\n');
  assert.equal(
    resolveRoadmapMilestone(ambiguousSubtitleEntries, 'M1 (Core)'),
    undefined,
    'A parenthesized subtitle must not resolve when the bare code is ambiguous',
  );

  // End-to-end: `depends on M1 (Core)` against `M1 Foundation` must not warn.
  const parenDepDir = path.join(TEMP_DIR, 'roadmap-paren-dependency');
  ensureSpecProject(parenDepDir);
  writeOverview(parenDepDir);
  writeRoadmap(parenDepDir, '# Roadmap\n\n## Milestones\n- [ ] **M1 Foundation** (Specs: `SPEC-AUTH-CAP-001`)\n- [ ] **M2 API** (Specs: `SPEC-AUTH-CAP-002`) depends on M1 (Core)\n');
  const parenDepReport = await checkSpecs(parenDepDir);
  assert.ok(
    !parenDepReport.findings.some(f => f.code === 'spec-roadmap-mismatch' || f.code === 'spec-milestone-dependency-order'),
    `A parenthesized milestone subtitle must resolve without roadmap findings: ${JSON.stringify(parenDepReport.findings)}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:305 ---
  // 68c. Duplicate frontmatter ID alongside a superseded context must still resolve milestone
  // ordering against the active context rather than the superseded file.
  const dupMilestoneDir = path.join(TEMP_DIR, 'superseded-dup-milestone-order');
  ensureSpecProject(dupMilestoneDir);
  writeRoadmap(dupMilestoneDir, '- [ ] **M1 Foundation** — Core\n- [ ] **M2 Core** — Auth\n');
  writeSpecFile(dupMilestoneDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [core]
---
<!-- aif:spec-mode:modular -->
## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [02-auth.md](02-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`BILLING\` | [03-billing.md](03-billing.md) | Billing | Standard | \`accepted\` |

## 5. Master Scope Register <!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M2 Core |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Bill | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M1 Foundation |
`);
  writeSpecFile(dupMilestoneDir, '01-auth-old.md', `---
id: spec-auth
type: spec
status: superseded
version: 1.0.0
owners: [core]
supersedes: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## Acceptance Criteria <!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
`);
  writeSpecFile(dupMilestoneDir, '02-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 2.0.0
owners: [core]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL work.
## Acceptance Criteria <!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeSpecFile(dupMilestoneDir, '03-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
owners: [core]
depends_on: [spec-auth]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-BILLING-REQ-001\` [MVP]: THE SYSTEM SHALL bill.
## Acceptance Criteria <!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const dupMilestoneReport = await checkSpecs(dupMilestoneDir);
  assert.ok(
    dupMilestoneReport.findings.some(
      f => f.code === 'spec-milestone-dependency-order' && f.file?.endsWith('03-billing.md'),
    ),
    `Milestone order check must use active context id even when a superseded file shares the same id: ${JSON.stringify(dupMilestoneReport.findings)}`,
  );

  // ## Completed table counts as existing for Target Milestone and is excluded from dependency-order warnings
  const completedMsDir = path.join(TEMP_DIR, 'roadmap-completed-table');
  ensureSpecProject(completedMsDir);
  writeRoadmap(completedMsDir, `# Project Roadmap

## Milestones

- [ ] **M2 Billing** — Billing (depends on M1 Auth)

## Completed

| Milestone | Date |
|---|---|
| M1 Auth | 2026-12-01 |
`);
  writeSpecFile(completedMsDir, '00-overview.md', `---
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
| 02 | \`BILL\` | [02-bill.md](02-bill.md) | Billing | Standard | accepted |
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 Auth |
| \`SPEC-BILL-CAP-001\` | \`BILL\` | Invoice | \`[MVP]\` | \`SPEC-BILL-REQ-001, SPEC-BILL-AC-001\` | — | M2 Billing |
`);
  const mkCtx = (id, code, dep) => `---
id: ${id}
type: spec
status: accepted
version: 1.0.0
depends_on: [${dep}]
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3
<!-- aif:section:extensions -->
## 6. Requirements
- \`SPEC-${code}-REQ-001\` [MVP]: THE SYSTEM SHALL run.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-${code}-AC-001\` | \`SPEC-${code}-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
## 8. Open Questions
<!-- aif:section:open-questions -->
- None
## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author | Summary |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | ok |
`;
  writeSpecFile(completedMsDir, '01-auth.md', mkCtx('spec-auth', 'AUTH', 'spec-overview'));
  writeSpecFile(completedMsDir, '02-bill.md', mkCtx('spec-bill', 'BILL', 'spec-auth'));
  const completedMsCheck = await checkSpecs(completedMsDir);
  assert.ok(
    !completedMsCheck.findings.some(f => f.code === 'spec-roadmap-mismatch'),
    `Target Milestone present in ## Completed must not emit spec-roadmap-mismatch: ${JSON.stringify(completedMsCheck.findings)}`,
  );
  assert.ok(
    !completedMsCheck.findings.some(f => f.code === 'spec-milestone-dependency-order'),
    `Completed milestones must be excluded from spec-milestone-dependency-order: ${JSON.stringify(completedMsCheck.findings)}`,
  );
}
