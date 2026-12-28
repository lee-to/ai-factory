// Covers: spec check content: IDs, graph, lifecycle, metadata, EARS, changelog content, open questions, overrides, APP context
// Moved from: 01-structure-and-contracts, 03-review-regressions, 04-audit-fixes-and-impact, 06-scope-and-metadata-checks, 07-review-audit-regressions, 07b-app-context-and-lifecycle, 08-audit-and-review-fixes
import { createLineDiagDir, createSpecFixtures, IDENTITY_PLAN_REL as identityPlanRel, pinRef, specHeader } from './spec-test-fixtures.mjs';

export async function runCheckSpecContent(ctx, shared = {}) {
  const { ROOT_DIR, TEMP_DIR, analyzeSpecImpact, assert, assertSkillAuthorizesSpecTooling, checkPlanSpecPins, checkSpecs, cliPath, computeSpecHash, countOpenQuestions, ensurePlansDir, ensureSpecProject, ensureSpecsDir, execFileSync, expectNoFinding, extractDeclaredSpecIds, extractSectionsOutsideFences, extractSpecTokens, findFinding: findFindingShared, findLineNumber, findMalformedAcceptanceCriteriaRows, fs, isActiveSpecContent, normalizeSpecForHash, parseAcceptanceCriteriaRows, parsePlanSpecContext, parseSpecFrontmatter, path, pinPlanSpecContext, read, readPlanAndPhaseTokens, runSpecCliInProcess, traceSpecs, writeConfig, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { changelogGuardDir, injectionPlan, scopedDir } = shared;
  const { auditArtifactsCommand } = await import('../../dist/cli/commands/audit-artifacts.js');
  const { evaluatePlanSpecPinRef } = await import('../../dist/core/spec/plan-scan.js');
  const { scanMarkdownLines } = await import('../../dist/core/spec/markdown.js');

  // --- from 01-structure-and-contracts.mjs:729 ---
  // 11. Localized Russian specs with section anchors, table column counting, and checkbox/HR open-question filtering
  const fullDir = path.join(TEMP_DIR, 'ru-spec-fixture');
  ensureSpecProject(fullDir);
  const fullOverview = `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
affects: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Specification Overview

## 3. Contexts Map <!-- aif:section:contexts-map -->
| # | ID | File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Authentication | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 Foundation |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog]\` | — | promote to [MVP] later | Backlog |

## 7. Spec Changelog <!-- aif:section:changelog -->
<!-- aif:section:changelog -->
| Version | Date | Author | Changes | Artifacts |
|---|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial version | — |
`;
  const fullAuth = `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Context: Authentication

## 4. Layer 3 - Extensions
<!-- aif:section:extensions -->
| ID | Capability | Status | Requirements | Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core login |
| \`SPEC-AUTH-CAP-002\` | SSO | \`[Backlog]\` | — | — | Promote to \`[MVP]\` later |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN a user submits a password, THE SYSTEM SHALL verify the hash.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Reqs | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** user **When** login **Then** ok | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- [x] Resolved question about the token format
---

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial auth context |
`;
  writeSpecFile(fullDir, '00-overview.md', fullOverview);
  writeSpecFile(fullDir, '01-auth.md', fullAuth);
  writeRoadmap(fullDir, '- [ ] **M1 Foundation** — Login\n');
  const fullHashes = JSON.parse(execFileSync(process.execPath, [
    cliPath,
    'spec', 'hash', '--json',
    '.ai-factory/specs/00-overview.md',
    '.ai-factory/specs/01-auth.md',
  ], { cwd: fullDir, encoding: 'utf8' }));
  writePlanFile(fullDir, 'auth.md', `# Plan
## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: ${fullHashes.files[0].sha256})
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: ${fullHashes.files[1].sha256})
`);
  const fullCheck = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: fullDir,
    encoding: 'utf8',
  }));
  assert.equal(fullCheck.status, 'pass', `Full spec fixture must pass strict check: ${JSON.stringify(fullCheck)}`);
  assert.equal(fullCheck.contexts[0].mvpCount, 1, 'Backlog row mentioning [MVP] in Rationale must not count as MVP');
  assert.equal(fullCheck.contexts[0].backlogCount, 1);
  assert.equal(fullCheck.contexts[0].openQuestionsCount, 0, 'Resolved [x] items and --- must not count as open questions');

  // Numbered open question on an accepted spec MUST fail
  writeSpecFile(fullDir, '01-auth.md', fullAuth.replace('- [x] Resolved question about the token format', '1. Unresolved 2FA question'));
  const fullFailReport = await checkSpecs(fullDir);
  assert.equal(fullFailReport.status, 'fail');
  assert.ok(fullFailReport.findings.some(f => f.code === 'spec-accepted-open-questions'));

  // --- from 03-review-regressions.mjs:278 ---
  // 19. Regression tests for review findings (hash fencing/pre-heading, trace shared NFRs, superseded checks, CLI empty selectors)
  const fencedMarkerSpec = `---
id: spec-fenced-marker
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

## 1. Rules
\`\`\`markdown
<!-- aif:section:changelog -->
Example changelog block
\`\`\`
- \`SPEC-CORE-REQ-001\` [MVP]: Rule A.

<!-- aif:section:changelog -->

## 7. History <!-- aif:section:changelog -->
| Version | Summary |
|---|---|
| 1.0.0 | Initial entry |
`;
  const fencedNorm = normalizeSpecForHash(fencedMarkerSpec);
  assert.ok(fencedNorm.includes('SPEC-CORE-REQ-001'),
    'Fenced <!-- aif:section:changelog --> and blank-line pre-heading changelog marker must not strip normative section 1');
  assert.ok(!fencedNorm.includes('Initial entry'),
    'Pre-heading <!-- aif:section:changelog --> followed by a blank line must still strip the changelog section');
  assert.notEqual(
    computeSpecHash(fencedMarkerSpec),
    computeSpecHash(fencedMarkerSpec.replace('Rule A.', 'Rule B.')),
    'Normative edit in section containing fenced changelog marker must change hash',
  );
  assert.equal(
    computeSpecHash(fencedMarkerSpec),
    computeSpecHash(fencedMarkerSpec.replace('Initial entry', 'Updated entry')),
    'Editing changelog preceded by blank-line marker must not change hash',
  );

  // Shared cross-cutting SPEC-APP-NFR-* across multiple [MVP] CAPs must not cause false-positive coverage
  const sharedNfrDir = path.join(TEMP_DIR, 'shared-nfr-trace');
  ensureSpecProject(sharedNfrDir);
  writeSpecFile(sharedNfrDir, '00-overview.md', `---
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
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-APP-NFR-102\` | — | M1 |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001, SPEC-APP-NFR-102\` | — | M2 |
| \`SPEC-BILLING-CAP-002\` | \`BILLING\` | TaxExt | \`[Backlog + extension point]\` | \`SPEC-BILLING-EXT-001, SPEC-BILLING-AC-002\` | \`TaxPort\` | Backlog |

## 6. Cross-Cutting NFRs
- \`SPEC-APP-NFR-102\` [MVP]: THE SYSTEM SHALL validate inputs.
`);
  writeSpecFile(sharedNfrDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
  - \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login runs, THE SYSTEM SHALL verify credentials.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeSpecFile(sharedNfrDir, '02-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
1. \`SPEC-BILLING-REQ-001\` [MVP]: WHEN invoicing, THE SYSTEM SHALL persist total.
- \`SPEC-BILLING-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`TaxPort\`.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  // Superseded context carries Extension-Contract AC for SPEC-BILLING-EXT-001 and an obsolete broken AC link
  writeSpecFile(sharedNfrDir, '03-old-billing.md', `---
id: spec-old-billing
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-billing]
---
<!-- aif:spec-mode:modular -->
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-002\` | \`SPEC-BILLING-EXT-001\` | \`Extension-Contract\` | **Given** p **When** c **Then** ok | \`unit\` |
| \`SPEC-OLD-AC-001\` | \`SPEC-DELETED-REQ-999\` | \`Positive\` | **Given** x **When** y **Then** z | \`unit\` |
`);
  writeRoadmap(sharedNfrDir, '- [ ] **M1** — Auth\n- [ ] **M2** — Billing\n');
  writePlanFile(sharedNfrDir, 'auth-only.md', `# Auth Plan

## 1. Tasks
- [ ] Task 1: Implement SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, and SPEC-APP-NFR-102
`);
  const sharedNfrTrace = await traceSpecs(sharedNfrDir);
  assert.deepEqual(
    sharedNfrTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.sharedReqs,
    ['SPEC-APP-NFR-102'],
    'Shared global NFRs must be reported instead of silently excluded from plan attribution',
  );
  assert.equal(sharedNfrTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.coverage, 'covered',
    'SPEC-AUTH-CAP-001 referenced via indented REQ in ## 1. Tasks must be covered');
  assert.equal(sharedNfrTrace.capabilities.find(c => c.capId === 'SPEC-BILLING-CAP-001')?.coverage, 'partial',
    'Shared SPEC-APP-NFR-102 in Auth plan must not mark unimplemented SPEC-BILLING-CAP-001 as covered');

  const supAcCheck = await checkSpecs(sharedNfrDir);
  assert.ok(
    supAcCheck.findings.some(f => f.code === 'spec-ext-missing-ac' && f.id === 'SPEC-BILLING-CAP-002'),
    'Superseded context Extension-Contract AC must not satisfy active overview EXT contract',
  );
  assert.ok(
    !supAcCheck.findings.some(f => f.file?.endsWith('03-old-billing.md') && f.code === 'spec-broken-link'),
    'Superseded context AC links must not trigger active spec-broken-link failures',
  );

  // Superseded 00-overview.md must not produce spec-unindexed-context or spec-unknown-cap in checkSpecs
  const supOvCheckDir = path.join(TEMP_DIR, 'sup-overview-check');
  ensureSpecsDir(supOvCheckDir);
  writeSpecFile(supOvCheckDir, '00-overview.md', `---
id: spec-overview
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-v0]
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-OLD-CAP-001\` | \`OLD\` | Old | \`[MVP]\` | \`SPEC-OLD-REQ-001\` | — | M1 |
`);
  writeSpecFile(supOvCheckDir, '01-new.md', `---
id: spec-new
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-NEW-CAP-001\` | New | \`[MVP]\` | \`SPEC-NEW-REQ-001, SPEC-NEW-AC-001\` | — | Active |
## 6. Requirements
- \`SPEC-NEW-REQ-001\` [MVP]: Rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-NEW-AC-001\` | \`SPEC-NEW-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const supOvReport = await checkSpecs(supOvCheckDir);
  assert.ok(
    !supOvReport.findings.some(f => f.code === 'spec-unindexed-context' || f.code === 'spec-unknown-cap'),
    `Superseded 00-overview.md must not emit spec-unindexed-context/spec-unknown-cap, got: ${JSON.stringify(supOvReport.findings)}`,
  );

  // All-superseded spec suite under workflow.spec_policy: required must emit spec-inactive-dir in checkSpecs
  const allSupDir = path.join(TEMP_DIR, 'all-superseded-required');
  ensureSpecsDir(allSupDir);
  writeConfig(allSupDir, 'workflow:\n  spec_policy: required\n');
  writeSpecFile(allSupDir, '00-overview.md', `---
id: spec-overview-old
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-v0]
---
<!-- aif:spec-mode:modular -->
`);
  const allSupCheck = await checkSpecs(allSupDir);
  assert.equal(allSupCheck.status, 'fail', 'All-superseded spec suite under spec_policy: required must fail checkSpecs');
  assert.ok(
    allSupCheck.findings.some(f => f.level === 'fail' && f.code === 'spec-inactive-dir'),
    `Expected fail [spec-inactive-dir] for all-superseded suite, got: ${JSON.stringify(allSupCheck.findings)}`,
  );

  // Empty --context "" or --specs "" in spec pin must fail explicitly instead of pinning all specs
  const emptyCtxRes = await runSpecCliInProcess(scopedDir, ['pin', identityPlanRel, '--context', '', '--dry-run']);
  assert.equal(emptyCtxRes.status, 1, 'spec pin --context "" must fail with exit code 1');

  const emptySpecsRes = await runSpecCliInProcess(scopedDir, ['pin', identityPlanRel, '--specs', '', '--dry-run']);
  assert.equal(emptySpecsRes.status, 1, 'spec pin --specs "" must fail with exit code 1');

  // Comma-separated --specs paths carrying directory separators must split into a list
  const csvPlanRel = '.ai-factory/plans/csv-specs.md';
  fs.writeFileSync(path.join(scopedDir, csvPlanRel), '# CSV Plan\n\n## Tasks\n- [ ] Task 1\n');
  const csvSpecsRes = await runSpecCliInProcess(scopedDir, [
    'pin', csvPlanRel,
    '--specs', '.ai-factory/specs/00-overview.md,.ai-factory/specs/01-auth.md',
    '--dry-run', '--json',
  ]);
  assert.equal(csvSpecsRes.status, 0, `spec pin --specs <csv paths> must succeed, got:\n${csvSpecsRes.stdout}\n${csvSpecsRes.stderr}`);
  const csvPinReport = JSON.parse(csvSpecsRes.stdout);
  assert.ok(
    csvPinReport.pinned.some(p => p.file.endsWith('00-overview.md')) &&
      csvPinReport.pinned.some(p => p.file.endsWith('01-auth.md')),
    `Comma-separated --specs must pin both paths, got: ${JSON.stringify(csvPinReport.pinned)}`,
  );

  // Pre-heading prose clears pending section tag, and empty section tag does not leak to following section
  const tagLeakDir = path.join(TEMP_DIR, 'section-tag-leak');
  ensureSpecsDir(tagLeakDir);
  writeSpecFile(tagLeakDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
<!-- aif:section:scope-register -->
Introductory prose resets any earlier stray section marker.

## 1. Summary
| Col | Val |
|---|---|
| A | B |

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`TAG\` | [01-tag.md](01-tag.md) | Tag | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-TAG-CAP-001\` | \`TAG\` | Feature | \`[MVP]\` | \`SPEC-TAG-REQ-001, SPEC-TAG-AC-001\` | — | M1 |
`);
  writeSpecFile(tagLeakDir, '01-tag.md', `---
id: spec-tag
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 1. Empty Intro
<!-- aif:section:extensions -->

## 2. Unrelated Table
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-TAG-CAP-001\` | Feature | \`[MVP]\` | \`SPEC-TAG-REQ-001, SPEC-TAG-AC-001\` | — | Ok |

## 6. Requirements
- \`SPEC-TAG-REQ-001\` [MVP]: THE SYSTEM SHALL apply the tag rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-TAG-AC-001\` | \`SPEC-TAG-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial tag context |
`);
  writeRoadmap(tagLeakDir, '- [ ] **M1** — Tag\n');
  const tagLeakCheck = await checkSpecs(tagLeakDir);
  assert.equal(tagLeakCheck.status, 'pass', `Section tag non-leakage fixture must pass checkSpecs: ${JSON.stringify(tagLeakCheck.findings)}`);
  assert.equal(tagLeakCheck.contexts[0].mvpCount, 0, 'Empty section with <!-- aif:section:extensions --> must not count rows from following section');

  // GitHub notice escaping on clean spec check --format github
  const pctSpecDir = path.join(tagLeakDir, 'specs%100');
  fs.mkdirSync(pctSpecDir, { recursive: true });
  fs.copyFileSync(path.join(tagLeakDir, '.ai-factory/specs/00-overview.md'), path.join(pctSpecDir, '00-overview.md'));
  fs.copyFileSync(path.join(tagLeakDir, '.ai-factory/specs/01-tag.md'), path.join(pctSpecDir, '01-tag.md'));
  const ghNoticeRes = await runSpecCliInProcess(tagLeakDir, ['check', '--dir', 'specs%100', '--format', 'github']);
  assert.equal(ghNoticeRes.status, 0);
  assert.ok(ghNoticeRes.stdout.includes('::notice title=spec-check::PASS (specs%25100): 1 context(s) verified.'),
    `GitHub notice must escape % in specsDir, got: ${ghNoticeRes.stdout}`);

  // In-project symlinked ultra bundle directory in plansDir is checked and traced
  const sharedUltraTarget = path.join(tagLeakDir, 'shared-ultra-bundle');
  ensurePlansDir(tagLeakDir);
  fs.mkdirSync(sharedUltraTarget, { recursive: true });
  fs.writeFileSync(path.join(sharedUltraTarget, 'index.md'), `<!-- aif:plan-mode:ultra -->
# Shared Ultra
## Phase Index
1. [Phase 1](phase-01.md) — Task 1
`);
  fs.writeFileSync(path.join(sharedUltraTarget, 'phase-01.md'), `## Task 1: Tag
Implements SPEC-TAG-REQ-001 and SPEC-TAG-AC-001.
`);
  let ultraDirSymlinkOk = false;
  try {
    fs.symlinkSync(
      sharedUltraTarget,
      path.join(tagLeakDir, '.ai-factory/plans/linked-ultra'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    ultraDirSymlinkOk = true;
  } catch (err) {
    ultraDirSymlinkOk = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping symlinked ultra bundle trace test`);
  }
  if (ultraDirSymlinkOk) {
    const symUltraTrace = await traceSpecs(tagLeakDir);
    assert.equal(symUltraTrace.summary.mvpCovered, 1, 'In-project symlinked ultra bundle directory must be traced');
  }

  // Empty non-standard changelog section must strip itself and preserve the following normative section
  const emptyChangelogSpec = `---
id: spec-empty-changelog
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

## 7. Change History <!-- aif:section:changelog -->
<!-- aif:section:changelog -->

## 8. Rules
- \`SPEC-TAG-REQ-001\` [MVP]: Normative rule must remain.
`;
  const emptyChangelogNorm = normalizeSpecForHash(emptyChangelogSpec);
  assert.ok(emptyChangelogNorm.includes('Normative rule must remain.'),
    'Empty non-standard changelog section must not strip the following normative section');
  assert.ok(!emptyChangelogNorm.includes('Change History'),
    'Empty non-standard changelog section marked with <!-- aif:section:changelog --> must itself be stripped');

  // Task H2 heading with SPEC-* token (without body repetition) must trace MVP coverage,
  // while negative Task H2 heading must not flag leaked
  const headingTraceDir = path.join(TEMP_DIR, 'task-heading-trace');
  ensureSpecsDir(headingTraceDir);
  fs.mkdirSync(path.join(headingTraceDir, '.ai-factory/plans/u1'), { recursive: true });
  writeSpecFile(headingTraceDir, '00-overview.md', `---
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
| \`SPEC-H-CAP-001\` | \`H\` | Covered | \`[MVP]\` | \`SPEC-H-REQ-001, SPEC-H-AC-001\` | — | M1 |
| \`SPEC-H-CAP-002\` | \`H\` | Deferred | \`[Backlog]\` | — | — | Backlog |
`);
  writeSpecFile(headingTraceDir, '01-h.md', `---
id: spec-h
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-H-REQ-001\` [MVP]: Rule.
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-H-AC-001\` | \`SPEC-H-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writePlanFile(headingTraceDir, 'u1/index.md', `<!-- aif:plan-mode:ultra -->
# Ultra Heading Trace
## Phase Index
1. [Phase 1](phase-01.md) — Tasks 1-2
`);
  writePlanFile(headingTraceDir, 'u1/phase-01.md', `## Task 1: Implement SPEC-H-REQ-001 and SPEC-H-AC-001
### Intent
Details without repeating IDs.

## Task 2: Do not implement SPEC-H-CAP-002
### Intent
Guardrail only.
`);
  const headingTrace = await traceSpecs(headingTraceDir);
  assert.equal(headingTrace.summary.mvpCovered, 1, 'SPEC-* tokens in ## Task N: heading must count toward MVP coverage');
  assert.equal(headingTrace.summary.leaked, 0, 'Negative ## Task N: heading ("Do not implement SPEC-...") must not trigger leaked');

  // Empty --format "" must fail explicitly
  const emptyFormatRes = await runSpecCliInProcess(headingTraceDir, ['check', '--format', '']);
  assert.equal(emptyFormatRes.status, 1, 'spec check --format "" must fail with exit code 1');

  // Broken escaping symlink in ## Spec Context / --specs (skipped gracefully if OS denies unprivileged symlinks)
  let brokenSymlinkCreated = false;
  const brokenSpecLink = path.join(headingTraceDir, 'broken-escape.md');
  try {
    fs.symlinkSync(path.join(TEMP_DIR, 'nonexistent-outside-target.md'), brokenSpecLink);
    brokenSymlinkCreated = true;
  } catch (err) {
    brokenSymlinkCreated = false;
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping broken escaping symlink test`);
  }
  if (brokenSymlinkCreated) {
    writePlanFile(headingTraceDir, 'broken-ref.md', `# Broken Ref
## Spec Context
Specs:
- \`broken-escape.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
`);
    const brokenRefCheck = await checkSpecs(headingTraceDir);
    assert.ok(
      brokenRefCheck.findings.some(f => f.file === '.ai-factory/plans/broken-ref.md' && f.code === 'spec-path-escape'),
      'Broken symlink in ## Spec Context must report spec-path-escape',
    );
    await assert.rejects(
      pinPlanSpecContext(headingTraceDir, '.ai-factory/plans/broken-ref.md', { specs: ['broken-escape.md'] }),
      /broken or escaping symlink/,
      'pinPlanSpecContext --specs must reject broken symlink',
    );
    await assert.rejects(
      pinPlanSpecContext(headingTraceDir, '.ai-factory/plans/broken-ref.md'),
      /broken or escaping symlink/,
      'pinPlanSpecContext refresh mode must reject broken symlink instead of falling back',
    );
  }

  // Refresh-mode pinPlanSpecContext must also reject explicit .. path-escape in ## Spec Context
  writePlanFile(headingTraceDir, 'escape-ref.md', `# Escape Ref
## Spec Context
Specs:
- \`../outside.md\` (Version: 1.0.0, Status: accepted, SHA256: ${'a'.repeat(64)})
`);
  await assert.rejects(
    pinPlanSpecContext(headingTraceDir, '.ai-factory/plans/escape-ref.md'),
    /escapes project directory/,
    'pinPlanSpecContext refresh mode must reject .. path escape instead of falling back',
  );

  // --- from 04-audit-fixes-and-impact.mjs:312 ---
  // 27. P2 & P3 Audit Fixes: token-boundary milestone/index checks, escaped/inline-code pipe table parsing,
  //     frontmatter comment/quote normalization parity, duplicate CAP owner, spec-version-stale, --fail-on,
  //     line= github annotations, trace implementationState + byMilestone + markdown/mermaid formats,
  //     pin --check --all-plans, spec impact, and schemas/spec-reports.schema.json.
  assert.doesNotThrow(
    () => JSON.parse(read('schemas/spec-reports.schema.json')),
    'schemas/spec-reports.schema.json must be valid JSON',
  );
  const specUpdateDoc = read('skills/aif-roadmap/references/SPEC-UPDATE-AND-AUDIT.md');
  assert.ok(
    !specUpdateDoc.includes('preserves section anchors (`<!-- aif:section:scope-register -->`'),
    'SPEC-UPDATE-AND-AUDIT.md must not claim context files require scope-register anchor',
  );

  // Frontmatter quote & inline comment normalization parity
  const fmVariantA = `---\nid: spec-fm\ntype: spec\nstatus: accepted\nowners: [product]\ndepends_on: ["spec-overview"] # primary dep\nversion: 1.0.0\n---\n<!-- aif:spec-mode:modular -->\n\n## 1. Rules\n- \`SPEC-FM-REQ-001\` [MVP]: Rule.\n`;
  const fmVariantB = `---\nid: "spec-fm" # artifact id\ntype: spec\nstatus: accepted\nowners: [ops]\ndepends_on: [spec-overview]\nversion: 1.0.0\n---\n<!-- aif:spec-mode:modular -->\n\n## 1. Rules\n- \`SPEC-FM-REQ-001\` [MVP]: Rule.\n`;
  assert.equal(
    computeSpecHash(fmVariantA),
    computeSpecHash(fmVariantB),
    'Quoted vs unquoted frontmatter scalars/lists and inline # comments must normalize identically',
  );

  // Substring false-positive prevention (M1 vs M10, 01-auth.md vs 101-auth.md), pipe-in-code table cells,
  // en-dash Layer 3 heading, duplicate CAP owner, and version-stale check.
  const p2Dir = path.join(TEMP_DIR, 'p2-boundary-and-table');
  ensureSpecProject(p2Dir);
  writeRoadmap(p2Dir, '- [ ] **M10** — Later\n');
  writeSpecFile(p2Dir, '00-overview.md', `---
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
| 01 | \`AUTH\` | [101-auth.md](101-auth.md) | Wrong suffix file | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
`);
  writeSpecFile(p2Dir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 – Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL support \`A | B\` and escaped \\| pipe.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** \`A | B\` or \\| **When** run **Then** ok | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial auth context |
`);
  writeSpecFile(p2Dir, '02-dup.md', `---
id: spec-dup
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 – Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Duplicate Claim | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Dup |
`);
  const p2Check = await checkSpecs(p2Dir);
  assert.ok(
    p2Check.findings.some(f => f.code === 'spec-unindexed-context' && f.file?.endsWith('01-auth.md')),
    '01-auth.md must NOT be considered indexed when overview only references 101-auth.md',
  );
  assert.ok(
    p2Check.findings.some(f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-001'),
    'Target Milestone M1 must NOT match M10 in ROADMAP.md',
  );
  assert.ok(
    p2Check.findings.some(f => f.code === 'spec-duplicate-cap-owner' && f.id === 'SPEC-AUTH-CAP-001'),
    'Two active contexts claiming SPEC-AUTH-CAP-001 in Layer 3 (with en-dash heading) must fail with spec-duplicate-cap-owner',
  );
  assert.ok(
    !p2Check.findings.some(f => f.code === 'spec-broken-link' && f.id === 'SPEC-AUTH-AC-001'),
    'Acceptance criteria table row with `A | B` inline code pipe and escaped \\| must parse columns accurately',
  );

  // Remove duplicate context & fix roadmap/index so plan pin/check/trace/impact can be tested cleanly
  fs.rmSync(path.join(p2Dir, '.ai-factory/specs/02-dup.md'));
  writeRoadmap(p2Dir, '- [ ] **M1** — Core\n');
  fs.writeFileSync(
    path.join(p2Dir, '.ai-factory/specs/00-overview.md'),
    fs.readFileSync(path.join(p2Dir, '.ai-factory/specs/00-overview.md'), 'utf8')
      .replace('[101-auth.md](101-auth.md)', '[01-auth.md](01-auth.md)'),
  );
  const p2PlanRel = '.ai-factory/plans/auth-p3.md';
  fs.writeFileSync(path.join(p2Dir, p2PlanRel), `# Auth P3 Plan

## Tasks
- [x] Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
`);
  await pinPlanSpecContext(p2Dir, p2PlanRel);

  // spec pin --check --all-plans passes when up to date
  const pinCheckOk = await checkPlanSpecPins(p2Dir, undefined, { allPlans: true });
  assert.equal(pinCheckOk.status, 'pass', 'checkPlanSpecPins --all-plans must pass on freshly pinned plan');

  // Bump version in 01-auth.md without normative body change -> versionStale tracked in plans[] + pin --check --strict fails
  // (while spec check --strict stays pass for changelog/version-only edits, and spec-drift line= annotation is verified on real drift)
  fs.writeFileSync(
    path.join(p2Dir, '.ai-factory/specs/01-auth.md'),
    fs.readFileSync(path.join(p2Dir, '.ai-factory/specs/01-auth.md'), 'utf8').replace('version: 1.0.0', 'version: 1.1.0'),
  );
  const staleVerCheck = await checkSpecs(p2Dir);
  assert.equal(staleVerCheck.status, 'pass', 'Version-only bump without normative diff must keep spec check passing');
  const stalePlanEntry = staleVerCheck.plans.find(p => p.specFile.endsWith('01-auth.md'));
  assert.equal(stalePlanEntry?.versionStale, true, 'plans[] entry must flag versionStale: true');
  assert.equal(stalePlanEntry?.currentVersion, '1.1.0');

  const pinCheckCliRes = await runSpecCliInProcess(p2Dir, ['pin', '--check', '--all-plans', '--strict']);
  assert.equal(pinCheckCliRes.status, 1, 'spec pin --check --all-plans --strict must exit 1 when version is stale');

  // Normative edit -> spec-drift warning with line=, --fail-on spec-drift exits 1, and github annotation includes line=
  const authSpecText = fs.readFileSync(path.join(p2Dir, '.ai-factory/specs/01-auth.md'), 'utf8');
  fs.writeFileSync(
    path.join(p2Dir, '.ai-factory/specs/01-auth.md'),
    authSpecText.replace('support `A | B`', 'support `A | B | C`'),
  );
  const driftLineCheck = await checkSpecs(p2Dir);
  const driftFinding = driftLineCheck.findings.find(f => f.code === 'spec-drift');
  assert.ok(driftFinding && driftFinding.line && driftFinding.line > 0, 'spec-drift must report finding with line number');

  const failOnRes = await runSpecCliInProcess(p2Dir, ['check', '--fail-on', 'spec-drift', '--format', 'github']);
  assert.equal(failOnRes.status, 1, 'spec check --fail-on spec-drift must exit 1');
  assert.ok(
    failOnRes.stdout.includes(`::error file=.ai-factory/plans/auth-p3.md,line=${driftFinding.line},title=spec-drift::`),
    `--format github must include line= annotation, got: ${failOnRes.stdout}`,
  );
  // Restore normative text before trace/impact assertions
  writeSpecFile(p2Dir, '01-auth.md', authSpecText);

  // Combining positional specsDir with --dir must fail explicitly
  const comboDirRes = await runSpecCliInProcess(p2Dir, ['check', '.ai-factory/specs', '--dir', '.ai-factory/specs']);
  assert.equal(comboDirRes.status, 1, 'Combining positional specsDir and --dir must fail explicitly');

  // spec trace implementationState ('done'), byMilestone, markdown, and mermaid formats
  const p3Trace = await traceSpecs(p2Dir);
  assert.equal(p3Trace.capabilities[0]?.implementationState, 'done', '[x] task covering all REQs/ACs must set implementationState: done');
  assert.equal(p3Trace.summary.byMilestone?.[0]?.milestone, 'M1');
  assert.equal(p3Trace.summary.byMilestone?.[0]?.covered, 1);

  const mdTraceRes = await runSpecCliInProcess(p2Dir, ['trace', '--format', 'markdown']);
  assert.equal(mdTraceRes.status, 0);
  assert.ok(mdTraceRes.stdout.includes('| `SPEC-AUTH-CAP-001` |') && mdTraceRes.stdout.includes('| done |'), 'trace --format markdown must render table');
  const mermaidTraceRes = await runSpecCliInProcess(p2Dir, ['trace', '--format', 'mermaid']);
  assert.equal(mermaidTraceRes.status, 0);
  assert.ok(mermaidTraceRes.stdout.startsWith('flowchart LR') && mermaidTraceRes.stdout.includes('SPEC-AUTH-REQ-001'), 'trace --format mermaid must render flowchart');

  // spec impact analysis
  const impactReport = await analyzeSpecImpact(p2Dir, 'SPEC-AUTH-REQ-001');
  assert.equal(impactReport.found, true);
  assert.deepEqual(impactReport.affectedCapabilities, ['SPEC-AUTH-CAP-001']);
  assert.deepEqual(impactReport.affectedAcs, ['SPEC-AUTH-AC-001']);
  assert.deepEqual(impactReport.affectedPlans, ['.ai-factory/plans/auth-p3.md']);
  const impactCliRes = await runSpecCliInProcess(p2Dir, ['impact', 'SPEC-AUTH-REQ-001', '--json']);
  assert.equal(impactCliRes.status, 0);
  const impactCliOut = JSON.parse(impactCliRes.stdout);
  assert.equal(impactCliOut.found, true);
  assert.deepEqual(impactCliOut.affectedPlans, ['.ai-factory/plans/auth-p3.md']);

  // --- from 06-scope-and-metadata-checks.mjs:5 ---
  const lineDiagDir = createLineDiagDir(ctx, 'line-diagnostics');
  const reportSchema = JSON.parse(read('schemas/spec-reports.schema.json'));
  writeSpecFile(lineDiagDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.

## Layer 3 — Extensions
| Bad | Columns |
|---|---|
| x | y |

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
<!-- SPEC-CORE-AC-001 in comment -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-999\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |

## Open Questions
- Unresolved question?
`);
  fs.writeFileSync(
    path.join(lineDiagDir, '.ai-factory/plans/no-ctx.md'),
    '# Missing Spec Context Plan\n\n## Tasks\n- [ ] Implement SPEC-CORE-REQ-001\n',
  );
  const lineDiagReport = await checkSpecs(lineDiagDir);
  const findFinding = (code, fileSuffix) =>
    findFindingShared(lineDiagReport, code, f => !fileSuffix || f.file?.endsWith(fileSuffix));

  const malformedOverview = findFinding('spec-malformed-table', '00-overview.md');
  assert.equal(malformedOverview?.line, 13, `Expected overview malformed-table line 13, got ${malformedOverview?.line}`);
  const malformedExt = findFinding('spec-malformed-table', '01-core.md');
  assert.equal(malformedExt?.line, 11, `Expected context malformed-table line 11, got ${malformedExt?.line}`);
  const openQFinding = findFinding('spec-accepted-open-questions', '01-core.md');
  assert.equal(openQFinding?.line, 23, `Expected open-questions line 23, got ${openQFinding?.line}`);
  const unindexedFinding = findFinding('spec-unindexed-context', '01-core.md');
  assert.equal(unindexedFinding?.line, 7, `Expected unindexed-context line 7, got ${unindexedFinding?.line}`);
  const acBrokenFinding = findFinding('spec-broken-link', '01-core.md');
  assert.equal(acBrokenFinding?.line, 21, `Expected AC broken-link at line 21 (skipping HTML comment on line 20), got ${acBrokenFinding?.line}`);
  const ctxMissingFinding = findFinding('spec-context-missing', 'no-ctx.md');
  assert.ok(ctxMissingFinding, 'Expected spec-context-missing finding');
  assert.equal(ctxMissingFinding?.line, undefined, `File-level spec-context-missing must omit line, got ${ctxMissingFinding?.line}`);

  // --- from 06-scope-and-metadata-checks.mjs:145 ---
  // (s) spec-duplicate-artifact-id, spec-duplicate-id, spec-dependency-cycle file/line anchors & YAML comment skipping in findFrontmatterFieldLine
  const dupCycleDir = path.join(TEMP_DIR, 'dup-cycle-lines');
  ensureSpecsDir(dupCycleDir);
  writeSpecFile(dupCycleDir, '00-overview.md', `---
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
  writeSpecFile(dupCycleDir, '01-a.md', `---
id: spec-a
type: spec
status: accepted
version: 1.0.0
depends_on: # spec-b
  - spec-b
  - spec-missing-after-comment
---
<!-- aif:spec-mode:modular -->
- \`SPEC-A-REQ-001\` [MVP]: Rule A.
`);
  writeSpecFile(dupCycleDir, '02-b.md', `---
id: spec-b
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-a]
---
<!-- aif:spec-mode:modular -->
- \`SPEC-A-REQ-001\` [MVP]: Duplicate REQ.
`);
  writeSpecFile(dupCycleDir, '03-c.md', `---
id: spec-dup
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  writeSpecFile(dupCycleDir, '04-d.md', `---
id: spec-dup
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  const dupCycleCheck = await checkSpecs(dupCycleDir);
  const dupArtifact = dupCycleCheck.findings.find(f => f.code === 'spec-duplicate-artifact-id');
  assert.equal(dupArtifact?.file, '.ai-factory/specs/03-c.md');
  assert.equal(dupArtifact?.line, 2);
  const dupSpecId = dupCycleCheck.findings.find(f => f.code === 'spec-duplicate-id');
  assert.equal(dupSpecId?.file, '.ai-factory/specs/01-a.md');
  assert.equal(dupSpecId?.line, 11);
  const depCycle = dupCycleCheck.findings.find(f => f.code === 'spec-dependency-cycle');
  assert.equal(depCycle?.file, '.ai-factory/specs/01-a.md');
  assert.equal(depCycle?.line, 7, `YAML inline comment on line 6 must be skipped so cycle points to line 7, got ${depCycle?.line}`);
  const unkAfterComment = dupCycleCheck.findings.find(f => f.code === 'spec-unknown-dependency');
  assert.equal(unkAfterComment?.file, '.ai-factory/specs/01-a.md');
  assert.equal(unkAfterComment?.line, 8);

  // --- from 06-scope-and-metadata-checks.mjs:262 ---
  // (u) findLineNumber strips BOM and prefers declaration lines (| `SPEC-...` / - `SPEC-...`) over earlier prose mentions
  const declLineDir = path.join(TEMP_DIR, 'decl-line-preference');
  ensureSpecsDir(declLineDir);
  writeSpecFile(declLineDir, '00-overview.md', `---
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
  writeSpecFile(declLineDir, '01-core.md', `\uFEFF---
id: spec-core
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## Notes
See \`SPEC-CORE-AC-001\` in the acceptance criteria table below for verification details.

## Rules
- \`SPEC-CORE-REQ-001\` [MVP]: Login.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-999\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const declLineCheck = await checkSpecs(declLineDir);
  const acDeclFinding = declLineCheck.findings.find(f => f.code === 'spec-broken-link');
  assert.equal(
    acDeclFinding?.line,
    18,
    `Broken-link line must point to AC declaration row (line 18), not earlier prose mention (line 9), got ${acDeclFinding?.line}`,
  );
  assert.ok(
    declLineCheck.findings.every(f => !Object.prototype.hasOwnProperty.call(f, 'line') || typeof f.line === 'number'),
    'checkSpecs findings must not include explicit line: undefined properties',
  );

  // --- from 06-scope-and-metadata-checks.mjs:316 ---
  // (u2) findLineNumber must not leak state from a global regex needle between calls
  const statefulNeedleContent = 'SPEC-CORE-AC-001 on line 1\nSPEC-CORE-AC-001 on line 2';
  const globalNeedle = /SPEC-CORE-AC-001/g;
  assert.equal(
    findLineNumber(statefulNeedleContent, globalNeedle),
    1,
    'Global regex lastIndex must not make the second call skip the first match',
  );

  // --- from 06-scope-and-metadata-checks.mjs:385 ---
  // 33. Scope-register parsing and duplicate ## Spec Context guards
  const parseGuardDir = path.join(TEMP_DIR, 'scope-parse-guard');
  ensureSpecsDir(parseGuardDir);
  writeSpecFile(parseGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Legend | Meaning |
| - | - |
| \`CAP\` | Capability |

| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
| - | - | - | - | - | - | - |
| \`SPEC-GUARD-CAP-001\` | \`GUARD\` | Feature | \`[MVP]\` | \`SPEC-GUARD-REQ-001, SPEC-GUARD-AC-001\` | — | M1 |
`);
  const singleDashCheck = await checkSpecs(parseGuardDir);
  assert.ok(
    !singleDashCheck.findings.some(f => f.code === 'spec-malformed-table'),
    `GFM single-dash table separators must be parsed, got: ${JSON.stringify(singleDashCheck.findings)}`,
  );

  writeSpecFile(parseGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
No table here yet.
`);
  const noTableCheck = await checkSpecs(parseGuardDir);
  assert.ok(
    noTableCheck.findings.some(f => f.code === 'spec-malformed-table' && f.level === 'fail'),
    `Master Scope Register without a table must fail as spec-malformed-table, got: ${JSON.stringify(noTableCheck.findings)}`,
  );
  const noTableTrace = await traceSpecs(parseGuardDir);
  assert.ok(
    noTableTrace.warnings?.some(w => w.code === 'spec-trace-scope-unparseable'),
    `trace must warn spec-trace-scope-unparseable when the scope register has no table, got: ${JSON.stringify(noTableTrace.warnings)}`,
  );
  assert.equal(noTableTrace.hasGaps, true, 'trace must treat an unparseable scope register as a coverage gap');

  writeSpecFile(parseGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Wrong | Header |
|---|---|
| a | b |
`);
  const malformedScopeTrace = await traceSpecs(parseGuardDir);
  assert.ok(
    malformedScopeTrace.warnings?.some(w => w.code === 'spec-trace-scope-unparseable'),
    `trace must warn spec-trace-scope-unparseable when the scope register headers are malformed, got: ${JSON.stringify(malformedScopeTrace.warnings)}`,
  );
  const malformedScopeMd = await runSpecCliInProcess(parseGuardDir, ['trace', '--format', 'markdown']);
  assert.ok(malformedScopeMd.stdout.includes('spec-trace-scope-unparseable'),
    `markdown trace must embed warnings, got: ${malformedScopeMd.stdout}`);
  const malformedScopeMermaid = await runSpecCliInProcess(parseGuardDir, ['trace', '--format', 'mermaid']);
  assert.ok(malformedScopeMermaid.stdout.includes('%% WARN [spec-trace-scope-unparseable]'),
    `mermaid trace must embed warnings as comments, got: ${malformedScopeMermaid.stdout}`);

  writeSpecFile(parseGuardDir, '00-overview.md', `---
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
`);
  const markedNonSpecRel = '.ai-factory/specs/01-marked-non-spec.md';
  fs.writeFileSync(path.join(parseGuardDir, markedNonSpecRel), `---
id: legacy-plan
type: plan
status: active
---
<!-- aif:spec-mode:modular -->
# Legacy plan carrying a stray spec marker
`);
  const markedNonSpecCheck = await checkSpecs(parseGuardDir);
  assert.ok(
    markedNonSpecCheck.findings.some(
      f => f.file === markedNonSpecRel && f.code === 'spec-invalid-frontmatter' && f.level === 'fail',
    ),
    `Marker-bearing file with non-spec frontmatter must fail as spec-invalid-frontmatter, got: ${JSON.stringify(markedNonSpecCheck.findings)}`,
  );

  const dupCtxDir = path.join(TEMP_DIR, 'duplicate-spec-context');
  ensureSpecProject(dupCtxDir);
  writeSpecFile(dupCtxDir, '00-overview.md', `---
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
`);
  const dupCtxPlanRel = '.ai-factory/plans/dup-context.md';
  fs.writeFileSync(path.join(dupCtxDir, dupCtxPlanRel), `# Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)

## Tasks
- [ ] Task 1

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 0.0.1, Status: draft, SHA256: deadbeef)
`);
  const dupCtxCheck = await checkSpecs(dupCtxDir);
  assert.ok(
    dupCtxCheck.findings.some(f => f.code === 'spec-context-invalid' && f.message.includes('2 ## Spec Context')),
    `Duplicate ## Spec Context must emit spec-context-invalid, got: ${JSON.stringify(dupCtxCheck.findings)}`,
  );
  const dupCtxLines = fs.readFileSync(path.join(dupCtxDir, dupCtxPlanRel), 'utf8')
    .split('\n')
    .map((line, idx) => (/^##\s+Spec Context(?:\s|$)/i.test(line) ? idx + 1 : 0))
    .filter(Boolean);
  const dupCtxFinding = dupCtxCheck.findings.find(f => f.message.includes('2 ## Spec Context'));
  assert.equal(dupCtxFinding?.line, dupCtxLines[1],
    `Duplicate ## Spec Context finding must point at the duplicate heading, got: ${JSON.stringify(dupCtxFinding)}`);
  const dupCtxPinCheck = await checkPlanSpecPins(dupCtxDir, dupCtxPlanRel);
  const dupCtxPinIssue = dupCtxPinCheck.issues.find(issue => issue.message.includes('2 ## Spec Context'));
  assert.equal(dupCtxPinIssue?.line, dupCtxLines[1],
    `Duplicate ## Spec Context pin issue must point at the duplicate heading, got: ${JSON.stringify(dupCtxPinCheck.issues)}`);
  await assert.rejects(
    pinPlanSpecContext(dupCtxDir, dupCtxPlanRel),
    /contains 2 ## Spec Context sections \(lines \d+, \d+\)/,
    'pinPlanSpecContext must reject duplicate ## Spec Context sections with their line numbers',
  );

  const notePlanRel = '.ai-factory/plans/note-context.md';
  fs.writeFileSync(path.join(dupCtxDir, notePlanRel), `# Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
<!-- keep this reviewer note -->

## Tasks
- [ ] Task 1
`);
  const notePlanPin = await pinPlanSpecContext(dupCtxDir, notePlanRel);
  assert.ok(
    notePlanPin.warnings?.some(w => w.code === 'spec-context-rewritten'),
    `Rewriting non-canonical ## Spec Context content must warn, got: ${JSON.stringify(notePlanPin.warnings)}`,
  );

  const unparsableCtxPlanRel = '.ai-factory/plans/unparsable-context.md';
  fs.writeFileSync(path.join(dupCtxDir, unparsableCtxPlanRel), `# Plan

## Spec Context
Specs:
- see .ai-factory/specs/00-overview.md for details

## Tasks
- [ ] Task 1
`);
  const unparsableCtxPinCheck = await checkPlanSpecPins(dupCtxDir, unparsableCtxPlanRel, { strict: true });
  assert.ok(
    unparsableCtxPinCheck.issues.some(issue => issue.state === 'invalid'),
    `A present but unparseable ## Spec Context must report state invalid, got: ${JSON.stringify(unparsableCtxPinCheck.issues)}`,
  );

  const plainBulletPlanRel = '.ai-factory/plans/plain-bullet-context.md';
  fs.writeFileSync(path.join(dupCtxDir, plainBulletPlanRel), `# Plan

## Spec Context
Specs:
- .ai-factory/specs/00-overview.md

## Tasks
- [ ] Task 1
`);
  const plainBulletPinCheck = await checkPlanSpecPins(dupCtxDir, plainBulletPlanRel, { strict: true });
  assert.ok(
    plainBulletPinCheck.issues.some(issue => issue.state === 'unpinned') &&
      !plainBulletPinCheck.issues.some(issue => issue.state === 'invalid'),
    `A plain non-backticked bullet must be parsed as a spec reference, got: ${JSON.stringify(plainBulletPinCheck.issues)}`,
  );

  await assert.rejects(
    analyzeSpecImpact(parseGuardDir, '../outside-spec.md'),
    /is outside project directory/,
    'spec impact must reject targets outside the project',
  );

  const unknownFailOn = await runSpecCliInProcess(parseGuardDir, ['check', '--fail-on', 'not-a-code']);
  assert.equal(unknownFailOn.status, 1, 'Unknown --fail-on codes must be rejected, not silently ignored');
  assert.ok(
    unknownFailOn.stderr.includes('Unknown --fail-on finding code'),
    `Unknown --fail-on codes must error on stderr, got: ${unknownFailOn.stderr}`,
  );

  // An existing but empty Bounded Contexts Map must not fall back to the whole overview.
  const ctxMapDir = path.join(TEMP_DIR, 'empty-contexts-map');
  ensureSpecsDir(ctxMapDir);
  writeSpecFile(ctxMapDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 2. Domain Glossary
| Term | Definition | Owning Context |
|---|---|---|
| Auth | Login | 01-auth.md |

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeSpecFile(ctxMapDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Auth
`);
  const ctxMapCheck = await checkSpecs(ctxMapDir);
  assert.ok(
    ctxMapCheck.findings.some(f => f.code === 'spec-unindexed-context' && f.file === '.ai-factory/specs/01-auth.md'),
    `An empty Contexts Map must not fall back to the whole overview, got: ${JSON.stringify(ctxMapCheck.findings)}`,
  );

  const affectsDir = path.join(TEMP_DIR, 'affects-superseded');
  ensureSpecsDir(affectsDir);
  writeSpecFile(affectsDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
affects: [spec-legacy]
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeSpecFile(affectsDir, '01-legacy.md', `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Legacy
`);
  const affectsCheck = await checkSpecs(affectsDir);
  assert.ok(
    affectsCheck.findings.some(f => f.code === 'spec-affects-superseded' && f.id === 'spec-overview'),
    `affects pointing at a superseded spec must warn, got: ${JSON.stringify(affectsCheck.findings)}`,
  );

  const supersededImpact = await analyzeSpecImpact(affectsDir, 'spec-legacy');
  assert.equal(supersededImpact.found, true,
    'impact on a superseded artifact must be reported instead of "not found"');
  assert.ok(
    supersededImpact.matchedArtifacts.some(a => a.file === '.ai-factory/specs/01-legacy.md' && a.status === 'superseded'),
    `superseded match must carry its status, got: ${JSON.stringify(supersededImpact.matchedArtifacts)}`,
  );
  assert.equal(supersededImpact.affectedPlans.length, 0,
    'superseded artifacts must not propagate into active plans');

  const draftPolicyDir = path.join(TEMP_DIR, 'draft-required-policy');
  ensureSpecProject(draftPolicyDir);
  writeConfig(draftPolicyDir, 'workflow:\n  spec_policy: required\n');
  writeSpecFile(draftPolicyDir, '00-overview.md', `---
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
`);
  writeSpecFile(draftPolicyDir, '01-draft.md', `---
id: spec-draft
type: spec
status: draft
version: 0.1.0
---
<!-- aif:spec-mode:modular -->
# Draft
`);
  const draftPolicyPlanRel = '.ai-factory/plans/draft-plan.md';
  fs.writeFileSync(path.join(draftPolicyDir, draftPolicyPlanRel), '# Plan\n\n## Tasks\n- [ ] Task\n');
  await assert.rejects(
    pinPlanSpecContext(draftPolicyDir, draftPolicyPlanRel, { specs: ['.ai-factory/specs/01-draft.md'] }),
    /Refusing to pin draft spec\(s\) under workflow\.spec_policy: required/,
    'pin must reject draft specs under workflow.spec_policy: required',
  );

  // --- from 06-scope-and-metadata-checks.mjs:729 ---
  // 34. Metadata cross-checks: orphan requirements, AC metadata, Contexts Map entries/status,
  //     plan guardrails, pinned-token existence, nested spec directories, duplicate CAP rows.
  const metadataGuardDir = path.join(TEMP_DIR, 'metadata-guard');
  fs.mkdirSync(path.join(metadataGuardDir, '.ai-factory/specs/nested'), { recursive: true });
  ensurePlansDir(metadataGuardDir);
  writeSpecFile(metadataGuardDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`draft\` |
| 02 | \`GHOST\` | [02-ghost.md](02-ghost.md) | Ghost | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | Magic link | \`[Backlog]\` | \`SPEC-AUTH-REQ-002\` | — | Backlog |
| \`SPEC-AUTH-CAP-003\` | \`GHOSTY\` | Typo context | \`[Backlog]\` | — | — | Backlog |
| \`SPEC-AUTH-CAP-004\` | \`AUTH\` | No milestone | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — |  |
`);
  writeSpecFile(metadataGuardDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: "1.0"
updated: 2026/12/08
owners: [product]
affects: [spec-auth, spec-overview, spec-overview]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Auth

## 4. Layer 3 - Extensions
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Dup token |
| \`SPEC-AUTH-CAP-001\` | Login again | \`[MVP]\` | \`SPEC-AUTH-REQ-001\` | — | Dup row |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN login runs, THE SYSTEM SHALL verify.
- \`SPEC-AUTH-REQ-002\` [Backlog]: Deferred.
- \`SPEC-AUTH-REQ-003\` [MVP]: Covered only by an orphan AC.
- \`SPEC-AUTH-REQ-004\` [MVP]: No AC covers this.
- \`SPEC-AUTH-EXT-009\` [Backlog + extension point]: Reserved seam without an owning capability.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-001\` | \`Extention-Contract\` | **Given** d **When** e **Then** f | \`unit\` |
| \`SPEC-AUTH-AC-009\` | \`SPEC-AUTH-REQ-003\` | \`Positive\` | **Given** g **When** h **Then** i | \`unit\` |
`);
  fs.writeFileSync(
    path.join(metadataGuardDir, '.ai-factory/ROADMAP.md'),
    '- [ ] **M1** — Login (Specs: `SPEC-GHOST-REQ-001`)\n',
  );
  writeSpecFile(metadataGuardDir, 'nested/10-nested.md', `---
id: spec-nested
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Nested
`);
  writePlanFile(metadataGuardDir, 'guard-plan.md', `# Guard Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-NOPE-REQ-999
Extension Points Reserved: —
Deferred (Backlog): SPEC-AUTH-CAP-001
Excluded (Out of Scope): SPEC-AUTH-CAP-002

## Tasks
- [ ] Implement SPEC-AUTH-REQ-001
`);
  const metadataGuardCheck = await checkSpecs(metadataGuardDir);
  const metadataGuardFindings = metadataGuardCheck.findings;
  const hasFinding = (code, predicate = () => true) =>
    metadataGuardFindings.some(f => f.code === code && predicate(f));
  assert.ok(hasFinding('spec-orphan-requirement', f => f.id === 'SPEC-AUTH-REQ-004'),
    `Requirement without AC must warn, got: ${JSON.stringify(metadataGuardFindings)}`);
  expectNoFinding(metadataGuardFindings, 'spec-orphan-requirement', f => f.id === 'SPEC-AUTH-REQ-002',
    'Deferred [Backlog] requirement must not be flagged as orphan');
  assert.ok(hasFinding('spec-invalid-ac-metadata', f => f.id === 'SPEC-AUTH-AC-002'),
    'Unknown AC Category must warn');
  assert.ok(hasFinding('spec-broken-link', f => f.message.includes('02-ghost.md')),
    'Contexts Map entry pointing at a missing file must fail');
  assert.ok(hasFinding('spec-context-status-mismatch', f => f.file === '.ai-factory/specs/01-auth.md'),
    'Contexts Map status disagreeing with frontmatter must warn');
  assert.ok(hasFinding('spec-context-invalid', f => f.message.includes('SPEC-NOPE-REQ-999')),
    'Undeclared In-Scope token must warn');
  assert.ok(hasFinding('spec-context-invalid', f => f.message.includes('"SPEC-AUTH-CAP-001" (active)')),
    'Deferring an active capability must warn');
  assert.ok(hasFinding('spec-context-invalid', f => f.message.includes('"SPEC-AUTH-CAP-002" (backlog)')),
    'Excluding a backlog capability must warn');
  assert.ok(hasFinding('spec-unmarked-file', f => f.file?.includes('nested/10-nested.md')),
    'Markdown in a specs subdirectory must warn instead of being silently ignored');
  assert.ok(hasFinding('spec-duplicate-id', f => f.message.includes('Duplicate capability row')),
    'Duplicate CAP row within one context must fail');
  assert.ok(hasFinding('spec-orphan-extension', f => f.id === 'SPEC-AUTH-EXT-009'),
    'An EXT contract not referenced by any capability must warn');
  assert.ok(hasFinding('spec-missing-owner', f => f.id === 'spec-overview'),
    'Missing frontmatter owners must warn');
  assert.ok(hasFinding('spec-invalid-metadata', f => f.id === 'spec-auth' && f.message.includes('version')),
    'Non-semver frontmatter version must warn');
  assert.ok(hasFinding('spec-invalid-metadata', f => f.id === 'spec-auth' && f.message.includes('updated')),
    'Non-date frontmatter updated must warn');
  assert.ok(hasFinding('spec-invalid-affects', f => f.message.includes('references itself')),
    'Self-referencing affects must fail');
  assert.ok(hasFinding('spec-invalid-affects', f => f.message.includes('more than once')),
    'Duplicate affects entries must warn');
  assert.ok(hasFinding('spec-unknown-link', f => f.message.includes('ROADMAP.md') && f.message.includes('SPEC-GHOST-REQ-001')),
    'ROADMAP.md references to undeclared SPEC IDs must warn');
  assert.ok(hasFinding('spec-unknown-link', f => f.message.includes('unknown context "GHOSTY"')),
    'Master Scope Register Context must be validated against the Contexts Map');
  assert.ok(hasFinding('spec-roadmap-mismatch', f => f.id === 'SPEC-AUTH-CAP-004' && f.message.includes('no Target Milestone')),
    '[MVP] row without Target Milestone must warn');

  const findingKeys = metadataGuardFindings.map(f => ({
    file: f.file ?? '',
    line: f.line ?? 0,
    code: f.code,
    message: f.message,
  }));
  const compareFindingKeys = (a, b) =>
    (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
    a.line - b.line ||
    (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
    (a.message < b.message ? -1 : a.message > b.message ? 1 : 0);
  assert.deepEqual(findingKeys, [...findingKeys].sort(compareFindingKeys),
    'spec check findings must be deterministically sorted by file, line, code, and message');

  const acDedupeRows = parseAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-X-AC-001\` | \`SPEC-X-REQ-001, SPEC-X-REQ-001\` | \`Positive\` | g | \`unit\` |
`));
  assert.deepEqual(acDedupeRows[0]?.linkedReqIds, ['SPEC-X-REQ-001'],
    `AC Linked Req(s) must be deduplicated, got: ${JSON.stringify(acDedupeRows[0]?.linkedReqIds)}`);

  const acCommentedRows = parseAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-X-AC-001\` | \`SPEC-X-REQ-001\` | Positive | unit |
<!--
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-X-AC-099\` | \`SPEC-X-REQ-999\` | Positive | unit |
-->
`));
  assert.deepEqual(acCommentedRows.map(row => row.acId), ['SPEC-X-AC-001'],
    `Commented-out AC tables must not be parsed as live rows, got: ${JSON.stringify(acCommentedRows.map(row => row.acId))}`);

  const acMalformedRows = findMalformedAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH--AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** d | \`unit\` |
| \`SPEC-AUTH-AC-002\` |
|  | \`SPEC-AUTH-REQ-001\` |
`));
  assert.deepEqual(acMalformedRows, [
    { acId: 'SPEC-AUTH--AC-001', reason: 'invalid-id' },
    { acId: 'SPEC-AUTH-AC-002', reason: 'missing-columns' },
    { acId: '', reason: 'missing-id' },
  ], `Malformed AC rows must report every reason, got: ${JSON.stringify(acMalformedRows)}`);

  const acMissingHeader = findMalformedAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
| Something | Else |
|---|---|
| a | b |
`));
  assert.deepEqual(acMissingHeader, [{ acId: '', reason: 'missing-header' }],
    `An AC table without AC ID / Linked Req columns must report missing-header, got: ${JSON.stringify(acMissingHeader)}`);

  const prevLogLevel = process.env.LOG_LEVEL;
  const prevConsoleError = console.error;
  const acDebugLines = [];
  process.env.LOG_LEVEL = 'debug';
  console.error = (...parts) => acDebugLines.push(parts.map(String).join(' '));
  try {
    parseAcceptanceCriteriaRows(extractSectionsOutsideFences(`## 7. Acceptance Criteria
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-AUTH--AC-001\` | \`SPEC-AUTH-REQ-001\` | Positive | unit |
`), '.ai-factory/specs/01-auth.md');
  } finally {
    console.error = prevConsoleError;
    if (prevLogLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = prevLogLevel;
  }
  assert.ok(
    acDebugLines.some(line =>
      line.includes('Skipping non-canonical AC ID') &&
      line.includes('.ai-factory/specs/01-auth.md') &&
      line.includes('SPEC-AUTH--AC-001')),
    `Skipping a non-canonical AC must debug-log its source file, got: ${JSON.stringify(acDebugLines)}`,
  );

  await assert.rejects(
    pinPlanSpecContext(metadataGuardDir, '.ai-factory/specs/01-auth.md'),
    /Refusing to pin into the specification directory/,
    'spec pin must refuse to write ## Spec Context into a specification',
  );
  await assert.rejects(
    checkPlanSpecPins(metadataGuardDir, '.ai-factory/specs/01-auth.md'),
    /Refusing to pin into the specification directory/,
    'spec pin --check must refuse to treat a specification as a plan',
  );

  const badPathDir = path.join(TEMP_DIR, 'bad-config-path');
  fs.mkdirSync(path.join(badPathDir, '.ai-factory'), { recursive: true });
  writeConfig(badPathDir, 'paths:\n  specs: .ai-factory/config.yaml\n');
  await assert.rejects(
    checkSpecs(badPathDir),
    /Configured paths\.specs path ".+" must be a directory/,
    'paths.specs pointing at a file must produce a clear configuration error',
  );

  const metadataGuardTrace = await traceSpecs(metadataGuardDir);
  const dedupedCap = metadataGuardTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.deepEqual(dedupedCap?.linkedReqs, ['SPEC-AUTH-REQ-001'],
    `Linked Reqs must be deduplicated, got: ${JSON.stringify(dedupedCap?.linkedReqs)}`);

  const hashDedupe = await runSpecCliInProcess(metadataGuardDir, [
    'hash', '.ai-factory/specs/00-overview.md', '.ai-factory/specs/00-overview.md', '--json',
  ]);
  assert.equal(JSON.parse(hashDedupe.stdout).files.length, 1,
    `spec hash must deduplicate repeated explicit files, got: ${hashDedupe.stdout}`);

  const metadataGuardMd = await runSpecCliInProcess(metadataGuardDir, ['trace', '--format', 'markdown']);
  assert.ok(
    metadataGuardMd.stdout.includes('**Summary:**') &&
      metadataGuardMd.stdout.includes('**Orphan ACs (global):**') &&
      metadataGuardMd.stdout.includes('SPEC-AUTH-AC-009'),
    `markdown trace must include the summary and global orphan ACs, got: ${metadataGuardMd.stdout}`,
  );
  const metadataGuardMilestone = await runSpecCliInProcess(metadataGuardDir, ['trace', '--milestone', 'M1']);
  assert.ok(metadataGuardMilestone.stdout.includes('Orphan ACs (global):'),
    `orphan ACs must stay explicitly global under --milestone, got: ${metadataGuardMilestone.stdout}`);
  assert.ok(metadataGuardMilestone.stdout.includes('By milestone:'),
    `text trace must show per-milestone aggregates, got: ${metadataGuardMilestone.stdout}`);

  const implementSkill = read('skills/aif-implement/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-implement', implementSkill, {
    readOnly: true,
    readOnlyCommands: ['status', 'trace', 'hash', 'pin --check'],
  });

  if (process.platform === 'win32') {
    // A differently-cased Windows invocation path must still resolve the CLI entrypoint.
    const cliLower = path.join(ROOT_DIR, 'bin/ai-factory.js').toLowerCase();
    const specHashCaseOut = JSON.parse(execFileSync(process.execPath, [
      cliLower, 'spec', 'hash', '--json', '.ai-factory/specs/00-overview.md',
    ], { cwd: metadataGuardDir, encoding: 'utf8' }));
    assert.equal(specHashCaseOut.status, 'ok',
      'ai-factory spec hash must run when invoked through a differently-cased Windows path');
  }

  const statusPlainDir = path.join(TEMP_DIR, 'status-no-version');
  ensureSpecsDir(statusPlainDir);
  writeSpecFile(statusPlainDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
---
<!-- aif:spec-mode:modular -->
# Overview

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  const statusNoVersion = await runSpecCliInProcess(statusPlainDir, ['status']);
  assert.ok(statusNoVersion.stdout.includes('Overview: accepted') && !statusNoVersion.stdout.includes('vn/a'),
    `spec status must not print "vn/a" without a version, got: ${statusNoVersion.stdout}`);

  ensurePlansDir(statusPlainDir);
  writePlanFile(statusPlainDir, 'pin-plan.md', `# Pin Plan

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const statusPinCheck = await checkSpecs(statusPlainDir);
  assert.ok(statusPinCheck.findings.some(f => f.code === 'spec-pin-missing-version'),
    `spec check must surface pinned specs without a version, got: ${JSON.stringify(statusPinCheck.findings)}`);

  // --- from 06-scope-and-metadata-checks.mjs:1037 ---
  // (s) Audit hardening: ACs must link a requirement, extension points need a real contract,
  //     Layer 3 must mirror the Master Scope Register, and active artifacts must not link
  //     requirements that only exist in superseded contexts.
  const contractGuardDir = path.join(TEMP_DIR, 'spec-contract-guards');
  ensureSpecProject(contractGuardDir);
  writeSpecFile(contractGuardDir, '00-overview.md', `---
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
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | SSO | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | \`TBD\` | Backlog |
`);
  writeSpecFile(contractGuardDir, '01-auth.md', `---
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
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001\` | — | Missing AC link vs overview |
| \`SPEC-AUTH-CAP-002\` | SSO | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | — | Placeholder contract |

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL log in.
- \`SPEC-AUTH-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`SsoPort\`.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` |  | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-EXT-001\` | \`Extension-Contract\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const contractGuardCheck = await checkSpecs(contractGuardDir);
  const guardFinding = code => contractGuardCheck.findings.find(f => f.code === code);
  assert.ok(guardFinding('spec-ac-missing-links')?.id === 'SPEC-AUTH-AC-001',
    `AC without Linked Req(s) must fail as spec-ac-missing-links, got: ${JSON.stringify(contractGuardCheck.findings)}`);
  assert.ok(contractGuardCheck.findings.filter(f => f.code === 'spec-ext-missing-contract').length === 2,
    `Placeholder Extension Contract must fail in overview and Layer 3, got: ${JSON.stringify(contractGuardCheck.findings)}`);
  assert.ok(contractGuardCheck.findings.some(f => f.code === 'spec-cap-definition-mismatch' && f.id === 'SPEC-AUTH-CAP-001'),
    `Layer 3 Linked Reqs diverging from Master Scope Register must fail as spec-cap-definition-mismatch, got: ${JSON.stringify(contractGuardCheck.findings)}`);

  const supersededLinkDir = path.join(TEMP_DIR, 'spec-superseded-links');
  ensureSpecProject(supersededLinkDir);
  writeSpecFile(supersededLinkDir, '00-overview.md', `---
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
| 01 | \`LEGACY\` | [01-legacy.md](01-legacy.md) | Legacy | Standard | \`superseded\` |
| 02 | \`AUTH\` | [02-auth.md](02-auth.md) | Auth | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-LEGACY-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
`);
  writeSpecFile(supersededLinkDir, '01-legacy.md', `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-LEGACY-REQ-001\` [MVP]: THE SYSTEM SHALL retire this contract.
`);
  writeSpecFile(supersededLinkDir, '02-auth.md', `---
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
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-LEGACY-REQ-001, SPEC-AUTH-AC-001\` | — | Active row |

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-LEGACY-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  const supersededLinkCheck = await checkSpecs(supersededLinkDir);
  const supersededLinkFindings = supersededLinkCheck.findings.filter(f => f.code === 'spec-superseded-link');
  assert.ok(supersededLinkFindings.some(f => f.id === 'SPEC-AUTH-CAP-001') &&
    supersededLinkFindings.some(f => f.id === 'SPEC-AUTH-AC-001'),
    `References into a superseded-only requirement must be diagnosed for CAP and AC, got: ${JSON.stringify(supersededLinkCheck.findings)}`);
  assert.ok(!supersededLinkCheck.findings.some(f => f.code === 'spec-broken-link'),
    `Superseded-only links must not be reported as merely undeclared, got: ${JSON.stringify(supersededLinkCheck.findings)}`);
  const supersededLinkTrace = await traceSpecs(supersededLinkDir);
  const supersededCapTrace = supersededLinkTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.ok(supersededCapTrace && !supersededCapTrace.linkedReqs.includes('SPEC-LEGACY-REQ-001') &&
    supersededCapTrace.coverage === 'unlinked',
    `trace must not treat superseded-only requirements as declared, got: ${JSON.stringify(supersededCapTrace)}`);

  // --- from 06-scope-and-metadata-checks.mjs:1243 ---
  // (u) An [MVP] capability whose linked AC verifies a different requirement must not be
  // reported as covered: trace stays unlinked and check flags spec-mvp-missing-links.
  const acMismatchDir = path.join(TEMP_DIR, 'spec-ac-link-mismatch');
  ensureSpecProject(acMismatchDir);
  writeSpecFile(acMismatchDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | \`M1\` |
`);
  writeSpecFile(acMismatchDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL validate credentials.
- \`SPEC-AUTH-REQ-002\` [MVP]: THE SYSTEM SHALL log audits.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** audit **When** logged **Then** ok | \`unit\` |
`);
  writePlanFile(acMismatchDir, 'mismatch.md', `# Plan

## Tasks
- [ ] Task 1: implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
`);
  const acMismatchCheck = await checkSpecs(acMismatchDir);
  assert.ok(
    acMismatchCheck.findings.some(
      f => f.code === 'spec-mvp-missing-links' && f.id === 'SPEC-AUTH-CAP-001' && f.message.includes('verify none'),
    ),
    `An MVP AC that verifies a different REQ must fail spec-mvp-missing-links, got: ${JSON.stringify(acMismatchCheck.findings)}`,
  );
  const acMismatchTrace = await traceSpecs(acMismatchDir);
  assert.equal(acMismatchTrace.summary.mvpCovered, 0, 'trace must not report covered when the linked AC verifies another REQ');
  assert.equal(
    acMismatchTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.coverage,
    'unlinked',
    'trace must report unlinked when no linked AC verifies the capability REQ',
  );

  // --- from 06-scope-and-metadata-checks.mjs:1396 ---
  // (w) Deterministic EARS quality: vague wording and missing obligation keyword.
  const earsDir = path.join(TEMP_DIR, 'spec-ears-quality');
  ensureSpecProject(earsDir);
  writeSpecFile(earsDir, '00-overview.md', `---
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
| 01 | \`CORE\` | [01-core.md](01-core.md) | Core | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Login | \`[MVP]\` | \`SPEC-CORE-REQ-003, SPEC-CORE-AC-001\` | — | TBD |
`);
  writeSpecFile(earsDir, '01-core.md', `---
id: spec-core
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-CORE-REQ-001\` [MVP]: WHEN a user logs in, THE SYSTEM SHALL respond properly.
- \`SPEC-CORE-REQ-002\` [MVP]: WHEN a user logs in, return a token.
- \`SPEC-CORE-REQ-003\` [MVP]: WHEN a user logs in, THE SYSTEM SHALL return a token (HTTP 200).
- \`SPEC-CORE-NFR-001\` [MVP]: [Context-specific pagination/limits rule]
- \`SPEC-CORE-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`AuthPort\` without active implementation.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-CORE-AC-001\` | \`SPEC-CORE-REQ-003\` | \`Positive\` | **Given** fast input **When** submitted **Then** ok | \`unit\` |

## 8. Coverage
- \`SPEC-CORE-REQ-003\`: verified by \`SPEC-CORE-AC-001\`

## 10. Notes
- See \`SPEC-CORE-REQ-003\` for auth flow details.

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary |
|---|---|---|---|
| 1.0.0 | 2026-01-01 | test | Initial spec; quick delivery etc. |
`);
  writeSpecFile(earsDir, '02-legacy.md', `---
id: spec-legacy
type: spec
status: superseded
version: 1.0.0
supersedes: [spec-core]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-LEGACY-REQ-001\`: THE SYSTEM SHALL quickly work.
`);
  const earsCheck = await checkSpecs(earsDir);
  const vagueFindings = earsCheck.findings.filter(f => f.code === 'spec-vague-wording');
  assert.equal(vagueFindings.length, 1, `Only the live requirement with vague wording must warn, got: ${JSON.stringify(earsCheck.findings)}`);
  assert.equal(vagueFindings[0].id, 'SPEC-CORE-REQ-001');
  assert.equal(vagueFindings[0].line, 11, `Vague wording finding must point at the requirement line, got ${vagueFindings[0].line}`);
  const earsFindings = earsCheck.findings.filter(f => f.code === 'spec-invalid-ears');
  assert.equal(earsFindings.length, 1, `Only the REQ without SHALL must warn, got: ${JSON.stringify(earsCheck.findings)}`);
  assert.equal(earsFindings[0].id, 'SPEC-CORE-REQ-002');

  // Multi-segment IDs (e.g. SPEC-CORE-SEC-REQ-004) must also run through EARS quality checks.
  const multiSegDir = path.join(TEMP_DIR, 'spec-ears-multi-segment');
  ensureSpecProject(multiSegDir);
  writeSpecFile(multiSegDir, '01-core.md', `---
id: spec-core
type: spec
status: draft
version: 1.0.0
owners: [core]
---
<!-- aif:spec-mode:modular -->
## 6. Behavioral Requirements
- \`SPEC-CORE-SEC-REQ-004\` [MVP]: The system validates tokens properly.
`);
  const multiSegCheck = await checkSpecs(multiSegDir);
  assert.ok(
    multiSegCheck.findings.some(f => f.code === 'spec-vague-wording' && f.id === 'SPEC-CORE-SEC-REQ-004'),
    `Multi-segment SPEC ID must trigger spec-vague-wording, got: ${JSON.stringify(multiSegCheck.findings)}`,
  );
  assert.ok(
    multiSegCheck.findings.some(f => f.code === 'spec-invalid-ears' && f.id === 'SPEC-CORE-SEC-REQ-004'),
    `Multi-segment SPEC ID must trigger spec-invalid-ears, got: ${JSON.stringify(multiSegCheck.findings)}`,
  );

  // --- from 06-scope-and-metadata-checks.mjs:1497 ---
  // (x) Supersede links are accepted in the documented direction: the replacement declares supersedes.
  const supersedeDirectionDir = path.join(TEMP_DIR, 'spec-supersede-direction');
  ensureSpecProject(supersedeDirectionDir);
  writeSpecFile(supersedeDirectionDir, '00-overview.md', `---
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
| 02 | \`OLD\` | [02-old.md](02-old.md) | Legacy auth | Standard | \`superseded\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  const replacementSpec = `---
id: spec-auth
type: spec
status: accepted
version: 2.0.0
owners: [product]
depends_on: [spec-overview]
supersedes: [spec-old]
---
<!-- aif:spec-mode:modular -->
`;
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec);
  writeSpecFile(supersedeDirectionDir, '02-old.md', `---
id: spec-old
type: spec
status: superseded
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  const supersedeDirectionCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    !supersedeDirectionCheck.findings.some(f => f.code === 'spec-invalid-supersedes'),
    `A superseded artifact whose replacement declares supersedes must not fail, got: ${JSON.stringify(supersedeDirectionCheck.findings)}`,
  );
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec.replace('supersedes: [spec-old]\n', ''));
  const supersedeOrphanCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    supersedeOrphanCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'spec-old'),
    `A superseded artifact with no supersede link in either direction must fail, got: ${JSON.stringify(supersedeOrphanCheck.findings)}`,
  );
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec.replace('supersedes: [spec-old]', 'supersedes: [spec-old, spec-typo]'));
  const activeBadSupersedesCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    activeBadSupersedesCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'spec-auth'),
    `An active replacement declaring an unknown supersedes target must fail, got: ${JSON.stringify(activeBadSupersedesCheck.findings)}`,
  );
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec.replace('supersedes: [spec-old]', 'supersedes: [spec-auth]'));
  const activeSelfSupersedesCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    activeSelfSupersedesCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'spec-auth'),
    `An active spec declaring self-supersedes must fail, got: ${JSON.stringify(activeSelfSupersedesCheck.findings)}`,
  );
  writeSpecFile(supersedeDirectionDir, '01-auth.md', replacementSpec);
  writeSpecFile(supersedeDirectionDir, '02-old.md', `---
id: spec-old
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
`);
  const activeTargetSupersedesCheck = await checkSpecs(supersedeDirectionDir);
  assert.ok(
    activeTargetSupersedesCheck.findings.some(f => f.code === 'spec-invalid-supersedes' && f.id === 'spec-auth'),
    `An active spec declaring supersedes against a non-superseded target must fail, got: ${JSON.stringify(activeTargetSupersedesCheck.findings)}`,
  );

  // --- [Superseded by SPEC-...] marker target validation (SPEC-UPDATE-AND-AUDIT §1.4) ---
  // The marker retires an ID only when its target is a declared, active REQ/INV/NFR
  // requirement; every invalid shape must fail spec-invalid-supersedes and leave the ID live.
  const markerDir = path.join(TEMP_DIR, 'spec-supersede-marker-validation');
  ensureSpecProject(markerDir);
  const supersedeMarkerSpec = (requirements) => `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
${requirements}
## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-005\` | \`Positive\` | **Given** order **When** checkout **Then** charged | \`unit\` |
`;
  const markerFindings = (report, id) =>
    report.findings.filter(f => f.code === 'spec-invalid-supersedes' && f.id === id);

  // Unknown target: the marker names a SPEC ID nobody declares.
  writeSpecFile(markerDir, '01-billing.md', supersedeMarkerSpec(
    '- `SPEC-BILLING-REQ-001` [MVP]: THE SYSTEM SHALL charge. [Superseded by SPEC-BILLING-REQ-999]',
  ));
  const markerUnknownCheck = await checkSpecs(markerDir);
  assert.ok(
    markerFindings(markerUnknownCheck, 'SPEC-BILLING-REQ-001').length === 1,
    `Marker with unknown target must fail once, got: ${JSON.stringify(markerUnknownCheck.findings)}`,
  );

  // Self target: a requirement cannot supersede itself.
  writeSpecFile(markerDir, '01-billing.md', supersedeMarkerSpec(
    '- `SPEC-BILLING-REQ-001` [MVP]: THE SYSTEM SHALL charge. [Superseded by SPEC-BILLING-REQ-001]',
  ));
  const markerSelfCheck = await checkSpecs(markerDir);
  assert.ok(
    markerFindings(markerSelfCheck, 'SPEC-BILLING-REQ-001').length === 1,
    `Marker targeting itself must fail, got: ${JSON.stringify(markerSelfCheck.findings)}`,
  );

  // Non-requirement target: CAP/AC/EXT are not valid supersede targets.
  writeSpecFile(markerDir, '01-billing.md', supersedeMarkerSpec(
    '- `SPEC-BILLING-REQ-001` [MVP]: THE SYSTEM SHALL charge. [Superseded by SPEC-BILLING-AC-001]',
  ));
  const markerKindCheck = await checkSpecs(markerDir);
  assert.ok(
    markerFindings(markerKindCheck, 'SPEC-BILLING-REQ-001').length === 1,
    `Marker targeting an AC must fail, got: ${JSON.stringify(markerKindCheck.findings)}`,
  );

  // Target declared only by a superseded file is not an active requirement.
  writeSpecFile(markerDir, '01-billing.md', supersedeMarkerSpec(
    '- `SPEC-BILLING-REQ-001` [MVP]: THE SYSTEM SHALL charge. [Superseded by SPEC-BILLING-REQ-050]',
  ));
  writeSpecFile(markerDir, '02-old.md', `---
id: spec-old
type: spec
status: superseded
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 6. Requirements
- \`SPEC-BILLING-REQ-050\` [MVP]: THE SYSTEM SHALL charge the old way.
`);
  const markerSupersededTargetCheck = await checkSpecs(markerDir);
  assert.ok(
    markerFindings(markerSupersededTargetCheck, 'SPEC-BILLING-REQ-001').length === 1,
    `Marker targeting a requirement declared only in a superseded file must fail, got: ${JSON.stringify(markerSupersededTargetCheck.findings)}`,
  );
  fs.rmSync(path.join(markerDir, '.ai-factory', 'specs', '02-old.md'));

  // Supersede chain: REQ-001 -> REQ-002 -> REQ-003. REQ-002 retires via its own
  // valid marker, so REQ-001's marker target is historical and must fail while
  // REQ-002's marker stays valid.
  writeSpecFile(markerDir, '01-billing.md', supersedeMarkerSpec(
    [
      '- `SPEC-BILLING-REQ-001` [MVP]: THE SYSTEM SHALL charge. [Superseded by SPEC-BILLING-REQ-002]',
      '- `SPEC-BILLING-REQ-002` [MVP]: THE SYSTEM SHALL charge differently. [Superseded by SPEC-BILLING-REQ-003]',
      '- `SPEC-BILLING-REQ-003` [MVP]: THE SYSTEM SHALL charge via the new rail.',
      '- `SPEC-BILLING-REQ-005` [MVP]: THE SYSTEM SHALL refund on cancel. [Superseded by SPEC-BILLING-REQ-006]',
      '- `SPEC-BILLING-REQ-006` [MVP]: THE SYSTEM SHALL refund via the new rail.',
    ].join('\n'),
  ));
  const markerChainCheck = await checkSpecs(markerDir);
  assert.ok(
    markerFindings(markerChainCheck, 'SPEC-BILLING-REQ-001').length === 1,
    `Marker targeting a marker-retired requirement must fail, got: ${JSON.stringify(markerChainCheck.findings)}`,
  );
  assert.equal(
    markerFindings(markerChainCheck, 'SPEC-BILLING-REQ-002').length, 0,
    `Marker targeting a live requirement must not fail, got: ${JSON.stringify(markerChainCheck.findings)}`,
  );
  assert.equal(
    markerFindings(markerChainCheck, 'SPEC-BILLING-REQ-005').length, 0,
    `Valid marker must not fail, got: ${JSON.stringify(markerChainCheck.findings)}`,
  );

  // Supersede cycle: REQ-001 <-> REQ-002 can never terminate at a live requirement.
  // Both markers must fail regardless of how many unrelated IDs are declared.
  writeSpecFile(markerDir, '01-billing.md', supersedeMarkerSpec(
    [
      '- `SPEC-BILLING-REQ-001` [MVP]: THE SYSTEM SHALL charge. [Superseded by SPEC-BILLING-REQ-002]',
      '- `SPEC-BILLING-REQ-002` [MVP]: THE SYSTEM SHALL charge differently. [Superseded by SPEC-BILLING-REQ-001]',
      '- `SPEC-BILLING-REQ-003` [MVP]: THE SYSTEM SHALL charge via the new rail.',
      '- `SPEC-BILLING-REQ-007` [MVP]: THE SYSTEM SHALL audit charges.',
      '- `SPEC-BILLING-REQ-008` [MVP]: THE SYSTEM SHALL export charges.',
      '- `SPEC-BILLING-REQ-005` [MVP]: THE SYSTEM SHALL refund on cancel. [Superseded by SPEC-BILLING-REQ-006]',
      '- `SPEC-BILLING-REQ-006` [MVP]: THE SYSTEM SHALL refund via the new rail.',
    ].join('\n'),
  ));
  const markerCycleCheck = await checkSpecs(markerDir);
  assert.equal(
    markerFindings(markerCycleCheck, 'SPEC-BILLING-REQ-001').length, 1,
    `Marker inside a supersede cycle must fail, got: ${JSON.stringify(markerCycleCheck.findings)}`,
  );
  assert.equal(
    markerFindings(markerCycleCheck, 'SPEC-BILLING-REQ-002').length, 1,
    `Marker inside a supersede cycle must fail, got: ${JSON.stringify(markerCycleCheck.findings)}`,
  );
  assert.ok(
    markerFindings(markerCycleCheck, 'SPEC-BILLING-REQ-001').every(f => f.message.includes('cycle')),
    `Cycle finding must name the cycle, got: ${JSON.stringify(markerCycleCheck.findings)}`,
  );
  assert.equal(
    markerFindings(markerCycleCheck, 'SPEC-BILLING-REQ-005').length, 0,
    `Valid marker outside the cycle must not fail, got: ${JSON.stringify(markerCycleCheck.findings)}`,
  );

  // Marker without a SPEC target is not a marker at all: the requirement stays live.
  writeSpecFile(markerDir, '01-billing.md', supersedeMarkerSpec(
    '- `SPEC-BILLING-REQ-001` [MVP]: THE SYSTEM SHALL charge. [Superseded by]',
  ));
  const markerEmptyCheck = await checkSpecs(markerDir);
  assert.equal(
    markerFindings(markerEmptyCheck, 'SPEC-BILLING-REQ-001').length, 0,
    `A marker without a SPEC target must not produce spec-invalid-supersedes, got: ${JSON.stringify(markerEmptyCheck.findings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:41 ---
  const { writeOverview, writeContext } = createSpecFixtures(ctx);

  // --- from 07-review-audit-regressions.mjs:122 ---
  // 2. A commented-out stale Spec Context above the real one must not create a second block.
  const commentedDir = path.join(TEMP_DIR, 'pin-commented-duplicate');
  ensureSpecProject(commentedDir);
  writeOverview(commentedDir);
  writeContext(commentedDir, '01-auth.md', 'spec-auth');
  const commentedPlanRel = '.ai-factory/plans/commented-plan.md';
  writePlanFile(commentedDir, 'commented-plan.md', `# Commented Plan

<!--
## Spec Context
Specs:
- \`.ai-factory/specs/99-stale.md\` (Version: 0.0.1, Status: draft, SHA256: deadbeef)
-->

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)

## Tasks
- [ ] Task 1
`);
  await pinPlanSpecContext(commentedDir, commentedPlanRel);
  // The old code re-inserted a live block, then refused to fix the duplicate on the next run.
  await pinPlanSpecContext(commentedDir, commentedPlanRel);
  const commentedPlan = fs.readFileSync(path.join(commentedDir, commentedPlanRel), 'utf8');
  assert.ok(commentedPlan.includes('99-stale'), 'Commented-out stale pin content must be preserved');
  const commentedCheck = await checkSpecs(commentedDir);
  assert.ok(
    !commentedCheck.findings.some(f => f.message.includes('2 ## Spec Context')),
    `Commented duplicate must not become a live duplicate: ${JSON.stringify(commentedCheck.findings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:177 ---
  // 4. Pinned Spec Context must contain the transitive depends_on closure.
  const depsDir = path.join(TEMP_DIR, 'pin-transitive-deps');
  ensureSpecProject(depsDir);
  writeOverview(depsDir);
  writeContext(depsDir, '01-auth.md', 'spec-auth', ['spec-security']);
  writeContext(depsDir, '02-security.md', 'spec-security');
  const depsPlanRel = '.ai-factory/plans/deps-plan.md';
  writePlanFile(depsDir, 'deps-plan.md', `# Deps Plan

## Spec Context
Specs:
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const depsBefore = await checkPlanSpecPins(depsDir, depsPlanRel);
  assert.ok(
    depsBefore.issues.some(issue => issue.state === 'dependency-pin-missing' && issue.message.includes('spec-security')),
    `pin --check must flag a missing transitive dependency, got: ${JSON.stringify(depsBefore.issues)}`,
  );
  const depsCheckBefore = await checkSpecs(depsDir);
  assert.ok(
    depsCheckBefore.findings.some(f => f.code === 'spec-context-invalid' && f.message.includes('transitive dependency')),
    `spec check must flag a missing transitive dependency, got: ${JSON.stringify(depsCheckBefore.findings)}`,
  );
  const depsPin = await pinPlanSpecContext(depsDir, depsPlanRel);
  assert.ok(
    depsPin.pinned.some(entry => entry.file.endsWith('02-security.md')),
    `spec pin must follow depends_on transitively, got: ${JSON.stringify(depsPin.pinned)}`,
  );
  const depsAfter = await checkPlanSpecPins(depsDir, depsPlanRel);
  assert.ok(
    !depsAfter.issues.some(issue => issue.state === 'dependency-pin-missing'),
    `Re-pinned plan must satisfy dependency closure, got: ${JSON.stringify(depsAfter.issues)}`,
  );

  // External specs outside paths.specs also enforce transitive depends_on closure.
  const extDepsDir = path.join(TEMP_DIR, 'external-spec-transitive-deps');
  ensureSpecProject(extDepsDir);
  writeOverview(extDepsDir);
  writeContext(extDepsDir, '02-security.md', 'spec-security');
  fs.mkdirSync(path.join(extDepsDir, 'docs', 'specs'), { recursive: true });
  fs.writeFileSync(path.join(extDepsDir, 'docs', 'specs', 'ext-auth.md'), `---
id: spec-ext-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-security]
---
<!-- aif:spec-mode:modular -->
# External Auth
`);
  const extPlanRel = '.ai-factory/plans/ext-deps-plan.md';
  writePlanFile(extDepsDir, 'ext-deps-plan.md', `# External Deps Plan

## Spec Context
Specs:
- \`docs/specs/ext-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const extPinCheck = await checkPlanSpecPins(extDepsDir, extPlanRel);
  assert.ok(
    extPinCheck.issues.some(issue => issue.state === 'dependency-pin-missing' && issue.message.includes('spec-security')),
    `pin --check must enforce transitive dependencies on external specs too, got: ${JSON.stringify(extPinCheck.issues)}`,
  );
  // The audit must agree with pin --check: an unresolved depends_on on an externally pinned
  // spec used to be silent in checkSpecs because the spec is outside the discovered graph.
  fs.writeFileSync(path.join(extDepsDir, 'docs', 'specs', 'ext-auth.md'), `---
id: spec-ext-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-ghost]
---
<!-- aif:spec-mode:modular -->
# External Auth
`);
  const extDepsCheck = await checkSpecs(extDepsDir);
  assert.ok(
    extDepsCheck.findings.some(f => f.code === 'spec-context-invalid' && f.message.includes('spec-ghost')),
    `spec check must report unresolved depends_on of an externally pinned spec, got: ${JSON.stringify(extDepsCheck.findings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:257 ---
  // 5. Bounded Contexts Map may only link discovered active specs.
  const mapDir = path.join(TEMP_DIR, 'contexts-map-link-validation');
  ensureSpecsDir(mapDir);
  fs.writeFileSync(path.join(mapDir, 'README.md'), '# Readme\n');
  writeSpecFile(mapDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 1 | \`AUTH\` | [Authentication](01-auth.md) | Auth | Standard | accepted |
| 2 | \`README\` | [Readme](../README.md) | Readme | Standard | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-README-CAP-001\` | \`README\` | Bogus | \`[MVP]\` | - | - | M1 |
`);
  writeContext(mapDir, '01-auth.md', 'spec-auth');
  writeSpecFile(mapDir, '02-legacy.md', `# Legacy markdown without spec metadata\n`);
  const mapCheck = await checkSpecs(mapDir);
  assert.ok(
    mapCheck.findings.some(f => f.code === 'spec-broken-link' && f.message.includes('README.md')),
    `Contexts Map must reject links outside the spec set, got: ${JSON.stringify(mapCheck.findings)}`,
  );
  assert.ok(
    mapCheck.findings.some(f => f.code === 'spec-unknown-link' && f.message.includes('unknown context "README"')),
    `Rejected Contexts Map links must not register known context names, got: ${JSON.stringify(mapCheck.findings)}`,
  );

  const inactiveMapDir = path.join(TEMP_DIR, 'contexts-map-inactive-link');
  ensureSpecsDir(inactiveMapDir);
  writeSpecFile(inactiveMapDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 1 | \`LEGACY\` | [02-legacy.md](02-legacy.md) | Legacy | Standard | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeSpecFile(inactiveMapDir, '02-legacy.md', `# Legacy markdown without spec metadata\n`);
  const inactiveMapCheck = await checkSpecs(inactiveMapDir);
  assert.ok(
    inactiveMapCheck.findings.some(f => f.code === 'spec-broken-link' && f.message.includes('not an active modular specification')),
    `Contexts Map must reject inactive markdown, got: ${JSON.stringify(inactiveMapCheck.findings)}`,
  );

  // Anchors are exact: `## Changelog Policy` is normative and must be hashed, while an
  // anchored `## Changelog` is excluded.
  const policySpec = `---\nid: spec-policy\ntype: spec\nstatus: accepted\n---\n<!-- aif:spec-mode:modular -->\n# Policy\n\n## Changelog Policy\nRetention: 30 days.\n`;
  assert.notEqual(
    computeSpecHash(policySpec),
    computeSpecHash(policySpec.replace('30 days', '90 days')),
    '## Changelog Policy is a normative section and must affect the hash',
  );
  const changelogSpec = `${policySpec}\n## Changelog <!-- aif:section:changelog -->\n- v1\n`;
  assert.equal(
    computeSpecHash(changelogSpec),
    computeSpecHash(changelogSpec.replace('- v1', '- v2')),
    '## Changelog remains excluded from the hash',
  );

  // A changelog marker inside a `###` subsection (even after prose/fences) must not exclude
  // its normative `##` parent, and an H1 after a changelog block must stay hashed.
  const markerSpec = `---\nid: spec-marker\ntype: spec\nstatus: accepted\n---\n# Marker\n\n## Requirements\nRule A.\n\n### History\n<!-- aif:section:changelog -->\nold note\n`;
  assert.notEqual(
    computeSpecHash(markerSpec),
    computeSpecHash(markerSpec.replace('old note', 'new note')),
    'A changelog marker under ### must not exclude the normative ## section',
  );
  const proseBeforeMarkerSpec = `---\nid: spec-prose-marker\ntype: spec\nstatus: accepted\n---\n# Prose Marker\n\n## Requirements\nRule A.\n\n### History\nNotes before marker:\n\`\`\`\n# fenced\n\`\`\`\n<!-- aif:section:changelog -->\nold note\n`;
  assert.notEqual(
    computeSpecHash(proseBeforeMarkerSpec),
    computeSpecHash(proseBeforeMarkerSpec.replace('Rule A.', 'Rule B.')),
    'A changelog marker after prose/fence inside ### must not exclude the normative ## section',
  );
  const appendixSpec = `---\nid: spec-appendix\ntype: spec\nstatus: accepted\n---\n# Appendix Spec\n\n## Changelog\n- v1\n\n# Appendix\nnormative appendix\n`;
  assert.notEqual(
    computeSpecHash(appendixSpec),
    computeSpecHash(appendixSpec.replace('normative appendix', 'normative appendix changed')),
    'Text under an H1 after a changelog must stay hashed',
  );
  const trailingMarkerSpec = `---\nid: spec-trailing-marker\ntype: spec\nstatus: accepted\n---\n# Trailing Marker\n\n## Changelog\n- v1\n<!-- aif:section:changelog -->\n\n# Appendix\nnormative appendix\n`;
  assert.notEqual(
    computeSpecHash(trailingMarkerSpec),
    computeSpecHash(trailingMarkerSpec.replace('normative appendix', 'normative appendix changed')),
    'A redundant changelog marker must not be carried onto a following H1',
  );

  // --- from 07-review-audit-regressions.mjs:366 ---
  // 7. Open Questions ignore HTML comments (resolved/commented items are not open).
  const openQuestionSections = extractSectionsOutsideFences(`# X

## Open Questions
- [ ] Real question
<!--
- [ ] Commented-out old question
-->
- [x] Resolved question
`);
  assert.equal(
    countOpenQuestions(openQuestionSections),
    1,
    'countOpenQuestions must ignore HTML comments and resolved checkboxes',
  );

  // --- from 07-review-audit-regressions.mjs:535 ---
  // 11. Empty Master Scope Register in an active 00-overview.md must still trigger spec-unknown-cap,
  // and missing AC Category / Verification Method must fail spec-invalid-ac-metadata.
  const emptyRegisterDir = path.join(TEMP_DIR, 'empty-scope-register-and-ac-meta');
  ensureSpecProject(emptyRegisterDir);
  writeSpecFile(emptyRegisterDir, '00-overview.md', `---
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
`);
  writeSpecFile(emptyRegisterDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## Layer 3 — Extensions & Scope Triage
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL validate tokens.

## Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` |  | **Given** u **When** l **Then** ok |  |
`);
  const emptyRegisterCheck = await checkSpecs(emptyRegisterDir);
  assert.ok(
    emptyRegisterCheck.findings.some(f => f.code === 'spec-unknown-cap' && f.id === 'SPEC-AUTH-CAP-001'),
    `Active overview with empty Master Scope Register must report spec-unknown-cap, got: ${JSON.stringify(emptyRegisterCheck.findings)}`,
  );
  assert.ok(
    emptyRegisterCheck.findings.some(
      f => f.code === 'spec-invalid-ac-metadata' && f.level === 'fail' && f.id === 'SPEC-AUTH-AC-001',
    ),
    `Missing AC Category/Verification Method must fail spec-invalid-ac-metadata, got: ${JSON.stringify(emptyRegisterCheck.findings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:1748 ---
  // 29. Review-fix regressions: bounded scans, pin scope source, empty comments, metadata hygiene.
  const { detectDependencyCycles } = await import('../../dist/core/spec/frontmatter.js');

  // Deep dependency chains must not overflow the call stack.
  const deepAdjacency = new Map();
  for (let i = 0; i < 20000; i += 1) {
    deepAdjacency.set(`SPEC-DEEP-REQ-${i}`, i === 19999 ? [] : [`SPEC-DEEP-REQ-${i + 1}`]);
  }
  assert.deepEqual(detectDependencyCycles(deepAdjacency), [], 'A 20k-deep dependency chain must not overflow');
  deepAdjacency.set('SPEC-DEEP-REQ-19999', ['SPEC-DEEP-REQ-0']);
  assert.equal(detectDependencyCycles(deepAdjacency).length, 1, 'A deep cycle must still be detected');

  // Clause splitting stays near-linear on adversarial ` and ` runs.
  const longClauseLine = `- [ ] Task 1: must ${'a and '.repeat(40000)}z`;
  const clausePlan = `# Clause\n\n## Tasks\n${longClauseLine}\n`;
  const clauseStart = Date.now();
  await readPlanAndPhaseTokens(TEMP_DIR, path.join(TEMP_DIR, 'clause.md'), clausePlan);
  const clauseMs = Date.now() - clauseStart;
  assert.ok(clauseMs < 10000, `Clause splitting must stay near-linear (took ${clauseMs}ms)`);

  // Changelog marker attribution stays near-linear with many standalone markers.
  const manyMarkers = `---\nid: spec-markers\ntype: spec\nstatus: accepted\n---\n<!-- aif:spec-mode:modular -->\n## Requirements\n${'<!-- aif:section:changelog -->\n'.repeat(8000)}Rule A.\n`;
  const markerStart = Date.now();
  const markerNorm = normalizeSpecForHash(manyMarkers);
  const markerMs = Date.now() - markerStart;
  assert.ok(markerMs < 10000, `Marker attribution must stay near-linear (took ${markerMs}ms)`);

  // A completed empty comment must not make the rest of the file invisible.
  const emptyCommentRefs = parsePlanSpecContext(
    '# Plan\n<!-->\n## Spec Context\nSpecs:\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  assert.equal(emptyCommentRefs.length, 1, '<!--> is a complete empty comment and must not hide the following section');

  // `## Spec Context:` (colon variant) is recognized like the other plan headings.
  const colonRefs = parsePlanSpecContext(
    '# Plan\n## Spec Context:\nSpecs:\n- `.ai-factory/specs/00-overview.md` (Version: 1.0.0, Status: accepted, SHA256: unverified)\n',
  );
  assert.equal(colonRefs.length, 1, '## Spec Context: with a colon must be recognized');

  // Pin reads existing scope only from canonical lines: a fenced example must not replace it.
  const pinScopeDir = path.join(TEMP_DIR, 'pin-scope-source');
  ensureSpecProject(pinScopeDir);
  writeSpecFile(pinScopeDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-CORE-CAP-001\` | \`CORE\` | Core | \`[MVP]\` | \`SPEC-CORE-REQ-001\` | — | M1 |
`);
  writeSpecFile(pinScopeDir, '01-core.md', `---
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
## 8. Open Questions
<!-- aif:section:open-questions -->
- None
`);
  writeRoadmap(pinScopeDir, '- [ ] **M1** — Core\n');
  const pinScopePlanRel = '.ai-factory/plans/scope-plan.md';
  writePlanFile(pinScopeDir, 'scope-plan.md', '# Scope Plan\n\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(pinScopeDir, pinScopePlanRel);
  const pinScopePlanAbs = path.join(pinScopeDir, pinScopePlanRel);
  fs.writeFileSync(pinScopePlanAbs, fs.readFileSync(pinScopePlanAbs, 'utf8').replace(
    'Excluded (Out of Scope):',
    '```text\nIn-Scope Requirements: SPEC-FAKE-REQ-999\n```\nExcluded (Out of Scope):',
  ));
  const repinnedScope = await pinPlanSpecContext(pinScopeDir, pinScopePlanRel);
  const pinnedScopeLine = repinnedScope.specContextBlock.split('\n').find(l => l.startsWith('In-Scope Requirements:'));
  assert.ok(pinnedScopeLine?.includes('SPEC-CORE-CAP-001') && !pinnedScopeLine.includes('SPEC-FAKE-REQ-999'),
    `A fenced example must not become the pinned In-Scope line, got: ${pinnedScopeLine}`);

  // INDEX.md ultra bundles scan their phase files just like index.md.
  const upperBundle = path.join(TEMP_DIR, 'upper-bundle', '.ai-factory/plans/bundle');
  fs.mkdirSync(upperBundle, { recursive: true });
  fs.writeFileSync(path.join(upperBundle, 'INDEX.md'), '# Bundle\n<!-- aif:plan-mode:ultra -->\n## Phase Index\n1. [Phase 1](phase-01.md) — Task 1\n\n## Tasks\n- [ ] Task 1: core\n');
  fs.writeFileSync(path.join(upperBundle, 'phase-01.md'), '## Task 1: core\nImplements SPEC-CORE-REQ-001.\n');
  const upperTokens = await readPlanAndPhaseTokens(path.join(TEMP_DIR, 'upper-bundle'), path.join(upperBundle, 'INDEX.md'));
  assert.equal(upperTokens.phaseFiles.length, 1, 'INDEX.md must scan direct child phase files like index.md');

  // Duplicate frontmatter ids make dependency resolution fail closed instead of picking the first file.
  const dupIdDir = path.join(TEMP_DIR, 'pin-duplicate-id');
  ensureSpecProject(dupIdDir);
  const dupHeader = (id, extra = '') => specHeader({ id, extra });
  writeSpecFile(dupIdDir, '00-overview.md', `${dupHeader('spec-overview')}## 5. Master Scope Register\n<!-- aif:section:scope-register -->\n| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |\n|---|---|---|---|---|---|---|\n`);
  writeSpecFile(dupIdDir, '01-consumer.md', `${dupHeader('spec-consumer', 'depends_on: [spec-dup]\n')}## 6. Requirements\n- \`SPEC-CONSUMER-REQ-001\` [MVP]: THE SYSTEM SHALL work.\n`);
  writeSpecFile(dupIdDir, '02-dup-a.md', `${dupHeader('spec-dup')}## 6. Requirements\n- \`SPEC-DUPA-REQ-001\` [MVP]: THE SYSTEM SHALL a.\n`);
  writeSpecFile(dupIdDir, '03-dup-b.md', `${dupHeader('spec-dup')}## 6. Requirements\n- \`SPEC-DUPB-REQ-001\` [MVP]: THE SYSTEM SHALL b.\n`);
  writePlanFile(dupIdDir, 'p.md', '# P\n\n## Tasks\n- [ ] Task 1\n');
  await assert.rejects(
    pinPlanSpecContext(dupIdDir, '.ai-factory/plans/p.md'),
    /ambiguous/,
    'Duplicate dependency ids must fail pin instead of silently choosing the first file',
  );

  // ANSI escapes in metadata are stripped before they can reach a terminal.
  const esc = String.fromCharCode(27);
  const ansiSpec = parseSpecFrontmatter(`---\nid: spec-ansi\ntype: spec\nstatus: "accepted${esc}[31mRED"\n---\n`);
  assert.ok(ansiSpec?.status?.startsWith('accepted') && !ansiSpec.status.includes(esc),
    `Frontmatter metadata must not carry ANSI escapes, got: ${JSON.stringify(ansiSpec?.status)}`);

  // Injected metadata separators cannot forge a second Status/SHA256 field.
  writeSpecFile(changelogGuardDir, '03-inject-fields.md', `---
id: spec-inject-fields
type: spec
status: accepted
version: "1.0.0, Status: superseded, SHA256: ${'0'.repeat(64)}"
---
<!-- aif:spec-mode:modular -->
`);
  const fieldInjectionPin = await pinPlanSpecContext(changelogGuardDir, injectionPlan, {
    specs: ['.ai-factory/specs/03-inject-fields.md'],
    dryRun: true,
  });
  const injectedPinLine = fieldInjectionPin.specContextBlock.split('\n').find(l => l.includes('03-inject-fields.md'));
  assert.equal((injectedPinLine.match(/Status:/g) ?? []).length, 1,
    `Pinned metadata must not contain an injected Status field: ${injectedPinLine}`);
  assert.equal((injectedPinLine.match(/SHA256:/g) ?? []).length, 1,
    `Pinned metadata must not contain an injected SHA256 field: ${injectedPinLine}`);
  const injectSpecContent = fs.readFileSync(path.join(changelogGuardDir, '.ai-factory/specs/03-inject-fields.md'), 'utf8');
  const parsedInjected = parsePlanSpecContext(fieldInjectionPin.specContextBlock);
  assert.equal(parsedInjected[0]?.pinnedSha256, computeSpecHash(injectSpecContent),
    'The only parsed SHA256 must be the real spec digest');

  // A thematic-break pair around prose is not frontmatter and must not fail the audit.
  const thematicDir = path.join(TEMP_DIR, 'audit-thematic');
  fs.mkdirSync(path.join(thematicDir, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(thematicDir, '.ai-factory'), { recursive: true });
  fs.writeFileSync(path.join(thematicDir, 'docs/hr.md'), '---\nIntro paragraph\n---\n\nMore text\n');
  {
    const { auditArtifactsCommand } = await import('../../dist/cli/commands/audit-artifacts.js');
    const prevCwd = process.cwd();
    const prevExit = process.exitCode;
    const prevLog = console.log;
    let capturedAuditJson = '';
    try {
      process.chdir(thematicDir);
      process.exitCode = undefined;
      console.log = (...parts) => {
        capturedAuditJson += `${parts.map(String).join(' ')}\n`;
      };
      await auditArtifactsCommand(['docs'], { json: true });
      const parsedAudit = JSON.parse(capturedAuditJson);
      assert.equal(process.exitCode ?? 0, 0, `Thematic break must not fail audit-artifacts: ${capturedAuditJson}`);
      assert.ok(!parsedAudit.findings.some(f => f.message.includes('not a valid YAML mapping')),
        `Thematic-break prose must not be treated as frontmatter: ${capturedAuditJson}`);
    } finally {
      process.chdir(prevCwd);
      process.exitCode = prevExit;
      console.log = prevLog;
    }
  }

  // --- from 07-review-audit-regressions.mjs:2292 ---
  // 34. Declarations vs references: overview mentions and coverage appendices are not duplicates.
  const declDir = path.join(TEMP_DIR, 'declaration-vs-reference');
  ensureSpecProject(declDir);
  const declHeader = (id, extra = '') => specHeader({ id, extra });
  writeSpecFile(declDir, '00-overview.md', `${declHeader('spec-overview')}
## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |

## 4. Cross-Context Interactions
- \`SPEC-AUTH-REQ-001\` flows into the session context.

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
`);
  writeSpecFile(declDir, '01-auth.md', `${declHeader('spec-auth', 'depends_on: [spec-overview]\n')}
## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL require MFA.

## 7. Acceptance Criteria
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | Positive | unit |

## 8. Coverage Appendix
| Requirement | Covered by |
|---|---|
| \`SPEC-AUTH-REQ-001\` | \`SPEC-AUTH-AC-001\` |
`);
  const declReport = await checkSpecs(declDir);
  assert.ok(!declReport.findings.some(f => f.code === 'spec-duplicate-id'),
    `Mentions and coverage tables must not be duplicate declarations, got: ${JSON.stringify(declReport.findings.filter(f => f.code === 'spec-duplicate-id'))}`);

  const roadmapFormatDir = path.join(TEMP_DIR, 'roadmap-format-warning');
  ensureSpecProject(roadmapFormatDir);
  writeSpecFile(roadmapFormatDir, '00-overview.md', `${declHeader('spec-overview')}
## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
`);
  writeRoadmap(roadmapFormatDir, '# Roadmap\n\n## Milestones\n- [ ] M1 Foundation (Specs: `SPEC-AUTH-CAP-001`)\n');
  const roadmapFormatReport = await checkSpecs(roadmapFormatDir);
  assert.ok(
    roadmapFormatReport.findings.some(
      f => f.code === 'spec-roadmap-mismatch' && f.message.includes('none match the milestone format'),
    ),
    'A checkbox roadmap without bold milestones must warn instead of silently skipping milestone checks',
  );

  writeSpecFile(declDir, '02-dup.md', `${declHeader('spec-dup', 'depends_on: [spec-overview]\n')}
## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL duplicate the declaration.
`);
  const realDupReport = await checkSpecs(declDir);
  assert.ok(
    realDupReport.findings.some(f => f.code === 'spec-duplicate-id' && f.id === 'SPEC-AUTH-REQ-001'),
    'A real cross-file duplicate bullet declaration must still fail',
  );

  // --- from 07-review-audit-regressions.mjs:2641 ---
  // 50. `(Specs : ...)` with a space before the colon still drives CAP placement checks.
  const specSpacingDir = path.join(TEMP_DIR, 'specs-spacing');
  ensureSpecProject(specSpacingDir);
  writeSpecFile(specSpacingDir, '00-overview.md', `---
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
  writeRoadmap(specSpacingDir, '# Roadmap\n\n## Milestones\n- [ ] **M2 Core** (Specs : `SPEC-AUTH-CAP-001`)\n');
  const specSpacingReport = await checkSpecs(specSpacingDir);
  assert.ok(
    specSpacingReport.findings.some(f => f.code === 'spec-roadmap-mismatch'),
    `(Specs : ...) with a space must not disable placement checks: ${JSON.stringify(specSpacingReport.findings)}`,
  );

  // --- from 07-review-audit-regressions.mjs:2758 ---
  // 57. Without a `Specs:` region, an existing spec file is a ref even without pin metadata,
  // while a plain note stays a note.
  const lenientKnown = ['.ai-factory/specs/01-auth.md'];
  assert.equal(
    parsePlanSpecContext('# Lenient\n\n## Spec Context\n- `.ai-factory/specs/01-auth.md`\n\n## Tasks\n', { knownSpecFiles: lenientKnown }).length,
    1,
    'An existing spec file without metadata must still be a ref',
  );
  assert.equal(
    parsePlanSpecContext('# Lenient\n\n## Spec Context\n- `docs/design.md`\n\n## Tasks\n', { knownSpecFiles: lenientKnown }).length,
    0,
    'A note that is not a known spec file must stay a note',
  );
  const lenientPinDir = path.join(TEMP_DIR, 'lenient-known-ref');
  ensureSpecProject(lenientPinDir);
  writeOverview(lenientPinDir);
  writeContext(lenientPinDir, '01-auth.md', 'spec-auth');
  writePlanFile(lenientPinDir, 'lenient.md', '# Lenient\n\n## Spec Context\n- `.ai-factory/specs/01-auth.md`\n\n## Tasks\n- [ ] Task 1\n');
  const lenientPinReport = await checkPlanSpecPins(lenientPinDir, '.ai-factory/plans/lenient.md');
  assert.ok(
    lenientPinReport.issues.some(issue => issue.state === 'unpinned'),
    `An existing spec ref without metadata must be reported as unpinned: ${JSON.stringify(lenientPinReport.issues)}`,
  );

  // --- from 07-review-audit-regressions.mjs:2782 ---
  // 58. Reference-only sections declare nothing: coverage bullets neither duplicate a
  // declaration nor satisfy an AC link.
  const refSectionDir = path.join(TEMP_DIR, 'reference-section-declarations');
  ensureSpecProject(refSectionDir);
  writeOverview(refSectionDir);
  writeSpecFile(refSectionDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

# Auth

## 6. Behavioral Requirements (EARS)
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL behave.

## 7. Acceptance Criteria (\`Given / When / Then\`)
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | Given a When b Then c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-999\` | \`Positive\` | Given a When b Then c | \`unit\` |

## 8. Coverage Appendix
- \`SPEC-AUTH-REQ-001\`: covered by \`SPEC-AUTH-AC-001\`
- \`SPEC-AUTH-REQ-999\`: covered by \`SPEC-AUTH-AC-002\`
`);
  const refSectionReport = await checkSpecs(refSectionDir);
  assert.ok(
    !refSectionReport.findings.some(f => f.code === 'spec-duplicate-id' && f.id === 'SPEC-AUTH-REQ-001'),
    `A coverage bullet must not duplicate a declaration: ${JSON.stringify(refSectionReport.findings.filter(f => f.code === 'spec-duplicate-id'))}`,
  );
  assert.ok(
    refSectionReport.findings.some(f => f.code === 'spec-broken-link' && f.message.includes('SPEC-AUTH-REQ-999')),
    `An AC link to an ID declared only in an appendix must stay broken: ${JSON.stringify(refSectionReport.findings.filter(f => f.code === 'spec-broken-link'))}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:97 ---
  // 66. Reference-only sections declare nothing, including tables and H3 descendants of an H2.
  const refTableDir = path.join(TEMP_DIR, 'reference-only-table');
  ensureSpecProject(refTableDir);
  writeSpecFile(refTableDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 9. Coverage

| AC ID | Status |
|---|---|
| \`SPEC-AUTH-AC-001\` | verified |
`);
  writeSpecFile(refTableDir, '01-auth.md', `---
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

### Coverage Notes
- \`SPEC-AUTH-REQ-001\` [MVP]: a nested duplicate mention, not a declaration

## 7. Acceptance Criteria
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | Positive | unit |
`);
  const refTableReport = await checkSpecs(refTableDir);
  assert.ok(
    !refTableReport.findings.some(f => f.code === 'spec-duplicate-id' && f.id === 'SPEC-AUTH-AC-001'),
    `A coverage table must not duplicate an AC declaration: ${JSON.stringify(refTableReport.findings.filter(f => f.code === 'spec-duplicate-id'))}`,
  );
  assert.ok(
    !refTableReport.findings.some(f => f.code === 'spec-duplicate-id' && f.id === 'SPEC-AUTH-REQ-001'),
    `An H3 Coverage Notes subsection must stay reference-only: ${JSON.stringify(refTableReport.findings.filter(f => f.code === 'spec-duplicate-id'))}`,
  );

  assert.equal(
    evaluatePlanSpecPinRef(
      { ...pinRef('1.0.0'), normalizationVersion: 'v0' },
      { sha256: 'b'.repeat(64), version: '1.0.0', status: 'accepted' },
    ).isDrifted,
    false,
    'A pin from another normalization contract must not also report content drift',
  );

  // --- from 07b-app-context-and-lifecycle.mjs:622 ---
  // 74. Global requirements use the APP context (SPEC-APP-<KIND>-NNN): the overview
  // declaration must be recognized as a declaration, and a [MVP] capability may link it.
  const appNfrDir = path.join(TEMP_DIR, 'app-context-nfr');
  ensureSpecProject(appNfrDir);
  writeSpecFile(appNfrDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 1 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-APP-NFR-001, SPEC-APP-INV-001\` | \`—\` | M1 |

## 6. Cross-Cutting Requirements (EARS)
- \`SPEC-APP-NFR-001\` [MVP]: THE SYSTEM SHALL authenticate every request.
- \`SPEC-APP-INV-001\` [MVP]: THE SYSTEM SHALL keep tenant data isolated.
`);
  writeSpecFile(appNfrDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Context AUTH

## 6. Behavioral Requirements (EARS)
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN a user logs in, THE SYSTEM SHALL authenticate.
- \`SPEC-AUTH-NFR-001\` [MVP]: THE SYSTEM SHALL log authentication attempts.

## 7. Acceptance Criteria (Given / When / Then)
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-APP-INV-001\` | \`Positive\` | **Given** x **When** y **Then** z | \`unit\` |
`);
  const appNfrCheck = await checkSpecs(appNfrDir);
  assert.ok(
    !appNfrCheck.findings.some(f =>
      f.code === 'spec-broken-link' &&
      (f.message.includes('SPEC-APP-NFR-001') || f.message.includes('SPEC-APP-INV-001'))),
    `SPEC-APP-* declarations in the overview must resolve scope links: ${JSON.stringify(appNfrCheck.findings)}`,
  );
  assert.ok(
    !appNfrCheck.findings.some(f => f.code === 'spec-orphan-requirement' && f.id === 'SPEC-APP-INV-001'),
    'A global APP invariant linked from an AC must not be reported as an orphan requirement',
  );
  const appNfrTrace = await traceSpecs(appNfrDir);
  const appNfrCap = appNfrTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.ok(appNfrCap, 'Trace must include the capability linking SPEC-APP-NFR-001');
  assert.ok(appNfrCap.linkedReqs.includes('SPEC-APP-NFR-001'), 'Trace must keep the APP NFR as a linked requirement');
  assert.ok(appNfrCap.linkedReqs.includes('SPEC-APP-INV-001'), 'Trace must keep the APP invariant as a linked requirement');

  // APP requirements are global and not exempt: a global NFR without any AC is an orphan just
  // like a context NFR, because the APP context owns ACs in the overview AC table.
  assert.ok(
    appNfrCheck.findings.some(f => f.code === 'spec-orphan-requirement' && f.id === 'SPEC-APP-NFR-001'),
    `A global APP NFR without any acceptance criterion must be reported as an orphan: ${JSON.stringify(appNfrCheck.findings)}`,
  );
  assert.ok(
    appNfrCheck.findings.some(f => f.code === 'spec-orphan-requirement' && f.id === 'SPEC-AUTH-NFR-001'),
    `A context NFR without any acceptance criterion must be reported as an orphan requirement: ${JSON.stringify(appNfrCheck.findings)}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:700 ---
  // 74b. The overview AC table is scanned: an APP AC verifying the global NFR clears the
  // orphan warning and resolves through the scope register.
  const appNfrOverviewPath = path.join(appNfrDir, '.ai-factory/specs/00-overview.md');
  const appNfrOverviewWithAc = `${fs.readFileSync(appNfrOverviewPath, 'utf8')}
## 7. Cross-Cutting Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-APP-AC-001\` | \`SPEC-APP-NFR-001\` | \`Security\` | **Given** a **When** b **Then** c | \`integration\` |
`.replace(
    '`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-APP-NFR-001, SPEC-APP-INV-001`',
    '`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-APP-NFR-001, SPEC-APP-INV-001, SPEC-APP-AC-001`',
  );
  writeSpecFile(appNfrDir, '00-overview.md', appNfrOverviewWithAc);
  const appNfrCheckWithAc = await checkSpecs(appNfrDir);
  assert.ok(
    !appNfrCheckWithAc.findings.some(f => f.code === 'spec-orphan-requirement' && f.id === 'SPEC-APP-NFR-001'),
    `An APP AC in the overview must clear the global NFR orphan warning: ${JSON.stringify(appNfrCheckWithAc.findings)}`,
  );
  const appNfrTraceWithAc = await traceSpecs(appNfrDir);
  const appNfrCapWithAc = appNfrTraceWithAc.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.ok(
    appNfrCapWithAc?.linkedAcs.includes('SPEC-APP-AC-001'),
    'The APP AC from the overview table must resolve through the scope register',
  );
  assert.ok(
    !appNfrTraceWithAc.orphanAcs.includes('SPEC-APP-AC-001'),
    `An APP AC whose global requirement is declared must not be an orphan: ${JSON.stringify(appNfrTraceWithAc.orphanAcs)}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:729 ---
  // 76. A context can override a global APP requirement for itself only.
  writePlanFile(appNfrDir, 'app-plan.md', `# APP Plan

## Tasks
- [ ] Task 1: Implement SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001, SPEC-AUTH-AC-002, SPEC-APP-AC-001, and SPEC-APP-INV-001
`);
  const noOverrideTrace = await traceSpecs(appNfrDir);
  assert.equal(
    noOverrideTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.coverage,
    'partial',
    'Without an override the global NFR is a required gap',
  );
  assert.deepEqual(
    noOverrideTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.overriddenReqs,
    [],
    'Without an override nothing is reported as overridden',
  );
  const appAuthPath = path.join(appNfrDir, '.ai-factory/specs/01-auth.md');
  const appAuthContent = fs.readFileSync(appAuthPath, 'utf8');
  writeSpecFile(appNfrDir, '01-auth.md',
    appAuthContent.replace('depends_on: [spec-overview]', 'depends_on: [spec-overview]\noverrides: [SPEC-AUTH-REQ-001]'));
  const badOverrideCheck = await checkSpecs(appNfrDir);
  assert.ok(
    badOverrideCheck.findings.some(f => f.code === 'spec-invalid-override' && f.level === 'fail'),
    'Overriding a non-APP requirement must fail',
  );
  writeSpecFile(appNfrDir, '01-auth.md',
    appAuthContent.replace('depends_on: [spec-overview]', 'depends_on: [spec-overview]\noverrides: [SPEC-APP-NFR-001]'));
  const overrideCheck = await checkSpecs(appNfrDir);
  assert.ok(
    !overrideCheck.findings.some(f => f.code === 'spec-invalid-override'),
    `A valid override of a declared APP requirement must not warn: ${JSON.stringify(overrideCheck.findings)}`,
  );
  const overrideTrace = await traceSpecs(appNfrDir);
  const overrideCap = overrideTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.equal(
    overrideCap?.coverage,
    'covered',
    `A context override must remove the global requirement from that context required set: ${JSON.stringify(overrideCap)}`,
  );
  assert.deepEqual(
    overrideCap?.overriddenReqs,
    ['SPEC-APP-NFR-001'],
    'The trace must report which global requirement the context overrides',
  );
  await pinPlanSpecContext(appNfrDir, '.ai-factory/plans/app-plan.md');
  const appPlanPinnedText = fs.readFileSync(path.join(appNfrDir, '.ai-factory/plans/app-plan.md'), 'utf8');
  assert.ok(
    appPlanPinnedText.includes('Overridden Global Requirements: SPEC-APP-NFR-001'),
    `The pinned plan must state which global requirement is overridden: ${appPlanPinnedText}`,
  );
  assert.ok(
    /Overridden Global Requirements: SPEC-APP-NFR-001 \(01-auth\.md\)/.test(appPlanPinnedText),
    `The overridden line must name every overriding context file: ${appPlanPinnedText}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:785 ---
  // 76b. Override matching tolerates an inconsistent Context column via the CAP ID segment.
  const appOverviewPath = path.join(appNfrDir, '.ai-factory/specs/00-overview.md');
  const appOverviewContent = fs.readFileSync(appOverviewPath, 'utf8');
  writeSpecFile(appNfrDir, '00-overview.md', appOverviewContent.replace('| `AUTH` | Login |', '| `AUTH-SERVICE` | Login |'));
  const aliasOverrideTrace = await traceSpecs(appNfrDir);
  assert.equal(
    aliasOverrideTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001')?.coverage,
    'covered',
    'Override must still apply via the CAP ID context segment when the Context column disagrees',
  );

  // --- from 07b-app-context-and-lifecycle.mjs:815 ---
  // 76d. Overrides are validated even when the declaring file has no frontmatter id.
  writeSpecFile(appNfrDir, '99-noid.md', `---
type: spec
status: accepted
overrides: [SPEC-AUTH-REQ-001]
---
<!-- aif:spec-mode:modular -->
# No ID
`);
  const noIdOverrideCheck = await checkSpecs(appNfrDir);
  assert.ok(
    noIdOverrideCheck.findings.some(f => f.code === 'spec-invalid-override' && f.level === 'fail'),
    `Overrides must be validated in files without a frontmatter id: ${JSON.stringify(noIdOverrideCheck.findings)}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:830 ---
  // 77. APP is reserved: it cannot be declared as a bounded context.
  const reservedAppDir = path.join(TEMP_DIR, 'reserved-app-context');
  ensureSpecProject(reservedAppDir);
  writeSpecFile(reservedAppDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 1 | \`APP\` | [01-app.md](01-app.md) | Global | Standard | accepted |
`);
  writeSpecFile(reservedAppDir, '01-app.md', `---
id: spec-app
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# APP
`);
  const reservedAppCheck = await checkSpecs(reservedAppDir);
  assert.ok(
    reservedAppCheck.findings.some(f => f.code === 'spec-reserved-context'),
    `APP must be reserved and rejected as a bounded context: ${JSON.stringify(reservedAppCheck.findings)}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:865 ---
  // 75. The overview declares APP requirement kinds in prose; APP ACs are declared from the
  // overview AC table, not from bullets.
  const overviewDeclared = extractDeclaredSpecIds(`## 6. Cross-Cutting Requirements
- \`SPEC-APP-NFR-001\` [MVP]: Global NFR.
- \`SPEC-APP-INV-001\` [MVP]: Global invariant.
- \`SPEC-APP-AC-001\` [MVP]: Not a declarable overview AC.
- \`SPEC-APP-CAP-001\` [MVP]: Overview capability.
`, true);
  assert.ok(
    overviewDeclared.includes('SPEC-APP-NFR-001') && overviewDeclared.includes('SPEC-APP-INV-001'),
    `The overview must declare APP requirement kinds, got: ${JSON.stringify(overviewDeclared)}`,
  );
  assert.ok(
    overviewDeclared.includes('SPEC-APP-CAP-001'),
    `The overview must keep declaring APP capabilities, got: ${JSON.stringify(overviewDeclared)}`,
  );
  assert.ok(
    !overviewDeclared.includes('SPEC-APP-AC-001'),
    'An APP AC bullet must not declare the AC; the overview AC table is its declaration site',
  );

  const germanAppendix = extractDeclaredSpecIds(`## Abdeckung
<!-- aif:section:references -->
- \`SPEC-APP-INV-001\` [MVP]: listed for coverage only
`, false);
  assert.deepEqual(germanAppendix, [],
    'An explicit reference-only marker must suppress declarations regardless of heading language');
  const germanAppendixUnmarked = extractDeclaredSpecIds(`## Abdeckung
- \`SPEC-APP-INV-001\` [MVP]: listed for coverage only
`, false);
  assert.ok(germanAppendixUnmarked.includes('SPEC-APP-INV-001'),
    'Without a marker the keyword heuristic is the fallback and does not know the German heading');
  const lateMarkerAppendix = extractDeclaredSpecIds(`## Abdeckung
- intro note
<!-- aif:section:references -->
- \`SPEC-APP-INV-001\` [MVP]: listed for coverage only
`, false);
  assert.ok(lateMarkerAppendix.includes('SPEC-APP-INV-001'),
    'A marker after section content must not retroactively mark the section reference-only');

  // --- from 08-audit-and-review-fixes.mjs:432 ---
  // 9. checkSpecs: overview open questions, HTML-commented Contexts Map entry, duplicate id graph,
  //    traceSpecs: EXT implementationState with AC, roadmap milestone sort order, impact normalization,
  //    auditArtifactsCommand JSON error envelope
  {
    const project = fs.mkdtempSync(path.join(TEMP_DIR, 'audit-fixes-check-trace-'));
    ensureSpecProject(project);
    writeConfig(project, 'workflow:\n  spec_policy: optional\n');
    writeRoadmap(project, [
      '# Roadmap',
      '',
      '## Milestones',
      '- [ ] **M2** - Second (Specs: `SPEC-AUTH-CAP-001`)',
      '- [ ] **M10** - Tenth (Specs: `SPEC-AUTH-CAP-002`)',
      '',
    ].join('\n'));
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
      '# Overview',
      '## Bounded Contexts Map',
      '<!-- aif:section:contexts-map -->',
      '| # | Context ID | Spec File | Responsibility | Chosen Preset | Status |',
      '|---|---|---|---|---|---|',
      '<!-- | 01 | `AUTH` | [01-auth.md](01-auth.md) | Auth | Std | `accepted` | -->',
      '## Master Scope Register',
      '<!-- aif:section:scope-register -->',
      '| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |',
      '|---|---|---|---|---|---|---|',
      '| `SPEC-AUTH-CAP-001` | `AUTH` | Core | `[MVP]` | `SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001` | `—` | M2 |',
      '| `SPEC-AUTH-CAP-002` | `AUTH` | Hook | `[Backlog + extension point]` | `SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002` | `AuthPort` | M10 |',
      '## Open Questions',
      '<!-- aif:section:open-questions -->',
      '- Should overview keep open question?',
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
      '# Auth',
      '## Layer 3 — Extensions',
      '<!-- aif:section:extensions -->',
      '| Cap ID | Item | Status | Linked Reqs | Extension Contract |',
      '|---|---|---|---|---|',
      '| `SPEC-AUTH-CAP-001` | Core | `[MVP]` | `SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001` | `—` |',
      '| `SPEC-AUTH-CAP-002` | Hook | `[Backlog + extension point]` | `SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002` | `AuthPort` |',
      '- `SPEC-AUTH-REQ-001` [MVP]: THE SYSTEM SHALL validate tokens.',
      '- `SPEC-AUTH-EXT-001` [Backlog + extension point]: THE SYSTEM SHALL reserve AuthPort.',
      '## Acceptance Criteria',
      '<!-- aif:section:acceptance-criteria -->',
      '| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |',
      '|---|---|---|---|---|',
      '| `SPEC-AUTH-AC-001` | `SPEC-AUTH-REQ-001` | `Positive` | Given token When checked Then valid | `unit` |',
      '| `SPEC-AUTH-AC-002` | `SPEC-AUTH-EXT-001` | `Extension-Contract` | Given hook When called Then works | `unit` |',
      '## Open Questions',
      '<!-- aif:section:open-questions -->',
      '- None',
      '',
    ].join('\n'));
    const planPath = writePlanFile(project, 'auth.md', [
      '# Plan',
      '',
      '## Tasks',
      '- [x] Implement SPEC-AUTH-CAP-001 SPEC-AUTH-REQ-001 SPEC-AUTH-AC-001',
      '- [x] Implement SPEC-AUTH-AC-002',
      '',
    ].join('\n'));
    await pinPlanSpecContext(project, planPath);

    const checkReport = await checkSpecs(project);
    assert.ok(
      checkReport.findings.some(f => f.code === 'spec-accepted-open-questions' && f.file === '.ai-factory/specs/00-overview.md'),
      'spec-accepted-open-questions must also be reported on accepted 00-overview.md',
    );
    assert.ok(
      checkReport.findings.some(f => f.code === 'spec-unindexed-context' && f.file === '.ai-factory/specs/01-auth.md'),
      'HTML-commented link in Bounded Contexts Map must NOT suppress spec-unindexed-context',
    );

    const trace = await traceSpecs(project);
    const extCap = trace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-002');
    assert.equal(
      extCap?.implementationState,
      'done',
      'EXT capability covered by a completed extension-contract AC task must report implementationState=done',
    );
    assert.deepEqual(
      trace.summary.byMilestone?.map(m => m.milestone),
      ['M2', 'M10'],
      'traceSpecs summary.byMilestone must preserve roadmap milestone order (M2 before M10)',
    );

    // Programmatic analyzeSpecImpact with ./ and backslash path
    const impact = await analyzeSpecImpact(project, '.\\.ai-factory\\specs\\01-auth.md');
    assert.equal(impact.found, true, 'analyzeSpecImpact must normalize ./ and \\ paths for programmatic callers');

    // auditArtifactsCommand --json error handling
    const origCwd = process.cwd();
    const origConsoleLog = console.log;
    const origConsoleError = console.error;
    const origExitCode = process.exitCode;
    let capturedOut = '';
    let capturedErr = '';
    try {
      process.chdir(project);
      console.log = (...args) => { capturedOut += args.join(' ') + '\n'; };
      console.error = (...args) => { capturedErr += args.join(' ') + '\n'; };

      process.exitCode = 0;
      capturedOut = '';
      capturedErr = '';
      await auditArtifactsCommand(['../outside.md'], { json: true });
      const outsideReport = JSON.parse(capturedOut);
      assert.equal(outsideReport.status, 'fail', 'outside-project target must return JSON status=fail');
      assert.equal(process.exitCode, 1, 'outside-project target must set process.exitCode=1');

      fs.writeFileSync(path.join(project, '.ai-factory', 'config.yaml'), 'paths: [\n');
      process.exitCode = 0;
      capturedOut = '';
      capturedErr = '';
      await auditArtifactsCommand([], { json: true });
      const corruptPayload = JSON.parse((capturedOut.trim() || capturedErr.trim()));
      assert.ok(
        corruptPayload.status === 'fail' || corruptPayload.status === 'error',
        'corrupt config.yaml must emit JSON fail/error status',
      );
      assert.equal(process.exitCode, 1, 'corrupt config.yaml must set process.exitCode=1');
    } finally {
      fs.rmSync(path.join(project, '.ai-factory', 'config.yaml'), { force: true });
      console.log = origConsoleLog;
      console.error = origConsoleError;
      process.chdir(origCwd);
      process.exitCode = origExitCode;
    }

    // Zai MAJOR-1: parser and pin writer share `+` connector in ## Spec Context
    const chainedRefs = parsePlanSpecContext([
      '## Spec Context',
      'Specs:',
      '- `a.md` (Version: 1.0.0, Status: accepted, SHA256: ' + 'a'.repeat(64) + ') + `b.md` (Version: 1.0.0, Status: accepted, SHA256: ' + 'b'.repeat(64) + ')',
    ].join('\n'));
    assert.deepEqual(chainedRefs.map(r => r.specFile), ['a.md', 'b.md'], 'parsePlanSpecContext must parse +-chained spec refs');

    // Zai MAJOR-2: multi-line inline code span with `<!--` must not hide subsequent declarations
    const multiLineSpanDoc = [
      'Example:',
      '`foo',
      '<!--',
      'bar`',
      '',
      '- `SPEC-AUTH-REQ-010`: THE SYSTEM SHALL preserve declarations after a multi-line code span.',
    ].join('\n');
    const multiLineScanned = scanMarkdownLines(multiLineSpanDoc);
    assert.ok(
      multiLineScanned.some(line => line.outside.includes('SPEC-AUTH-REQ-010')),
      'multi-line inline code span containing <!-- must not swallow subsequent lines',
    );

    // Zai MAJOR-3: underscore emphasis extracts IDs while identifier prefixes stay rejected
    assert.deepEqual(
      extractSpecTokens('Verify _SPEC-AUTH-REQ-001_ and __SPEC-AUTH-REQ-002__ and reject foo_SPEC-AUTH-REQ-003'),
      ['SPEC-AUTH-REQ-001', 'SPEC-AUTH-REQ-002'],
      'CommonMark underscore emphasis must extract SPEC IDs without allowing foo_SPEC-* prefixes',
    );

    // Review S-1: `+` bullets and multi-line HTML comments in Spec Changelog agree between hashing and checkSpecs
    const changelogSpecDir = path.join(project, '.ai-factory', 'specs');
    const changelogAuthPath = path.join(changelogSpecDir, '01-auth.md');
    const origAuth = fs.readFileSync(changelogAuthPath, 'utf8');
    try {
      const plusChangelogAuth = [
        origAuth.trimEnd(),
        '',
        '## Spec Changelog <!-- aif:section:changelog -->',
        '<!--',
        'multi-line changelog comment',
        '-->',
        '+ 1.1.0: Added note via plus bullet',
        '',
      ].join('\n');
      fs.writeFileSync(changelogAuthPath, plusChangelogAuth);
      const plusCheck = await checkSpecs(project);
      assert.ok(
        !plusCheck.findings.some(f => f.code === 'spec-changelog-unexpected-content'),
        'valid + bullets and multi-line HTML comments in Spec Changelog must not trigger spec-changelog-unexpected-content',
      );
      assert.equal(
        computeSpecHash(plusChangelogAuth),
        computeSpecHash(origAuth),
        '+ bullets and multi-line HTML comments in Spec Changelog must stay excluded from normalized SHA-256',
      );
    } finally {
      fs.writeFileSync(changelogAuthPath, origAuth);
    }

    // Zai MINOR: inline code `<!--` containing a URL must not trigger spec-comment-instruction
    try {
      const inlineCodeCommentAuth = `${origAuth.trimEnd()}\n\nExample: \`<!-- https://example.com -->\`\n`;
      fs.writeFileSync(changelogAuthPath, inlineCodeCommentAuth);
      const inlineCodeCheck = await checkSpecs(project);
      assert.ok(
        !inlineCodeCheck.findings.some(f => f.code === 'spec-comment-instruction'),
        '<!-- URL inside inline code must not trigger spec-comment-instruction',
      );
    } finally {
      fs.writeFileSync(changelogAuthPath, origAuth);
    }

    // Windows case-insensitive root plan path check (tested directly on Windows)
    if (process.platform === 'win32') {
      const lowerPlan = path.join(project, '.ai-factory', 'plan.md');
      fs.writeFileSync(lowerPlan, '# Fast Plan\n\n## Tasks\n- [ ] Task\n');
      const pinFast = await pinPlanSpecContext(project, lowerPlan);
      assert.equal(pinFast.pinned.length > 0, true, 'Windows case-insensitive PLAN.md vs plan.md must pin cleanly');
    }
  }

  Object.assign(shared, { appNfrDir, lineDiagDir, pinScopeDir, pinScopePlanAbs, pinScopePlanRel });
}
