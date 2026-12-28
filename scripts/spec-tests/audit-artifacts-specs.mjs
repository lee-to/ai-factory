// Covers: ai-factory audit-artifacts on spec <-> plan graph
// Moved from: 01-structure-and-contracts, 07-review-audit-regressions, 07b-app-context-and-lifecycle
import { createSpecFixtures } from './spec-test-fixtures.mjs';

export async function runAuditArtifactsSpecs(ctx, shared = {}) {
  const { Command, ROOT_DIR, TEMP_DIR, assert, cliPath, createSpecCliRunner, ensureSpecProject, execFileSync, fs, path, registerSpecCommands, runSpecCliInProcess, writePlanFile, writeSpecFile } = ctx;
  const { appNfrDir } = shared;
  const { writeOverview, writeContext } = createSpecFixtures(ctx);
  const { auditArtifactsCommand } = await import('../../dist/cli/commands/audit-artifacts.js');

  // --- from 01-structure-and-contracts.mjs:347 ---
  // 6. audit-artifacts compatibility on spec -> plan fixture
  const auditDir = path.join(TEMP_DIR, 'audit-fixture');
  ensureSpecProject(auditDir);
  writeSpecFile(auditDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
owners: [product, tech-lead]
affects: [plan-feature-auth]
---
<!-- aif:spec-mode:modular -->
# Product Specification Overview
`);
  writeSpecFile(auditDir, '01-auth.md', `---
id: spec-ctx-auth
type: spec
status: accepted
owners: [product]
depends_on: [spec-overview]
affects: [plan-feature-auth]
---
<!-- aif:spec-mode:modular -->
# Context: Auth
`);
  writePlanFile(auditDir, 'feature-auth.md', `---
id: plan-feature-auth
type: plan
status: active
owners: [engineering]
implements: [spec-overview, spec-ctx-auth]
---
# Implementation Plan: Auth
`);

  const auditOut = execFileSync(process.execPath, [cliPath, 'audit-artifacts', '--json'], {
    cwd: auditDir,
    encoding: 'utf8',
  });
  const parsed = JSON.parse(auditOut);
  assert.equal(parsed.status, 'pass', `audit-artifacts must pass on linked spec+plan fixture: ${auditOut}`);
  assert.equal(parsed.artifacts, 3, 'audit-artifacts must index 2 spec files + 1 plan file');

  // --- from 07-review-audit-regressions.mjs:595 ---
  // 12. audit-artifacts must accept targets when cwd is reached via a symlink.
  const auditSymlinkTarget = path.join(TEMP_DIR, 'audit-symlink-real');
  const auditSymlinkLink = path.join(TEMP_DIR, 'audit-symlink-alias');
  fs.mkdirSync(path.join(auditSymlinkTarget, '.ai-factory'), { recursive: true });
  fs.writeFileSync(path.join(auditSymlinkTarget, 'README.md'), '# Demo\n');
  let auditLinkCreated = false;
  try {
    fs.symlinkSync(auditSymlinkTarget, auditSymlinkLink, process.platform === 'win32' ? 'junction' : 'dir');
    auditLinkCreated = true;
  } catch (err) {
    // Symlinks/junctions may be unavailable in restricted environments.
    console.warn(`WARN: symlink unavailable (${err.code ?? err.message}); skipping audit-artifacts symlink test`);
  }
  if (auditLinkCreated) {
    const { auditArtifactsCommand } = await import('../../dist/cli/commands/audit-artifacts.js');
    const prevCwd = process.cwd();
    const prevExit = process.exitCode;
    const prevLog = console.log;
    let capturedJson = '';
    try {
      process.chdir(auditSymlinkLink);
      process.exitCode = undefined;
      console.log = (...parts) => {
        capturedJson += `${parts.map(String).join(' ')}\n`;
      };
      await auditArtifactsCommand(['README.md'], { json: true });
      const parsedAudit = JSON.parse(capturedJson);
      assert.equal(process.exitCode ?? 0, 0, `audit-artifacts via symlinked cwd must pass, got: ${capturedJson}`);
      assert.ok(
        !parsedAudit.findings.some(f => f.message.includes('outside the project boundary')),
        `Symlinked cwd must not trigger boundary error: ${capturedJson}`,
      );
    } finally {
      process.chdir(prevCwd);
      process.exitCode = prevExit;
      console.log = prevLog;
    }
  }

  // --- from 07-review-audit-regressions.mjs:1103 ---
  // 18. audit-artifacts must surface invalid workflow.spec_policy instead of swallowing config errors.
  const invalidAuditPolicyDir = path.join(TEMP_DIR, 'audit-invalid-spec-policy');
  ensureSpecProject(invalidAuditPolicyDir);
  fs.writeFileSync(path.join(invalidAuditPolicyDir, '.ai-factory', 'config.yaml'), 'workflow:\n  spec_policy: invalid_value\n');
  fs.writeFileSync(path.join(invalidAuditPolicyDir, 'README.md'), '# Demo\n');
  {
    const { auditArtifactsCommand } = await import('../../dist/cli/commands/audit-artifacts.js');
    const prevCwd = process.cwd();
    const prevExit = process.exitCode;
    const prevLog = console.log;
    let capturedJson = '';
    try {
      process.chdir(invalidAuditPolicyDir);
      process.exitCode = undefined;
      console.log = (...parts) => {
        capturedJson += `${parts.map(String).join(' ')}\n`;
      };
      await auditArtifactsCommand(['README.md'], { json: true });
      const parsedAudit = JSON.parse(capturedJson);
      assert.equal(process.exitCode, 1, `audit-artifacts with invalid spec_policy must exit 1, got: ${capturedJson}`);
      assert.ok(
        parsedAudit.findings.some(f => f.level === 'fail' && f.file === '.ai-factory/config.yaml' && f.message.includes('spec_policy')),
        `audit-artifacts must report invalid workflow.spec_policy, got: ${capturedJson}`,
      );
    } finally {
      process.chdir(prevCwd);
      process.exitCode = prevExit;
      console.log = prevLog;
    }
  }

  // --- from 07-review-audit-regressions.mjs:2677 ---
  // 52. audit-artifacts run from a subdirectory still audits the enclosing project.
  const subdirAuditDir = path.join(TEMP_DIR, 'audit-subdir-root');
  ensureSpecProject(subdirAuditDir);
  writeOverview(subdirAuditDir);
  fs.mkdirSync(path.join(subdirAuditDir, 'nested'), { recursive: true });
  {
    const { auditArtifactsCommand } = await import('../../dist/cli/commands/audit-artifacts.js');
    const prevCwd = process.cwd();
    const prevLog = console.log;
    let capturedJson = '';
    try {
      process.chdir(path.join(subdirAuditDir, 'nested'));
      process.exitCode = undefined;
      console.log = (...parts) => {
        capturedJson += `${parts.map(String).join(' ')}\n`;
      };
      await auditArtifactsCommand([], { json: true });
      const parsedAudit = JSON.parse(capturedJson);
      assert.ok(
        parsedAudit.artifacts >= 1,
        `audit-artifacts from a subdirectory must still index the project's artifacts, got: ${capturedJson}`,
      );
    } finally {
      process.chdir(prevCwd);
      console.log = prevLog;
      process.exitCode = undefined;
    }
  }

  // --- from 07b-app-context-and-lifecycle.mjs:796 ---
  // 76c. audit-artifacts accepts override targets (APP requirements are not frontmatter artifacts).
  const { auditArtifactsCommand: auditArtifactsCommandForOverrides } = await import('../../dist/cli/commands/audit-artifacts.js');
  const prevAuditCwd = process.cwd();
  const prevAuditLog = console.log;
  let auditReport = '';
  try {
    process.chdir(appNfrDir);
    console.log = (...parts) => { auditReport += `${parts.map(String).join(' ')}\n`; };
    await auditArtifactsCommandForOverrides([], {});
  } finally {
    process.chdir(prevAuditCwd);
    console.log = prevAuditLog;
    process.exitCode = undefined;
  }
  assert.ok(
    !auditReport.includes('overrides references unknown artifact'),
    `Override targets must not be reported as unknown artifacts: ${auditReport}`,
  );

  // --- from 07b-app-context-and-lifecycle.mjs:1074 ---
  // 82. auditArtifacts must pass knownSpecFiles into parsePlanSpecContext so lenient ## Spec Context
  // references without inline Version/Status/SHA256 metadata satisfy the orphan-spec check.
  const lenientAuditDir = path.join(TEMP_DIR, 'audit-lenient-known-specs');
  ensureSpecProject(lenientAuditDir);
  writeSpecFile(lenientAuditDir, '01-auth.md', `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
owners: [product]
---
<!-- aif:spec-mode:modular -->
## Behavioral Requirements <!-- aif:section:requirements -->
- \`SPEC-AUTH-REQ-001\` [MVP]: Authenticate session tokens.
`);
  writePlanFile(lenientAuditDir, 'lenient-plan.md', `# Auth Plan

## Spec Context
- .ai-factory/specs/01-auth.md

## Tasks
- [ ] Implement session token auth
`);
  const { auditArtifacts } = await import('../../dist/core/artifact-audit.js');
  const lenientAuditReport = await auditArtifacts(lenientAuditDir);
  assert.ok(
    !lenientAuditReport.findings.some(f => f.id === 'spec-auth' && /not referenced|unreferenced|orphan/i.test(f.message)),
    `Lenient ## Spec Context reference to known spec 01-auth.md must prevent orphan warning, got: ${JSON.stringify(lenientAuditReport.findings)}`,
  );

}
