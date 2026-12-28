// Fixtures shared by more than one spec test part. Every consumer builds its own copy under a
// distinct directory name, so parts stay independent of execution order.

// --- Small builders for the spec markdown scaffolding repeated across parts -----------------

/**
 * Canonical modular-spec frontmatter plus the activation marker.
 * `extra` is appended verbatim as additional frontmatter lines (e.g. `depends_on: [spec-overview]\n`).
 */
export function specHeader({ id, status = 'accepted', version = '1.0.0', owners = ['product'], extra = '' } = {}) {
  const meta = [];
  if (id !== undefined) meta.push(`id: ${id}`);
  meta.push('type: spec', `status: ${status}`);
  if (version) meta.push(`version: ${version}`);
  if (owners && owners.length > 0) meta.push(`owners: [${owners.join(', ')}]`);
  const extraLines = String(extra).replace(/\n$/, '');
  if (extraLines) meta.push(...extraLines.split('\n'));
  return `---\n${meta.join('\n')}\n---\n<!-- aif:spec-mode:modular -->\n`;
}

/** Overview Master Scope Register table; each row is the raw cell list without outer pipes. */
export function scopeRegisterTable(rows = []) {
  return [
    '| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |',
    '|---|---|---|---|---|---|---|',
    ...rows.map(row => `| ${row} |`),
    '',
  ].join('\n');
}

/** Context Layer 3 extensions table; each row is the raw cell list without outer pipes. */
export function extensionTable(rows = []) {
  return [
    '| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract (if applicable) | Rationale |',
    '|---|---|---|---|---|---|',
    ...rows.map(row => `| ${row} |`),
    '',
  ].join('\n');
}

/** Acceptance Criteria table; each row is the raw cell list without outer pipes. */
export function acTable(rows = []) {
  return [
    '| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |',
    '|---|---|---|---|---|',
    ...rows.map(row => `| ${row} |`),
    '',
  ].join('\n');
}

/** One pinned `Specs:` bullet, as emitted by `ai-factory spec pin`. */
export function pinLine(file, { version = '1.0.0', status = 'accepted', sha256 = 'a'.repeat(64), norm = 'v1' } = {}) {
  const normPart = norm ? `, Norm: ${norm}` : '';
  return `- \`${file}\` (Version: ${version}, Status: ${status}, SHA256: ${sha256}${normPart})`;
}

/**
 * Spec project with AUTH + BILLING contexts used by the review/impact/changelog regressions.
 */
export function createReview2Dir(ctx, dirName) {
  const { TEMP_DIR, ensureSpecsDir, fs, path, writeRoadmap, writeSpecFile } = ctx;
  const review2Dir = path.join(TEMP_DIR, dirName);
  ensureSpecsDir(review2Dir);
  fs.mkdirSync(path.join(review2Dir, '.ai-factory/plans/ultra-auth'), { recursive: true });
  writeRoadmap(review2Dir, '- [ ] **M1** — Core\n');
  writeSpecFile(review2Dir, '00-overview.md', `${specHeader({ id: 'spec-overview' })}
## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |
| 02 | \`BILLING\` | [02-billing.md](02-billing.md) | Billing | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
${scopeRegisterTable([
    '\`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1',
    '\`SPEC-AUTH-CAP-002\` | \`AUTH\` | Reset | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M1',
    '\`SPEC-AUTH-CAP-003\` | \`AUTH\` | SAML | \`[Backlog]\` | — | — | Backlog',
    '\`SPEC-AUTH-CAP-004\` | \`AUTH\` | Biometric | \`[Out of Scope]\` | — | — | Excluded',
    '\`SPEC-BILLING-CAP-001\` | \`BILLING\` | Invoice | \`[MVP]\` | \`SPEC-BILLING-REQ-001, SPEC-BILLING-AC-001\` | — | M1',
  ])}`);
  writeSpecFile(review2Dir, '01-auth.md', `${specHeader({ id: 'spec-auth', version: '2.0.0', owners: [], extra: 'depends_on: [spec-overview]\n' })}
## 6. Requirements
- \`SPEC-AUTH-REQ-001\` [MVP]: THE SYSTEM SHALL authenticate the user.
- \`SPEC-AUTH-REQ-002\` [MVP]: Password reset.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
${acTable([
    '\`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\`',
    '\`SPEC-AUTH-AC-002\` | \`SPEC-AUTH-REQ-002\` | \`Positive\` | **Given** r **When** s **Then** t | \`unit\`',
  ])}`);
  writeSpecFile(review2Dir, '02-billing.md', `${specHeader({ id: 'spec-billing', owners: [], extra: 'depends_on: [spec-overview]\n' })}
## 6. Requirements
- \`SPEC-BILLING-REQ-001\` [MVP]: Invoice.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->
${acTable([
    '\`SPEC-BILLING-AC-001\` | \`SPEC-BILLING-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\`',
  ])}`);
  return review2Dir;
}

/**
 * Overview with a malformed Contexts Map / Scope Register used to check line-number
 * diagnostics on open-questions, unindexed-context, AC broken-link, context-missing,
 * malformed-table header, and SPEC tokens inside HTML comments.
 */
