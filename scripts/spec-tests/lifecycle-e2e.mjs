// Covers: end-to-end CLI lifecycle: hash -> pin -> check -> changelog edit -> normative drift -> open questions -> re-pin
// Moved from: 01-structure-and-contracts, 07b-app-context-and-lifecycle

export async function runLifecycleE2e(ctx, shared = {}) {
  const { TEMP_DIR, assert, cliPath, computeSpecHash, ensureSpecProject, ensureSpecsDir, execFileSync, exitCodeFromError, fs, isActiveSpecContent, normalizeSpecForHash, path, runSpecCliInProcess, writePlanFile, writeRoadmap, writeSpecFile } = ctx;

  // --- from 01-structure-and-contracts.mjs:392 ---
  // 7. Behavioral & golden tests: isActiveSpecContent, normalized hashing (CRLF/LF & changelog noise),
  //    ai-factory spec hash|check|status, and audit-artifacts --strict on standard plans without frontmatter.
  const baseOverview = `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
affects: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Technical Specification Overview: Demo

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Authentication | Standard | \`accepted\` |

## 5. Master Scope Register
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract (if \`[Backlog + extension point]\`) | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | \`—\` | Auth Foundation |
| \`SPEC-AUTH-CAP-002\` | \`AUTH\` | OAuth | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-002\` | \`OAuthPort\` | \`Backlog\` |

## 7. Spec Changelog <!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes | Affected Downstream Artifacts |
|---|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial overview | \`—\` |
`;
  const overviewWithChangelogEdit = baseOverview
    .replace('version: 1.0.0', 'version: 1.1.0')
    .replace('updated: 2026-12-01', 'updated: 2026-12-05')
    .replace('owners: [product]', 'owners: [product, tech-lead]')
    .replace('Initial overview', 'Updated changelog for unrelated context');
  const overviewCrlf = baseOverview.replace(/\n/g, '\r\n');
  const overviewNormativeChange = baseOverview.replace('Login', 'Passwordless Login');

  assert.equal(isActiveSpecContent(baseOverview), true, 'Valid overview must satisfy isActiveSpecContent');
  assert.equal(isActiveSpecContent(baseOverview.replace('<!-- aif:spec-mode:modular -->', '')), false,
    'Overview missing modular marker must fail isActiveSpecContent');
  assert.equal(isActiveSpecContent(baseOverview.replace('type: spec', 'type: note')), false,
    'Overview with non-spec type must fail isActiveSpecContent');
  assert.equal(computeSpecHash(baseOverview), computeSpecHash(overviewCrlf),
    'Normalized spec hash must be identical across LF and CRLF line endings');
  assert.equal(normalizeSpecForHash(baseOverview), normalizeSpecForHash(overviewWithChangelogEdit),
    'Volatile frontmatter metadata and Spec Changelog edits must not alter normalized spec text');
  assert.notEqual(computeSpecHash(baseOverview), computeSpecHash(overviewNormativeChange),
    'Normative requirement changes must change the spec hash');

  const cliSpecDir = path.join(TEMP_DIR, 'spec-cli-fixture');
  ensureSpecProject(cliSpecDir);
  const authContext = `---
id: spec-auth
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-01
depends_on: [spec-overview]
affects: []
---
<!-- aif:spec-mode:modular -->

# Context Specification: Auth (\`AUTH\`)

## 4. Layer 3 — Extensions & Scope Triage
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract | Rationale |
|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | Core |

## 6. Behavioral Requirements (EARS)
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN a user submits valid credentials, THE SYSTEM SHALL issue a session token.
- \`SPEC-AUTH-EXT-001\` [Backlog + extension point]: THE SYSTEM SHALL expose \`OAuthPort\`.

## 7. Acceptance Criteria (\`Given / When / Then\`)
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** valid user **When** login **Then** HTTP 200 | \`integration\` |
| \`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-EXT-001\` | \`Extension-Contract\` | **Given** stub **When** inspected **Then** compiles | \`unit\` |

## 8. Open Questions / Blockers
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial auth context |
`;
  writeSpecFile(cliSpecDir, '00-overview.md', baseOverview);
  writeSpecFile(cliSpecDir, '01-auth.md', authContext);
  writeRoadmap(cliSpecDir, '# Project Roadmap\n\n## Milestones\n\n- [ ] **Auth Foundation** — Core login\n');

  const hashJson = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'hash', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(hashJson.status, 'ok');
  assert.equal(hashJson.normalization, 'v1', 'spec hash --json must expose the normalization contract version');
  assert.equal(hashJson.files.length, 2);
  const overviewFileEntry = hashJson.files.find(f => f.file.endsWith('00-overview.md'));
  const authFileEntry = hashJson.files.find(f => f.file.endsWith('01-auth.md'));
  assert.ok(overviewFileEntry?.sha256, '00-overview.md hash entry must exist');
  assert.ok(authFileEntry?.sha256, '01-auth.md hash entry must exist');
  const overviewHash = overviewFileEntry.sha256;
  const authHash = authFileEntry.sha256;

  // Standard AI Factory plan WITHOUT YAML frontmatter, using ## Spec Context
  writePlanFile(cliSpecDir, 'feature-auth.md', `# Implementation Plan: Auth

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: ${overviewHash})
- \`.ai-factory/specs/01-auth.md\` (Version: 1.0.0, Status: accepted, SHA256: ${authHash})
In-Scope Requirements: SPEC-AUTH-CAP-001, SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001
Extension Points Reserved: SPEC-AUTH-EXT-001 (OAuthPort)
Deferred (Backlog): —
Excluded (Out of Scope): —
`);

  const strictAuditOut = JSON.parse(execFileSync(process.execPath, [cliPath, 'audit-artifacts', '--strict', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(strictAuditOut.status, 'pass',
    `audit-artifacts --strict must pass when a standard plan links specs via ## Spec Context: ${JSON.stringify(strictAuditOut)}`);

  // Documentation examples of ## Spec Context must not count as real spec references.
  const docsExampleDir = path.join(TEMP_DIR, 'audit-docs-example');
  ensureSpecsDir(docsExampleDir);
  fs.mkdirSync(path.join(docsExampleDir, 'docs'), { recursive: true });
  writeSpecFile(docsExampleDir, '00-overview.md', `---
id: spec-docs-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview
`);
  fs.writeFileSync(path.join(docsExampleDir, 'docs/example.md'), `# Docs

## Spec Context
Specs:
- \`.ai-factory/specs/00-overview.md\` (Version: 1.0.0, Status: accepted, SHA256: unverified)
`);
  const docsExampleAudit = JSON.parse(execFileSync(process.execPath, [cliPath, 'audit-artifacts', '--json'], {
    cwd: docsExampleDir,
    encoding: 'utf8',
  }));
  assert.ok(
    docsExampleAudit.findings.some(f => f.message.includes('Spec is not referenced by code/tests/docs metadata')),
    `Documentation examples of ## Spec Context must not suppress orphan-spec warnings: ${JSON.stringify(docsExampleAudit.findings)}`,
  );

  const checkPass = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(checkPass.status, 'pass', `spec check --strict must pass on clean fixture: ${JSON.stringify(checkPass)}`);

  // Updating Spec Changelog & version only must NOT cause plan drift
  writeSpecFile(cliSpecDir, '00-overview.md', overviewWithChangelogEdit);
  const checkAfterChangelog = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(checkAfterChangelog.status, 'pass',
    `Changelog-only edit must not trigger spec-drift: ${JSON.stringify(checkAfterChangelog)}`);

  // Normative edit MUST trigger WARN [spec-drift]
  writeSpecFile(cliSpecDir, '00-overview.md', overviewNormativeChange);
  const checkAfterNormative = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
    cwd: cliSpecDir,
    encoding: 'utf8',
  }));
  assert.equal(checkAfterNormative.status, 'warn');
  assert.ok(checkAfterNormative.findings.some(f => f.code === 'spec-drift'),
    'Normative edit must emit spec-drift finding');

  // Accepted context with open questions must FAIL spec check
  writeSpecFile(cliSpecDir, '01-auth.md',
    authContext.replace('- None', '- Unresolved session TTL decision'));
  let checkFailedCode = 0;
  let checkFailOut = '';
  try {
    execFileSync(process.execPath, [cliPath, 'spec', 'check', '--json'], {
      cwd: cliSpecDir,
      encoding: 'utf8',
    });
  } catch (err) {
    checkFailedCode = exitCodeFromError(err);
    checkFailOut = err.stdout ?? '';
  }
  assert.equal(checkFailedCode, 1, 'spec check must exit 1 on accepted spec with open questions');
  assert.ok(JSON.parse(checkFailOut).findings.some(f => f.code === 'spec-accepted-open-questions'),
    'spec check must report spec-accepted-open-questions');

  // --- from 07b-app-context-and-lifecycle.mjs:393 ---
  // 70. End-to-end lifecycle: active spec suite -> plan pin -> drift after a mid-flight spec
  // edit -> re-pin -> trace/impact/status consumers agree on the same fixture.
  const e2eDir = path.join(TEMP_DIR, 'end-to-end-lifecycle');
  ensureSpecProject(e2eDir);
  writeSpecFile(e2eDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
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
  const writeE2eContext = statement => writeSpecFile(e2eDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Auth

## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->

## 6. Behavioral Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL ${statement}.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Verification Method |
|---|---|---|---|
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | Positive | unit |

## 8. Open Questions
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial auth context |
`);
  writeE2eContext('authenticate users');
  writeRoadmap(e2eDir, '# Roadmap\n\n## Milestones\n\n- [ ] **M1** (Specs: `SPEC-AUTH-CAP-001`)\n');
  const e2ePlanRel = '.ai-factory/plans/e2e-plan.md';
  writePlanFile(e2eDir, 'e2e-plan.md', '# E2E Plan\n\n## Tasks\n- [ ] Task 1: implement SPEC-AUTH-CAP-001\n');

  const e2eCheck = await runSpecCliInProcess(e2eDir, ['check', '--json']);
  const e2eCheckReport = JSON.parse(e2eCheck.stdout);
  assert.ok(!e2eCheckReport.findings.some(f => f.level === 'fail'),
    `The E2E fixture must start clean, got: ${JSON.stringify(e2eCheckReport.findings.filter(f => f.level === 'fail'))}`);

  const e2ePin = await runSpecCliInProcess(e2eDir, ['pin', e2ePlanRel, '--json']);
  assert.equal(e2ePin.status, 0, `Initial pin must succeed: ${e2ePin.stderr}`);
  const e2ePinned = JSON.parse(e2ePin.stdout);
  assert.ok(e2ePinned.pinned.some(p => p.file.endsWith('01-auth.md')) && e2ePinned.pinned.some(p => p.file.endsWith('00-overview.md')),
    'Pin must include the overview and its context');

  const e2ePinCheck = await runSpecCliInProcess(e2eDir, ['pin', '--check', e2ePlanRel, '--json']);
  assert.equal(e2ePinCheck.status, 0, `Fresh pin must pass --check: ${e2ePinCheck.stdout}`);

  // A normative spec edit after planning must be visible as drift, not silently accepted.
  writeE2eContext('authenticate users with MFA');
  const driftedPinCheck = await runSpecCliInProcess(e2eDir, ['pin', '--check', e2ePlanRel, '--json']);
  assert.equal(driftedPinCheck.status, 1, 'A changed spec must fail pin --check');
  assert.ok(JSON.parse(driftedPinCheck.stdout).issues.some(i => i.state === 'drift'),
    'Drift must be reported by state, not only by exit code');
  const driftedCheck = await runSpecCliInProcess(e2eDir, ['check', '--json']);
  assert.ok(JSON.parse(driftedCheck.stdout).findings.some(f => f.code === 'spec-drift'),
    'spec check must warn about plan drift after a normative spec edit');

  const e2eRepin = await runSpecCliInProcess(e2eDir, ['pin', e2ePlanRel, '--json']);
  assert.equal(e2eRepin.status, 0, `Re-pin must succeed: ${e2eRepin.stderr}`);
  assert.equal((await runSpecCliInProcess(e2eDir, ['pin', '--check', e2ePlanRel, '--json'])).status, 0,
    'Re-pin must restore a passing pin check');

  const e2eTrace = JSON.parse((await runSpecCliInProcess(e2eDir, ['trace', '--json'])).stdout);
  const tracedCap = e2eTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.ok(tracedCap, 'Trace must include the MVP capability');
  assert.ok(tracedCap.linkedReqs.includes('SPEC-AUTH-REQ-001') && tracedCap.linkedAcs.includes('SPEC-AUTH-AC-001'),
    'Trace must link the requirement and its AC');
  assert.ok(tracedCap.plans.includes(e2ePlanRel), 'Trace must attribute the plan that implements the capability');

  const e2eImpact = JSON.parse((await runSpecCliInProcess(e2eDir, ['impact', 'SPEC-AUTH-REQ-001', '--json'])).stdout);
  assert.equal(e2eImpact.found, true, 'Impact must find a declared requirement');
  assert.ok(e2eImpact.affectedRequirements.includes('SPEC-AUTH-REQ-001'), 'Impact must report the requirement itself');
  assert.ok(e2eImpact.affectedPlans.includes(e2ePlanRel), 'Impact must reach the plan pinning the context');

  const e2eStatus = JSON.parse((await runSpecCliInProcess(e2eDir, ['status', '--json'])).stdout);
  assert.equal(e2eStatus.active, true, 'Status must report an active suite');
  assert.equal(e2eStatus.contexts.length, 1, 'Status must report the single context');

  Object.assign(shared, { authContext, baseOverview });
}
