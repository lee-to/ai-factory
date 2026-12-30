import { Command } from 'commander';
import chalk from 'chalk';
import {
  analyzeSpecImpact,
  checkPlanSpecPins,
  checkSpecs,
  getSpecStatus,
  hashSpecFiles,
  pinPlanSpecContext,
  resolveSpecInputPath,
  resolveSpecProjectRoot,
  traceSpecs,
} from '../../core/spec.js';
import { evaluateSpecCheckGate } from '../../core/spec/check.js';
import { expandCommaSeparatedSpecPaths } from '../../core/spec/discovery.js';
import { sanitizeTerminalLine as safeText, stripControlChars } from '../../utils/text.js';

interface SpecCommandOptions {
  json?: boolean;
  strict?: boolean;
  dir?: string;
  format?: string;
  specs?: string[];
  context?: string[];
  dryRun?: boolean;
  failOn?: string[];
  check?: boolean;
  allPlans?: boolean;
  prune?: boolean;
  milestone?: string[];
  plannedOnly?: boolean;
}

type SpecOutputFormat = 'text' | 'json' | 'github';

// Findings echo spec/plan-controlled paths and IDs: terminal escape sanitization lives in
// utils/text.ts while chalk styling added here stays intact.
function formatFileLocation(file?: string, line?: number): string | undefined {
  const clean = file ? safeText(file) : undefined;
  return clean && line !== undefined ? `${clean}:${line}` : clean;
}

