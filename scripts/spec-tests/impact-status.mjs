// Covers: spec impact, spec status, and core helpers
// Moved from: 04-audit-fixes-and-impact, 05-comprehensive-audit-fixes, 06-scope-and-metadata-checks, 07-review-audit-regressions, 07b-app-context-and-lifecycle

export async function runImpactStatus(ctx, shared = {}) {
  const { TEMP_DIR, analyzeSpecImpact, assert, assertMatchesSchema, checkSpecs, cliPath, ensureSpecProject, ensureSpecsDir, execFileSync, exitCodeFromError, fs, parseCliJson, path, pinPlanSpecContext, read, runSpecCliInProcess, traceSpecs, writePlanFile, writeRoadmap, writeSpecFile } = ctx;
  const { auditFixDir, changelogGuardDir, lineDiagDir, mixedCaseMsDir } = shared;
  const reportSchema = JSON.parse(read('schemas/spec-reports.schema.json'));

  // --- from 04-audit-fixes-and-impact.mjs:499 ---
  // 28. Review Regression Fixes: multi-context spec impact precision & artifact/slug queries,
  //     traceSpecs implementationState with ### subheadings above [x] checkboxes, and
  //     findLineNumber ignoring fenced code blocks and token prefix collisions.
  const multiImpactDir = path.join(TEMP_DIR, 'multi-impact-regression');
  ensureSpecProject(multiImpactDir);
  writeRoadmap(multiImpactDir, '- [ ] **M1** — Core\n');
  writeSpecFile(multiImpactDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->

\`\`\`md
SPEC-AUTH-CAP-001
\`\`\`

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`IDENTITY\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`BILLING\` | [02-billing.md](02-billing.md) | Billing | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-0010\` | \`IDENTITY\` | Token Rotation | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M1 |
| \`SPEC-AUTH-CAP-001\` | \`IDENTITY\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M99 |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoicing | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M1 |
`);
  writeSpecFile(multiImpactDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 - Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |
| \`SPEC-AUTH-CAP-0010\` | Token Rotation | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | Core |

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL authenticate the user.
- \`SPEC-AUTH-REQ-002\` [MVP]: THE SYSTEM SHALL rotate tokens.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writeSpecFile(multiImpactDir, '02-billing.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->

## 4. Layer 3 - Extensions
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-BILLING-CAP-001\` | Invoicing | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | Core |

## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: THE SYSTEM SHALL issue invoices.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
`);
  writePlanFile(multiImpactDir, 'auth-plan.md', `# Auth Plan

## Tasks
### Login (SPEC-AUTH-REQ-001)
- [x] Task 1: Implement SPEC-AUTH-REQ-001 and SPEC-AUTH-AC-001
- [x] Task 2: Implement SPEC-AUTH-REQ-002 and SPEC-AUTH-AC-002
`);
  writePlanFile(multiImpactDir, 'billing-plan.md', `# Billing Plan

## Tasks
- [ ] Task 1: Implement SPEC-BILLING-REQ-001 and SPEC-BILLING-AC-001
`);
  await pinPlanSpecContext(multiImpactDir, '.ai-factory/plans/auth-plan.md', { contexts: ['auth'] });
  await pinPlanSpecContext(multiImpactDir, '.ai-factory/plans/billing-plan.md', { contexts: ['billing'] });

  const reqImpact = await analyzeSpecImpact(multiImpactDir, 'SPEC-AUTH-REQ-001');
  assert.deepEqual(reqImpact.dependentArtifacts, [], 'SPEC-AUTH-REQ-001 must not cascade through 00-overview.md to 02-billing.md');
  assert.deepEqual(reqImpact.affectedCapabilities, ['SPEC-AUTH-CAP-001']);
  assert.deepEqual(reqImpact.affectedPlans, ['.ai-factory/plans/auth-plan.md'], 'SPEC-AUTH-REQ-001 must not implicate billing-plan.md');

  for (const selector of ['spec-auth', '01-auth.md', 'auth']) {
    const ctxImpact = await analyzeSpecImpact(multiImpactDir, selector);
    assert.equal(ctxImpact.found, true, `Impact query "${selector}" must find 01-auth.md`);
    assert.ok(ctxImpact.affectedCapabilities.includes('SPEC-AUTH-CAP-001'), `Impact query "${selector}" must populate affectedCapabilities`);
    assert.ok(ctxImpact.affectedRequirements.includes('SPEC-AUTH-REQ-001'), `Impact query "${selector}" must populate affectedRequirements`);
    assert.ok(ctxImpact.affectedAcs.includes('SPEC-AUTH-AC-001'), `Impact query "${selector}" must populate affectedAcs`);
    assert.deepEqual(ctxImpact.affectedPlans, ['.ai-factory/plans/auth-plan.md'], `Impact query "${selector}" must target auth-plan.md only`);
  }

  const subheadingTrace = await traceSpecs(multiImpactDir);
  const authCapTrace = subheadingTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.equal(
    authCapTrace?.implementationState,
    'done',
    '### subheading mentioning SPEC-AUTH-REQ-001 above [x] checkboxes must not force in-progress',
  );

  const lineBoundaryCheck = await checkSpecs(multiImpactDir);
  const m99Finding = lineBoundaryCheck.findings.find(f => f.code === 'spec-roadmap-mismatch' && f.id === 'SPEC-AUTH-CAP-001');
  const overviewLines = fs.readFileSync(path.join(multiImpactDir, '.ai-factory/specs/00-overview.md'), 'utf8').split('\n');
  const expectedLine = overviewLines.findIndex(l => l.includes('`SPEC-AUTH-CAP-001`')) + 1;
  assert.equal(
    m99Finding?.line,
    expectedLine,
    'findLineNumber must skip fenced code blocks and prefix matches (SPEC-AUTH-CAP-0010)',
  );

  // Additional edge-case coverage: context-to-context depends_on chain, direct spec-overview query, and Mermaid quote escaping
  writeSpecFile(multiImpactDir, '03-checkout.md', `---
id: spec-checkout
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-auth]
---
<!-- aif:spec-mode:modular -->

## 6. Requirements
- \`SPEC-CHK-REQ-001\` [MVP]: Require auth session.
`);
  writePlanFile(multiImpactDir, 'checkout-plan.md', `# Checkout Plan

## Tasks
- [ ] Task 1: Implement SPEC-CHK-REQ-001
`);
  await pinPlanSpecContext(multiImpactDir, '.ai-factory/plans/checkout-plan.md', { contexts: ['checkout'] });

  const chainedReqImpact = await analyzeSpecImpact(multiImpactDir, 'SPEC-AUTH-REQ-001');
  assert.deepEqual(
    chainedReqImpact.dependentArtifacts.map(a => a.file),
    ['.ai-factory/specs/03-checkout.md'],
    'SPEC-AUTH-REQ-001 must propagate through spec-auth -> spec-checkout without pulling 02-billing.md',
  );
  assert.deepEqual(
    chainedReqImpact.affectedPlans,
    ['.ai-factory/plans/auth-plan.md', '.ai-factory/plans/checkout-plan.md'],
    'Chained context dependency must include checkout-plan.md and exclude billing-plan.md',
  );

  const overviewImpact = await analyzeSpecImpact(multiImpactDir, 'spec-overview');
  assert.equal(overviewImpact.found, true, 'Direct spec-overview impact query must succeed');
  assert.deepEqual(
    overviewImpact.dependentArtifacts.map(a => a.file).sort(),
    ['.ai-factory/specs/01-auth.md', '.ai-factory/specs/02-billing.md', '.ai-factory/specs/03-checkout.md'],
    'Direct spec-overview query must cascade to all dependent contexts',
  );
  assert.deepEqual(
    overviewImpact.affectedPlans,
    ['.ai-factory/plans/auth-plan.md', '.ai-factory/plans/billing-plan.md', '.ai-factory/plans/checkout-plan.md'],
  );

  const mermaidEscapeDir = path.join(TEMP_DIR, 'mermaid-escape');
  ensureSpecsDir(mermaidEscapeDir);
  writeSpecFile(mermaidEscapeDir, '00-overview.md', `---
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
| \`CAP-"QUOTE"\` | \`AUTH\` | Quoted | \`[MVP]\` | — | — | M1 |
`);
  const escapedMermaid = execFileSync(process.execPath, [cliPath, 'spec', 'trace', '--format', 'mermaid'], {
    cwd: mermaidEscapeDir,
    encoding: 'utf8',
  });
  assert.ok(
    escapedMermaid.includes('&quot;QUOTE&quot;') && !escapedMermaid.includes('["CAP-"QUOTE"'),
    `Mermaid formatter must escape double quotes in node labels, got:\n${escapedMermaid}`,
  );

  // --- from 04-audit-fixes-and-impact.mjs:697 ---
  // 29. Review suggestions: impact ignores Spec Changelog & resolves AC->REQ->CAP,
  //     checkSpecs allows wrapped changelog bullets & sets line on duplicate CAP owner,
  //     and spec check --fail-on text output labels promoted findings as FAIL.
  const reviewSugDir = path.join(TEMP_DIR, 'review-suggestions');
  ensureSpecProject(reviewSugDir);
  writeRoadmap(reviewSugDir, '- [ ] **M1** — Core\n');
  writeSpecFile(reviewSugDir, '00-overview.md', `---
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
| 02 | \`BILLING\` | [02-billing.md](02-billing.md) | Billing | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1 |
| \`SPEC-BILLING-CAP-001\` | \`BILLING\` | Billing | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M1 |
`);
  writeSpecFile(reviewSugDir, '01-auth.md', `---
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

## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL authenticate the user.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-001\` | \`Negative\` | **Given** bad **When** b **Then** err | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog <!-- aif:section:changelog -->
<!-- aif:section:changelog -->
- 1.0.0: Initial auth spec
  with wrapped continuation line.
`);
  writeSpecFile(reviewSugDir, '02-billing.md', `---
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
| \`SPEC-BILLING-CAP-001\` | Billing | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | Core |

## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: THE SYSTEM SHALL issue invoices.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |

## 8. Open Questions
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog <!-- aif:section:changelog -->
<!-- aif:section:changelog -->
| Version | Date | Summary |
|---|---|---|
| 1.0.0 | 2026-12-07 | Moved SPEC-AUTH-REQ-001 out of billing |
`);
  writePlanFile(reviewSugDir, 'auth-plan.md', '# Auth Plan\n\n## Tasks\n- [ ] Task 1\n');
  writePlanFile(reviewSugDir, 'billing-plan.md', '# Billing Plan\n\n## Tasks\n- [ ] Task 1\n');
  await pinPlanSpecContext(reviewSugDir, '.ai-factory/plans/auth-plan.md', { contexts: ['auth'] });
  await pinPlanSpecContext(reviewSugDir, '.ai-factory/plans/billing-plan.md', { contexts: ['billing'] });

  const wrappedChangelogCheck = await checkSpecs(reviewSugDir);
  assert.equal(
    wrappedChangelogCheck.status,
    'pass',
    `Wrapped list continuation in Spec Changelog must pass checkSpecs: ${JSON.stringify(wrappedChangelogCheck.findings)}`,
  );

  const changelogIgnoreImpact = await analyzeSpecImpact(reviewSugDir, 'SPEC-AUTH-REQ-001');
  assert.deepEqual(
    changelogIgnoreImpact.matchedArtifacts.map(a => a.file),
    ['.ai-factory/specs/01-auth.md'],
    'analyzeSpecImpact must ignore SPEC-* tokens mentioned only inside another context Spec Changelog',
  );
  assert.deepEqual(
    changelogIgnoreImpact.affectedPlans,
    ['.ai-factory/plans/auth-plan.md'],
    'analyzeSpecImpact must not pull billing-plan.md due to changelog mention in 02-billing.md',
  );

  const acReverseImpact = await analyzeSpecImpact(reviewSugDir, 'SPEC-AUTH-AC-002');
  assert.deepEqual(
    acReverseImpact.affectedCapabilities,
    ['SPEC-AUTH-CAP-001'],
    'analyzeSpecImpact for AC not listed verbatim in 00-overview.md must still resolve CAP via AC -> REQ -> CAP',
  );

  // Trigger spec-drift -> --fail-on text output must print FAIL [spec-drift]
  fs.writeFileSync(
    path.join(reviewSugDir, '.ai-factory/specs/01-auth.md'),
    fs.readFileSync(path.join(reviewSugDir, '.ai-factory/specs/01-auth.md'), 'utf8').replace('authenticate the user.', 'authenticate the user v2.'),
  );
  let failOnTextExit = 0;
  let failOnTextOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--fail-on', 'spec-drift'], {
      cwd: reviewSugDir,
      encoding: 'utf8',
    });
  } catch (err) {
    failOnTextExit = exitCodeFromError(err);
    failOnTextOut = err.stdout ?? '';
  }
  assert.equal(failOnTextExit, 1, 'spec check --fail-on spec-drift must exit 1 in text format');
  assert.ok(
    failOnTextOut.includes('FAIL [spec-drift]'),
    `spec check --fail-on spec-drift text output must print FAIL [spec-drift], got:\n${failOnTextOut}`,
  );

  // Duplicate CAP owner finding must carry line number
  fs.writeFileSync(
    path.join(reviewSugDir, '.ai-factory/specs/02-billing.md'),
    fs.readFileSync(path.join(reviewSugDir, '.ai-factory/specs/02-billing.md'), 'utf8').replace('SPEC-BILLING-CAP-001', 'SPEC-AUTH-CAP-001'),
  );
  const dupOwnerLineCheck = await checkSpecs(reviewSugDir);
  const dupOwnerFinding = dupOwnerLineCheck.findings.find(f => f.code === 'spec-duplicate-cap-owner');
  assert.ok(dupOwnerFinding && dupOwnerFinding.line && dupOwnerFinding.line > 0, 'spec-duplicate-cap-owner must include line number');

  // --- from 05-comprehensive-audit-fixes.mjs:239 ---
  // (d) spec impact nonexistent SPEC-* ID returns found: false
  const nonexistentImpact = await analyzeSpecImpact(auditFixDir, 'SPEC-CORE-REQ-999');
  assert.equal(nonexistentImpact.found, false, 'analyzeSpecImpact for nonexistent SPEC ID must return found: false');
  assert.deepEqual(nonexistentImpact.affectedCapabilities, []);
  assert.deepEqual(nonexistentImpact.affectedRequirements, []);

  // --- from 06-scope-and-metadata-checks.mjs:55 ---
  // (q) analyzeSpecImpact matches plan body tokens when plan has no ## Spec Context and validates in-process CLI JSON
  const impactNoCtx = await analyzeSpecImpact(lineDiagDir, 'SPEC-CORE-REQ-001');
  assert.equal(impactNoCtx.found, true);
  assert.ok(impactNoCtx.affectedPlans.includes('.ai-factory/plans/no-ctx.md'));
  const lineDiagJsonRes = await runSpecCliInProcess(lineDiagDir, ['check', '--json']);
  assert.equal(lineDiagJsonRes.status, 1);
  assertMatchesSchema(parseCliJson(lineDiagJsonRes, 'spec check --json'), reportSchema.$defs.SpecCheckReport, reportSchema.$defs, 'SpecCheckReport.lineDiagnostics');

  // --- from 06-scope-and-metadata-checks.mjs:372 ---
  // (w) spec impact from subdirectory resolves relative path targets (../specs/01-core.md) and preserves bare filename lookup
  const impactSubdirRel = await runSpecCliInProcess(path.join(mixedCaseMsDir, '.ai-factory/plans'), ['impact', '../specs/01-core.md', '--json']);
  assert.equal(impactSubdirRel.status, 0);
  const impactSubdirRelJson = JSON.parse(impactSubdirRel.stdout);
  assert.equal(impactSubdirRelJson.found, true, 'spec impact ../specs/01-core.md from subdirectory must resolve to .ai-factory/specs/01-core.md');
  assert.equal(impactSubdirRelJson.matchedArtifacts[0]?.file, '.ai-factory/specs/01-core.md');

  const impactSubdirBase = await runSpecCliInProcess(path.join(mixedCaseMsDir, '.ai-factory/plans'), ['impact', '01-core.md', '--json']);
  assert.equal(impactSubdirBase.status, 0);
  const impactSubdirBaseJson = JSON.parse(impactSubdirBase.stdout);
  assert.equal(impactSubdirBaseJson.found, true, 'spec impact 01-core.md from subdirectory must keep bare-filename lookup');
  assert.equal(impactSubdirBaseJson.matchedArtifacts[0]?.file, '.ai-factory/specs/01-core.md');

  // --- from 07-review-audit-regressions.mjs:1730 ---
  // 27. spec impact accepts --dir and resolves the override.
  const impactDirRes = await runSpecCliInProcess(changelogGuardDir, [
    'impact', 'spec-overview', '--dir', '.ai-factory/specs', '--json',
  ]);
  assert.equal(impactDirRes.status, 0);
  assert.equal(JSON.parse(impactDirRes.stdout).found, true,
    'spec impact --dir must resolve the specs directory override');

  // --- from 07b-app-context-and-lifecycle.mjs:1104 ---
  // 83. analyzeSpecImpact must register normalized frontmatter.id for both directly matched specs
  // and transitive dependents when filename differs from the Context column in 00-overview.md.
  const fmImpactDir = path.join(TEMP_DIR, 'impact-context-fmid');
  ensureSpecProject(fmImpactDir);
  writeSpecFile(fmImpactDir, '00-overview.md', `---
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
| \`SPEC-BILLING-CAP-001\` | Billing | Invoices | \`[MVP]\` | N/A | N/A | M2 |
`);
  writeSpecFile(fmImpactDir, '99-custom.md', `---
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
  writeSpecFile(fmImpactDir, '98-dep.md', `---
id: spec-billing
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-auth]
---
<!-- aif:spec-mode:modular -->
## Behavioral Requirements <!-- aif:section:requirements -->
- \`SPEC-BILLING-REQ-001\` [MVP]: Record invoices.
`);
  const fmImpact = await analyzeSpecImpact(fmImpactDir, 'spec-auth');
  assert.ok(
    fmImpact.affectedCapabilities.includes('SPEC-AUTH-CAP-001'),
    `analyzeSpecImpact(spec-auth) must include SPEC-AUTH-CAP-001 via frontmatter.id, got: ${JSON.stringify(fmImpact)}`,
  );
  assert.ok(
    fmImpact.affectedCapabilities.includes('SPEC-BILLING-CAP-001'),
    `analyzeSpecImpact(spec-auth) must include transitive dependent SPEC-BILLING-CAP-001 via frontmatter.id, got: ${JSON.stringify(fmImpact)}`,
  );

}
