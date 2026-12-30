import chalk from 'chalk';
import type { ArtifactAuditFinding, ArtifactRecord } from '../../core/artifact-audit.js';
import { auditArtifacts } from '../../core/artifact-audit.js';
import { sanitizeTerminalLine } from '../../utils/text.js';

interface AuditOptions {
  json?: boolean;
  strict?: boolean;
}

function printHumanReport(
  artifacts: ArtifactRecord[],
  findings: ArtifactAuditFinding[],
  markdownWithoutMetadata: number,
  strict: boolean,
): void {
  const failCount = findings.filter(finding => finding.level === 'fail').length;
  const warnCount = findings.filter(finding => finding.level === 'warn').length;
  const effectiveFailCount = strict ? failCount + warnCount : failCount;

  console.log(chalk.bold('Artifact Audit'));
  console.log(`Artifacts indexed: ${artifacts.length}`);
  console.log(`Markdown without artifact metadata: ${markdownWithoutMetadata}`);
  console.log(`Findings: ${failCount} fail, ${warnCount} warn${strict ? ' (strict treats warnings as failures)' : ''}`);
  console.log('');

  if (findings.length === 0) {
    console.log(chalk.green('PASS No artifact graph issues found.'));
    return;
  }

  for (const finding of findings) {
    const isFail = finding.level === 'fail' || strict;
    const label = isFail ? chalk.red('FAIL') : chalk.yellow('WARN');
    const location = [
      finding.file ? sanitizeTerminalLine(finding.file) : undefined,
      finding.id ? sanitizeTerminalLine(finding.id) : undefined,
    ]
      .filter(Boolean)
      .join(' ');
    console.log(`${label} ${location ? `${location}: ` : ''}${sanitizeTerminalLine(finding.message)}`);
  }

  console.log('');
  if (effectiveFailCount > 0) {
    console.log(chalk.red('Result: FAIL'));
  } else {
    console.log(chalk.yellow('Result: WARN'));
  }
}

export async function auditArtifactsCommand(paths: string[] = [], options: AuditOptions = {}): Promise<void> {
  try {
    const report = await auditArtifacts(process.cwd(), paths, { strict: options.strict });

    if (options.json) {
      console.log(JSON.stringify({
        status: report.status,
        artifacts: report.artifacts.length,
        markdown_without_metadata: report.markdownWithoutMetadata,
        findings: report.findings,
      }, null, 2));
    } else {
      printHumanReport(report.artifacts, report.findings, report.markdownWithoutMetadata, options.strict ?? false);
    }

    if (report.exitCode === 1) {
      process.exitCode = 1;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (options.json) {
      console.error(JSON.stringify({ status: 'error', error: message }, null, 2));
    } else {
      console.error(chalk.red(`Error: ${sanitizeTerminalLine(message)}`));
    }
    process.exitCode = 1;
  }
}