function escapeGithubAnnotation(text: string, isProperty = false): string {
  const escaped = stripControlChars(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  return isProperty ? escaped.replace(/:/g, '%3A').replace(/,/g, '%2C') : escaped;
}

function handleSpecCommandError(
  commandLabel: string,
  format: SpecOutputFormat,
  err: unknown,
  githubTitle?: string,
): void {
  const message = err instanceof Error ? err.message : String(err);
  if (format === 'json') {
    // Keep stdout reserved for machine-readable reports: the error envelope goes to stderr.
    console.error(JSON.stringify({ status: 'error', error: message }, null, 2));
  } else if (format === 'github') {
    console.log(`::error title=${escapeGithubAnnotation(githubTitle ?? `${commandLabel.replace(/\s+/g, '-')}-error`, true)}::${escapeGithubAnnotation(message)}`);
  } else {
    // Raw errors can carry terminal escapes or CR from spec/plan-controlled text.
    console.error(chalk.red(`[${commandLabel}] ERROR: ${stripControlChars(message).replace(/\r/g, '')}`));
  }
  process.exitCode = 1;
}

function collectMultiOption(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function normalizeMultiOption(
  values: string[] | undefined,
  optionName: string,
  options: { splitCommas?: boolean } = {},
): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const splitCommas = options.splitCommas ?? true;
  const items = values
    // A value carrying a path separator is one path, not a comma list: `dir/a,b.md` is a
    // legal file name and splitting it silently turned it into two nonexistent paths.
    .flatMap(value => (splitCommas && !/[\\/]/.test(value) ? value.split(',') : [value]))
    .map(item => item.trim())
    .filter(Boolean);
  if (items.length === 0) {
    throw new Error(`Option ${optionName} requires at least one non-empty value.`);
  }
  return [...new Set(items)];
}

async function resolveSpecsDirInput(
  cwd: string,
  projectRoot: string,
  dirOption?: string,
  positionalDir?: string,
): Promise<string | undefined> {
  if (dirOption !== undefined && positionalDir !== undefined) {
    throw new Error('Cannot combine positional specsDir argument with --dir; specify one.');
  }
  if (dirOption !== undefined) {
    if (dirOption.trim() === '') {
      throw new Error('Option --dir requires a non-empty specification directory path.');
    }
    return resolveSpecInputPath(cwd, projectRoot, dirOption.trim());
  }
  if (positionalDir !== undefined) {
    if (positionalDir.trim() === '') {
      throw new Error('Specification directory argument must be non-empty.');
    }
    return resolveSpecInputPath(cwd, projectRoot, positionalDir.trim());
  }
  return undefined;
}

async function resolveSpecCliContext(
  options: SpecCommandOptions,
  positionalDir?: string,
): Promise<{ cwd: string; projectRoot: string; specsDirOverride?: string }> {
  const cwd = process.cwd();
  const projectRoot = await resolveSpecProjectRoot(cwd);
  const specsDirOverride = await resolveSpecsDirInput(cwd, projectRoot, options.dir, positionalDir);
  return { cwd, projectRoot, specsDirOverride };
}

function formatTraceMarkdown(report: Awaited<ReturnType<typeof traceSpecs>>): string {
  const escapeMdCell = (value: string): string =>
    stripControlChars(value)
      .replace(/[\r\n]+/g, ' ')
      .replace(/\|/g, '\\|')
      .replace(/`/g, '\\`');
  const lines: string[] = [
    `| Cap ID | Context | Status | Milestone | Coverage | Impl | Reqs | ACs | Plans | Missing |`,
    `|---|---|---|---|---|---|---|---|---|---|`,
  ];
  for (const cap of report.capabilities) {
    const plans = cap.leakedInPlans.length > 0
      ? `LEAKED: ${cap.leakedInPlans.map(safeText).join(', ')}`
      : cap.plans.length > 0
        ? cap.plans.map(safeText).join(', ')
        : '—';
    const missing = [...cap.missingReqs, ...cap.missingAcs];
    lines.push(
      `| \`${escapeMdCell(cap.capId)}\` | \`${escapeMdCell(cap.context || '—')}\` | \`${cap.statusTag ?? 'unknown'}\` | ${escapeMdCell(cap.targetMilestone || '—')} | ${cap.coverage} | ${cap.implementationState ?? 'unplanned'} | ${cap.linkedReqs.length} | ${cap.linkedAcs.length} | ${escapeMdCell(plans)} | ${missing.length > 0 ? escapeMdCell(missing.join(', ')) : '—'} |`,
    );
  }
  lines.push('');
  lines.push(
    `**Status:** ${report.status} | **Summary:** total=${report.summary.total}, mvpCovered=${report.summary.mvpCovered}, mvpPartial=${report.summary.mvpPartial}, mvpUnplanned=${report.summary.mvpUnplanned ?? 0}, mvpUnlinked=${report.summary.mvpUnlinked}, extCovered=${report.summary.extCovered}, extReserved=${report.summary.extReserved}, extUnlinked=${report.summary.extUnlinked}, leaked=${report.summary.leaked}`,
  );
  if (report.orphanAcs.length > 0) {
    lines.push(`**Orphan ACs (global):** ${report.orphanAcs.join(', ')}`);
  }
  if ((report.warnings?.length ?? 0) > 0) {
    lines.push('');
    lines.push('**Warnings:**');
    for (const warning of report.warnings ?? []) {
      lines.push(`- \`${warning.code}\`: ${stripControlChars(warning.message)}`);
    }
  }
  return lines.join('\n');
}

function formatTraceMermaid(report: Awaited<ReturnType<typeof traceSpecs>>): string {
  const usedIds = new Map<string, string>();
  const safeId = (prefix: string, raw: string): string => {
    const base = `${prefix}_${raw.replace(/[^A-Za-z0-9_]/g, '_')}`;
    const existing = usedIds.get(base);
    if (existing === undefined || existing === raw) {
      usedIds.set(base, raw);
      return base;
    }
    let suffix = 2;
    while (usedIds.has(`${base}_${suffix}`) && usedIds.get(`${base}_${suffix}`) !== raw) {
      suffix += 1;
    }
    const candidate = `${base}_${suffix}`;
    usedIds.set(candidate, raw);
    return candidate;
  };
  // Labels are rendered as HTML inside `["..."]`: escape entities so a crafted ID or plan path
  // cannot inject markup or a mermaid entity code, and collapse line breaks.
  const safeLabel = (raw: string): string =>
    safeText(raw)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const lines: string[] = ['flowchart LR'];
  for (let idx = 0; idx < report.capabilities.length; idx += 1) {
    const cap = report.capabilities[idx];
    const capNode = cap.capId === '(missing)'
      ? `CAP__missing_${idx + 1}`
      : safeId('CAP', cap.capId);
    lines.push(`  ${capNode}["${safeLabel(cap.capId)} (${safeLabel(cap.coverage)})"]`);
    for (const req of cap.linkedReqs) {
      const reqNode = safeId('REQ', req);
      lines.push(`  ${capNode} --> ${reqNode}["${safeLabel(req)}"]`);
    }
    for (const ac of cap.linkedAcs) {
      const acNode = safeId('AC', ac);
      lines.push(`  ${capNode} --> ${acNode}["${safeLabel(ac)}"]`);
    }
    for (const plan of cap.plans) {
      const planNode = safeId('PLAN', plan);
      lines.push(`  ${capNode} -.-> ${planNode}["${safeLabel(plan)}"]`);
    }
    for (const leakedPlan of cap.leakedInPlans) {
      const planNode = safeId('PLAN', leakedPlan);
      lines.push(`  ${capNode} -.->|LEAKED| ${planNode}["${safeLabel(leakedPlan)}"]`);
    }
  }
  for (const warning of report.warnings ?? []) {
    lines.push(`  %% WARN [${warning.code}] ${safeText(warning.message)}`);
  }
  return lines.join('\n');
}

/**
 * Register deterministic specification utilities (`ai-factory spec hash|check|status|trace|pin`).
 */
export function registerSpecCommands(program: Command): void {
  const spec = program
    .command('spec')
    .description('Deterministic helpers for modular Domain-Driven Specifications (paths.specs)');

  spec
    .command('hash [files...]')
    .description('Compute normalized LF SHA-256 digests for spec files (excluding Spec Changelog and volatile metadata)')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .action(async (files: string[], options: SpecCommandOptions) => {
      try {
        const { cwd, projectRoot, specsDirOverride } = await resolveSpecCliContext(options);
        const resolvedFiles = await Promise.all(files.map(f => resolveSpecInputPath(cwd, projectRoot, f)));
        const result = await hashSpecFiles(projectRoot, resolvedFiles, specsDirOverride);
        if (options.json) {
          console.log(JSON.stringify({ status: 'ok', ...result }, null, 2));
          return;
        }
        if (result.files.length === 0) {
          console.log(chalk.yellow('No active specification files found.'));
          return;
        }
        for (const entry of result.files) {
          console.log(`${entry.sha256}  ${safeText(entry.file)}`);
        }
      } catch (err) {
        handleSpecCommandError('spec hash', options.json ? 'json' : 'text', err);
      }
    });

  spec
    .command('check [specsDir]')
    .description('Run deterministic read-only integrity, coverage, and plan-drift checks on paths.specs')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .option('--format <format>', 'Output format: text, json, or github')
    .option('--strict', 'Treat warnings as failures')
    .option('--fail-on <codes>', 'Comma-separated or repeatable finding codes that force exit code 1', collectMultiOption, [])
    .action(async (specsDir: string | undefined, options: SpecCommandOptions) => {
      const rawFormat = options.format?.toLowerCase();
      const format: SpecOutputFormat = options.json
        ? 'json'
        : rawFormat === 'github' || rawFormat === 'json'
          ? rawFormat
          : 'text';
      try {
        if (rawFormat !== undefined && rawFormat !== 'text' && rawFormat !== 'json' && rawFormat !== 'github') {
          throw new Error(`Unsupported --format "${options.format}" (expected text, json, or github).`);
        }
        if (options.json && rawFormat !== undefined && rawFormat !== 'json') {
          throw new Error(`Cannot combine --json with --format "${options.format}".`);
        }

        const { projectRoot, specsDirOverride } = await resolveSpecCliContext(options, specsDir);
        const failOnList = normalizeMultiOption(options.failOn, '--fail-on') ?? [];
        // Validate --fail-on codes upfront so a typo fails fast before scanning.
        evaluateSpecCheckGate({ findings: [] }, { strict: options.strict, failOn: failOnList });
        const report = await checkSpecs(projectRoot, specsDirOverride);
        const gate = evaluateSpecCheckGate(report, {
          strict: options.strict,
          failOn: failOnList,
        });
        const { failCount, warnCount, failOnCodes, exitCode } = gate;
        const shouldFail = exitCode === 1;

        if (format === 'json') {
          // `status` stays the core audit verdict; strict/--fail-on promotion is exposed separately
          // so a consumer can tell an actual finding from a gate override.
          console.log(JSON.stringify({
            ...report,
            gate: {
              strict: gate.strict,
              failOn: gate.failOn,
              exitCode: gate.exitCode,
            },
          }, null, 2));
        } else if (format === 'github') {
          for (const f of report.findings) {
            const promoted = options.strict || failOnCodes.has(f.code.toLowerCase());
            const level = f.level === 'fail' || promoted ? 'error' : 'warning';
            const props: string[] = [];
            if (f.file) props.push(`file=${escapeGithubAnnotation(f.file, true)}`);
            if (f.line !== undefined) props.push(`line=${f.line}`);
            props.push(`title=${escapeGithubAnnotation(f.code, true)}`);
            const meta = props.length > 0 ? ` ${props.join(',')}` : '';
            const prefix = f.id ? `[${f.id}] ` : '';
            console.log(`::${level}${meta}::${escapeGithubAnnotation(`${prefix}${f.message}`)}`);
          }
          if (report.findings.length === 0) {
            console.log(
              `::notice title=spec-check::PASS (${escapeGithubAnnotation(report.specsDir)}): ${report.contexts.length} context(s) verified.`,
            );
          }
        } else {
          console.log(chalk.bold(`Spec Audit (${safeText(report.specsDir)})`));
          console.log(`Overview: status=${safeText(report.overviewStatus) || 'missing'} version=${safeText(report.overviewVersion) || 'n/a'}`);
          console.log(`Contexts: ${report.contexts.length} | Findings: ${failCount} fail, ${warnCount} warn`);
          for (const f of report.findings) {
            const promoted = options.strict || failOnCodes.has(f.code.toLowerCase());
            const label = f.level === 'fail' || promoted ? chalk.red('FAIL') : chalk.yellow('WARN');
            const fileLoc = formatFileLocation(f.file, f.line);
            const loc = [fileLoc, safeText(f.id)].filter(Boolean).join(' ');
            console.log(`${label} [${f.code}] ${loc ? `${loc}: ` : ''}${stripControlChars(f.message)}`);
          }
          if (report.findings.length === 0) {
            console.log(chalk.green('PASS No deterministic spec issues found.'));
          }
        }

        if (shouldFail) {
          process.exitCode = 1;
        }
      } catch (err) {
        handleSpecCommandError('spec check', format, err, 'spec-check-error');
      }
    });

  spec
    .command('status [specsDir]')
    .description('Show read-only spec coverage counts and plan SHA-256 drift status')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .action(async (specsDir: string | undefined, options: SpecCommandOptions) => {
      try {
        const { projectRoot, specsDirOverride } = await resolveSpecCliContext(options, specsDir);
        const report = await getSpecStatus(projectRoot, specsDirOverride);
        if (options.json) {
          console.log(JSON.stringify(report, null, 2));
          return;
        }
        console.log(chalk.bold(`Spec Status (${safeText(report.specsDir)})`));
        console.log(`Active: ${report.active ? 'yes' : 'no'} | Overview: ${safeText(report.overviewStatus) || 'n/a'}${report.overviewVersion ? ` v${safeText(report.overviewVersion)}` : ''}`);
        for (const ctx of report.contexts) {
          console.log(
            `- ${safeText(ctx.slug)} (${safeText(ctx.status)}): MVP=${ctx.mvpCount}, EXT=${ctx.extensionPointCount}, Backlog=${ctx.backlogCount}, OutOfScope=${ctx.outOfScopeCount}, OpenQ=${ctx.openQuestionsCount}`,
          );
        }
        if (report.plans.length > 0) {
          console.log('Linked Plans:');
          for (const plan of report.plans) {
            const verNote = plan.versionStale
              ? ` (version stale: ${safeText(plan.pinnedVersion)} -> ${safeText(plan.currentVersion)})`
              : '';
            console.log(`- ${safeText(plan.planFile)} -> ${safeText(plan.specFile)}: ${plan.state}${verNote}`);
          }
        }
      } catch (err) {
        handleSpecCommandError('spec status', options.json ? 'json' : 'text', err);
      }
    });

  spec
    .command('trace [specsDir]')
    .description('Build CAP -> REQ/INV/NFR/EXT -> AC -> Plan Tasks coverage matrix')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .option('--format <format>', 'Output format: text, json, markdown, or mermaid')
    .option('--milestone <milestones>', 'Filter traceability matrix to target milestone(s) (repeatable; a milestone name may contain commas)', collectMultiOption, [])
    .option('--planned-only', 'Ignore MVP capabilities not yet referenced by a plan when computing partial-coverage gaps (unlinked capabilities still count)')
    .option('--strict', 'Exit non-zero when MVP/EXT coverage is incomplete, scope leaks into plans, or trace warnings are present')
    .action(async (specsDir: string | undefined, options: SpecCommandOptions) => {
      const rawFormat = options.format?.toLowerCase();
      try {
        if (rawFormat !== undefined && rawFormat !== 'text' && rawFormat !== 'json' && rawFormat !== 'markdown' && rawFormat !== 'mermaid') {
          throw new Error(`Unsupported --format "${options.format}" (expected text, json, markdown, or mermaid).`);
        }
        if (options.json && rawFormat !== undefined && rawFormat !== 'json') {
          throw new Error(`Cannot combine --json with --format "${options.format}".`);
        }
        const traceFormat = options.json ? 'json' : (rawFormat ?? 'text');
        const { projectRoot, specsDirOverride } = await resolveSpecCliContext(options, specsDir);
        const milestones = normalizeMultiOption(options.milestone, '--milestone', { splitCommas: false });
        const report = await traceSpecs(projectRoot, specsDirOverride, {
          strict: options.strict,
          milestones,
          plannedOnly: Boolean(options.plannedOnly),
        });
        const missingRequiredSpecs = !report.active && report.specPolicy === 'required';

        if (traceFormat === 'json') {
          console.log(JSON.stringify(report, null, 2));
        } else if (traceFormat === 'markdown' || traceFormat === 'mermaid') {
          console.log(traceFormat === 'markdown' ? formatTraceMarkdown(report) : formatTraceMermaid(report));
          for (const warning of report.warnings ?? []) {
            console.error(chalk.yellow(`WARN [${warning.code}] ${stripControlChars(warning.message)}`));
          }
        } else {
          console.log(chalk.bold(`Spec Traceability Matrix (${safeText(report.specsDir)})`));
          if (!report.active) {
            if (missingRequiredSpecs) {
              const label = report.status === 'fail' ? chalk.red('FAIL') : chalk.yellow('WARN');
              console.log(
                `${label} [spec-missing] Active modular specifications are required by workflow.spec_policy: required.`,
              );
            } else {
              console.log(chalk.yellow('No active modular specifications found.'));
            }
          } else {
            for (const cap of report.capabilities) {
              const planInfo = cap.leakedInPlans.length > 0
                ? `LEAKED(${cap.leakedInPlans.map(safeText).join(', ')})`
                : cap.plans.length > 0
                  ? cap.plans.map(safeText).join(', ')
                  : '—';
              const missing = [...cap.missingReqs, ...cap.missingAcs];
              const missingSuffix = cap.coverage === 'partial' && missing.length > 0
                ? ` | Missing=${missing.join(', ')}`
                : '';
              const overriddenSuffix = cap.overriddenReqs.length > 0
                ? ` | Overridden=${cap.overriddenReqs.map(safeText).join(', ')}`
                : '';
              const implSuffix = cap.implementationState && cap.implementationState !== 'unplanned'
                ? ` [${cap.implementationState}]`
                : '';
              console.log(
                `- ${safeText(cap.capId)} [${cap.statusTag ?? 'unknown'}] (${cap.coverage}${implSuffix}): Reqs=${cap.linkedReqs.length}, ACs=${cap.linkedAcs.length}, Plans=${planInfo}${missingSuffix}${overriddenSuffix}`,
              );
            }
            console.log(
              `Summary: total=${report.summary.total}, mvpCovered=${report.summary.mvpCovered}, mvpPartial=${report.summary.mvpPartial}, mvpUnplanned=${report.summary.mvpUnplanned ?? 0}, mvpUnlinked=${report.summary.mvpUnlinked}, extCovered=${report.summary.extCovered}, extReserved=${report.summary.extReserved}, extUnlinked=${report.summary.extUnlinked}, leaked=${report.summary.leaked}`,
            );
            if (report.summary.byMilestone && report.summary.byMilestone.length > 0) {
              console.log('By milestone:');
              for (const m of report.summary.byMilestone) {
                console.log(
                  `- ${safeText(m.milestone)}: total=${m.total}, covered=${m.covered}, partial=${m.partial}, unlinked=${m.unlinked}, reserved=${m.reserved}, deferred=${m.deferred}, excluded=${m.excluded}, leaked=${m.leaked}, unknown=${m.unknown}`,
                );
              }
            }
            if (report.orphanAcs.length > 0) {
              // Orphan ACs are a global integrity signal and intentionally ignore --milestone.
              console.log(chalk.yellow(`Orphan ACs (global): ${report.orphanAcs.join(', ')}`));
            }
            for (const warning of report.warnings ?? []) {
              console.log(chalk.yellow(`WARN [${warning.code}] ${stripControlChars(warning.message)}`));
            }
          }
          console.log(`Status: ${report.status}`);
        }

        // report.status already applies strict semantics in traceSpecs: keep one source of truth.
        if (report.status === 'fail') {
          process.exitCode = 1;
        }
      } catch (err) {
        handleSpecCommandError('spec trace', options.json || rawFormat === 'json' ? 'json' : 'text', err);
      }
    });

  spec
    .command('pin [planPath]')
    .description('Deterministically generate, refresh, or verify ## Spec Context (versions, statuses, normalized SHA-256) in a plan')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--specs <files>', 'Explicit spec file paths to pin (comma-separated or repeatable; an existing path containing a comma stays whole)', collectMultiOption, [])
    .option('--context <contexts>', 'Context slugs or IDs to pin alongside 00-overview.md (comma-separated or repeatable)', collectMultiOption, [])
    .option('--dry-run', 'Preview generated ## Spec Context without modifying the plan file')
    .option('--prune', 'Allow dropping missing, inactive, superseded, or explicitly unselected spec references from ## Spec Context')
    .option('--check', 'Verify existing ## Spec Context pins without writing (exits non-zero if stale or missing)')
    .option('--all-plans', 'Check all active plans (used with --check)')
    .option('--strict', 'With --check, also fail on version-stale pins and plans missing ## Spec Context (standalone fast/fix plans are exempt from the missing-context check)')
    .option('--json', 'Print machine-readable JSON')
    .action(async (planPath: string | undefined, options: SpecCommandOptions) => {
      try {
        if (options.strict && !options.check) {
          throw new Error('--strict is supported only with --check.');
        }
        const { cwd, projectRoot, specsDirOverride } = await resolveSpecCliContext(options);
        const resolvedPlanPath = planPath ? await resolveSpecInputPath(cwd, projectRoot, planPath) : undefined;
        if (options.check) {
          if (
            options.dryRun ||
            options.prune ||
            (options.specs && options.specs.length > 0) ||
            (options.context && options.context.length > 0)
          ) {
            throw new Error('Options --specs, --context, --dry-run, and --prune cannot be combined with --check.');
          }
          if (options.allPlans && planPath) {
            throw new Error('Cannot combine --all-plans with <planPath>; specify one.');
          }
          const checkReport = await checkPlanSpecPins(projectRoot, resolvedPlanPath, {
            allPlans: Boolean(options.allPlans),
            strict: Boolean(options.strict),
            specsDirOverride,
          });
          if (options.json) {
            console.log(JSON.stringify(checkReport, null, 2));
          } else if (checkReport.issues.length === 0) {
            console.log(chalk.green(`PASS ${checkReport.checkedPlans.length} plan(s) have up-to-date ## Spec Context pins.`));
          } else {
            for (const issue of checkReport.issues) {
              const planLoc = formatFileLocation(issue.planFile, issue.line) ?? safeText(issue.planFile);
              const text = `[${issue.state}] ${planLoc}${issue.specFile ? ` (${stripControlChars(issue.specFile)})` : ''}: ${stripControlChars(issue.message)}`;
              if (issue.state === 'unverified-pin' || (issue.state === 'version-stale' && !options.strict)) {
                console.log(chalk.yellow(`WARN ${text}`));
              } else {
                console.log(chalk.red(`FAIL ${text}`));
              }
            }
          }
          if (checkReport.status === 'fail') {
            process.exitCode = 1;
          }
          return;
        }
        if (options.allPlans) {
          throw new Error('--all-plans is supported only with --check.');
        }
        if (!resolvedPlanPath) {
          throw new Error('Missing required argument <planPath> (or pass --check --all-plans).');
        }
        const rawSpecs = normalizeMultiOption(options.specs, '--specs', { splitCommas: false });
        const expandedSpecs = rawSpecs ? await expandCommaSeparatedSpecPaths(cwd, rawSpecs) : undefined;
        if (expandedSpecs !== undefined && expandedSpecs.length === 0) {
          // `--specs ,` would otherwise degrade to "no selector" and pin the default set.
          throw new Error('--specs resolved to an empty list; pass at least one spec path.');
        }
        const normalizedSpecs = expandedSpecs
          ? await Promise.all(expandedSpecs.map(s => resolveSpecInputPath(cwd, projectRoot, s)))
          : undefined;
        const report = await pinPlanSpecContext(projectRoot, resolvedPlanPath, {
          specs: normalizedSpecs,
          contexts: normalizeMultiOption(options.context, '--context'),
          specsDirOverride,
          dryRun: options.dryRun,
          prune: options.prune,
        });
        if (options.json) {
          console.log(JSON.stringify({ status: 'ok', ...report }, null, 2));
          return;
        }
        const actionLabel = report.dryRun
          ? 'Dry-run: would pin'
          : report.updated
            ? 'Pinned'
            : 'Already up to date:';
        console.log(
          chalk.green(`${actionLabel} ${report.pinned.length} spec(s) in ${safeText(report.planFile)}:`),
        );
        for (const p of report.pinned) {
          console.log(`- ${safeText(p.file)} (${safeText(p.version)}, ${safeText(p.status)}, ${p.sha256.slice(0, 12)}...)`);
        }
        for (const item of report.skipped) {
          console.log(chalk.yellow(`WARN [spec-pin-skipped] Skipped "${safeText(item.file)}" (${safeText(item.reason)}).`));
        }
        for (const warning of report.warnings ?? []) {
          const fileLoc = formatFileLocation(warning.file, warning.line);
          console.log(chalk.yellow(`WARN [${warning.code}] ${fileLoc ? `${fileLoc}: ` : ''}${stripControlChars(warning.message)}`));
        }
      } catch (err) {
        handleSpecCommandError('spec pin', options.json ? 'json' : 'text', err);
      }
    });

  spec
    .command('impact <target>')
    .description('Analyze downstream capabilities, ACs, contexts, and plans affected by a SPEC ID or context')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .action(async (target: string, options: SpecCommandOptions) => {
      try {
        const trimmedTarget = target.trim();
        if (trimmedTarget === '') {
          throw new Error('Target must be a non-empty SPEC ID, artifact ID, context slug, or file path.');
        }
        const { cwd, projectRoot, specsDirOverride } = await resolveSpecCliContext(options);
        const normalizedTarget =
          trimmedTarget.includes('/') || trimmedTarget.includes('\\')
            ? await resolveSpecInputPath(cwd, projectRoot, trimmedTarget)
            : trimmedTarget;
        const report = await analyzeSpecImpact(projectRoot, normalizedTarget, specsDirOverride);
        if (options.json) {
          console.log(JSON.stringify(report, null, 2));
          return;
        }
        if (!report.found) {
          console.log(chalk.yellow(`No matching specification artifact or SPEC ID found for "${safeText(report.target)}".`));
          return;
        }
        const formatImpactArtifact = (artifact: { file: string; status?: string }): string => {
          const file = stripControlChars(artifact.file);
          return artifact.status?.toLowerCase() === 'superseded' ? `${file} (superseded)` : file;
        };
        console.log(chalk.bold(`Impact Analysis for ${safeText(report.target)} (${safeText(report.specsDir)})`));
        console.log(`Matched specs: ${report.matchedArtifacts.map(formatImpactArtifact).join(', ') || '—'}`);
        console.log(`Dependent specs: ${report.dependentArtifacts.map(formatImpactArtifact).join(', ') || '—'}`);
        console.log(`Affected CAPs: ${report.affectedCapabilities.map(safeText).join(', ') || '—'}`);
        console.log(`Affected Reqs: ${report.affectedRequirements.map(safeText).join(', ') || '—'}`);
        console.log(`Affected ACs: ${report.affectedAcs.map(safeText).join(', ') || '—'}`);
        console.log(`Affected Plans: ${report.affectedPlans.map(safeText).join(', ') || '—'}`);
      } catch (err) {
        handleSpecCommandError('spec impact', options.json ? 'json' : 'text', err);
      }
    });
}