export function createLineDiagDir(ctx, dirName) {
  const { TEMP_DIR, ensureSpecProject, path, writeConfig, writeSpecFile } = ctx;
  const lineDiagDir = path.join(TEMP_DIR, dirName);
  ensureSpecProject(lineDiagDir);
  writeConfig(lineDiagDir, 'workflow:\n  spec_policy: required\n');
  writeSpecFile(lineDiagDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
## 4. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Role | Depends On | Status |
|---|---|---|---|---|---|

## 5. Master Scope Register
<!-- aif:section:scope-register -->
<!--
  Historical note mentioning SPEC-CORE-CAP-001 inside HTML comment
-->
| Wrong | Header | Columns |
|---|---|---|
| a | b | c |
`);
  return lineDiagDir;
}

/**
 * Rich spec/plan fixture (overview + contexts, ultra and fast plans) used by the pin/trace suite.
 */
export function createTracePinDir(ctx, dirName) {
  const { TEMP_DIR, ensureSpecsDir, fs, path, writeConfig, writeRoadmap, writeSpecFile } = ctx;
  const tracePinDir = path.join(TEMP_DIR, dirName);
  ensureSpecsDir(tracePinDir);
  fs.mkdirSync(path.join(tracePinDir, '.ai-factory/plans/ultra-auth'), { recursive: true });
  writeConfig(tracePinDir, `workflow:\n  spec_policy: required\n`);
  writeRoadmap(tracePinDir, '- [ ] **M1** — Core\n');
  writeSpecFile(tracePinDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
owners: [product]
version: 1.0.0
updated: 2026-12-05
affects: [spec-auth]
---
<!-- aif:spec-mode:modular -->

# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | \`accepted\` |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
${scopeRegisterTable([
    '\`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | — | M1',
    '\`SPEC-AUTH-CAP-002\` | \`AUTH\` | MFA | \`[MVP]\` | \`SPEC-AUTH-REQ-002, SPEC-AUTH-AC-002\` | — | M1',
    '\`SPEC-AUTH-CAP-003\` | \`AUTH\` | SAML | \`[Backlog + extension point]\` | \`SPEC-AUTH-EXT-001, SPEC-AUTH-AC-003\` | \`SamlPort\` | Backlog',
    '\`SPEC-AUTH-CAP-004\` | \`AUTH\` | Audit | \`[Backlog]\` | — | — | Backlog',
  ])}`);
  // Only prepared fixtures are shared with later parts; deterministic values (cliPath,
  // runSpecCliInProcess) are built once in the runner so a failure here cannot starve them.
  return tracePinDir;
}

/** Plan entrypoint used by the scoped-pin suite and its downstream consumers. */
export const IDENTITY_PLAN_REL = '.ai-factory/plans/identity-plan.md';

/**
 * Project with a superseded 00-overview.md and an active context, used to check pinning and
 * status behavior when the overview is historical.
 */
export function createSupOverviewDir(ctx, dirName) {
  const { TEMP_DIR, ensureSpecProject, path, writePlanFile, writeSpecFile } = ctx;
  const supOverviewDir = path.join(TEMP_DIR, dirName);
  ensureSpecProject(supOverviewDir);
  writeSpecFile(supOverviewDir, '00-overview.md', `${specHeader({ id: 'spec-overview', status: 'superseded', extra: 'supersedes: [spec-v0]\n' })}## 5. Master Scope Register
<!-- aif:section:scope-register -->
${scopeRegisterTable([
    '\`SPEC-OLD-CAP-001\` | \`OLD\` | Legacy | \`[MVP]\` | \`SPEC-OLD-REQ-001, SPEC-OLD-AC-001\` | — | M1',
    '\`SPEC-OLD-CAP-002\` | \`OLD\` | LegacyBacklog | \`[Backlog]\` | — | — | Backlog',
  ])}`);
  writeSpecFile(supOverviewDir, '01-active.md', `---
id: spec-active
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Active
`);
  writePlanFile(supOverviewDir, 'p.md', '# Plan\n\n## Tasks\n- [ ] Task 1\n');
  return supOverviewDir;
}

// Moved from 07-fixtures.mjs: both modules were shared fixtures with different APIs.

export function createSpecFixtures({ writeSpecFile }) {
  const writeOverview = (dir) => writeSpecFile(dir, '00-overview.md', `${specHeader({ id: 'spec-overview', owners: [] })}
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 1 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
${scopeRegisterTable()}`);
  const writeContext = (dir, fileName, id, dependsOn = []) =>
    writeSpecFile(dir, fileName, `${specHeader({ id, owners: [], extra: dependsOn.length > 0 ? `depends_on: [${dependsOn.join(', ')}]\n` : '' })}
# ${id}

## 4. Layer 3 — Extensions
<!-- aif:section:extensions -->

## 6. Requirements
- \`${id.toUpperCase()}-REQ-001\` [MVP]: THE SYSTEM SHALL behave.

## 7. Acceptance Criteria
<!-- aif:section:acceptance-criteria -->

## 8. Open Questions
<!-- aif:section:open-questions -->
- None

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | 2026-12-01 | init | Initial context |
`);
  return { writeOverview, writeContext };
}

export const pinRef = version => ({
  specFile: 'x.md',
  pinnedVersion: version,
  pinnedStatus: 'accepted',
  pinnedSha256: 'a'.repeat(64),
  rawSha256: 'a'.repeat(64),
  hasMetadataBlock: true,
});
