// Shared harness helpers for the AI Factory spec regression suites.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

const validatorCache = new WeakMap();

function getValidator(schemaNode, defs) {
  let byDefs = validatorCache.get(defs);
  if (!byDefs) {
    byDefs = new Map();
    validatorCache.set(defs, byDefs);
  }
  const key = JSON.stringify(schemaNode);
  let validate = byDefs.get(key);
  if (!validate) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
    validate = ajv.compile({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $defs: defs,
      ...schemaNode,
    });
    byDefs.set(key, validate);
  }
  return validate;
}

/**
 * Validate a value against a schema node (usually a `$defs/<Name>` entry) with Ajv
 * (JSON Schema draft 2020-12), resolving `$ref` against the provided `$defs`.
 */
export function assertMatchesSchema(value, schemaNode, defs, label) {
  const validate = getValidator(schemaNode, defs);
  if (!validate(value)) {
    assert.fail(`${label}: ${JSON.stringify(validate.errors)}`);
  }
}

/**
 * Build an in-process spec CLI runner that captures stdout/stderr and the exit code
 * without spawning a child process (so tests run fast and keep cwd isolation).
 */
export function createSpecCliRunner({ Command, registerSpecCommands }) {
  return async (cwd, args) => {
    const prevCwd = process.cwd();
    const prevLog = console.log;
    const prevError = console.error;
    const prevExitCode = process.exitCode;
    const stdoutLines = [];
    const stderrLines = [];
    process.exitCode = undefined;
    console.log = (...parts) => stdoutLines.push(parts.map(String).join(' '));
    console.error = (...parts) => stderrLines.push(parts.map(String).join(' '));
    try {
      process.chdir(cwd);
      const program = new Command();
      program.exitOverride();
      registerSpecCommands(program);
      await program.parseAsync(['node', 'ai-factory', 'spec', ...args]);
      return {
        status: process.exitCode ?? 0,
        stdout: `${stdoutLines.join('\n')}${stdoutLines.length ? '\n' : ''}`,
        stderr: `${stderrLines.join('\n')}${stderrLines.length ? '\n' : ''}`,
      };
    } finally {
      process.chdir(prevCwd);
      console.log = prevLog;
      console.error = prevError;
      process.exitCode = prevExitCode;
    }
  };
}

/**
 * Create the standard `.ai-factory/specs` + `.ai-factory/plans` fixture layout.
 */
export function ensureSpecProject(projectDir) {
  ensureSpecsDir(projectDir);
  ensurePlansDir(projectDir);
  return projectDir;
}

export function ensureSpecsDir(projectDir) {
  fs.mkdirSync(path.join(projectDir, '.ai-factory/specs'), { recursive: true });
  return projectDir;
}

export function ensurePlansDir(projectDir) {
  fs.mkdirSync(path.join(projectDir, '.ai-factory/plans'), { recursive: true });
  return projectDir;
}

function writeUnder(projectDir, relPath, content) {
  const target = path.join(projectDir, relPath);
  fs.writeFileSync(target, content);
  return target;
}

export function writeSpecFile(projectDir, fileName, content) {
  return writeUnder(projectDir, path.join('.ai-factory/specs', fileName), content);
}

export function writePlanFile(projectDir, fileName, content) {
  return writeUnder(projectDir, path.join('.ai-factory/plans', fileName), content);
}

export function writeRoadmap(projectDir, content) {
  return writeUnder(projectDir, '.ai-factory/ROADMAP.md', content);
}

export function writeConfig(projectDir, content) {
  return writeUnder(projectDir, '.ai-factory/config.yaml', content);
}

/**
 * Wrap the shared test context so a missing value fails on access with the same message the
 * per-part guard lines used to produce. Parts can then destructure from `ctx` without repeating
 * one `if (ctx.X === undefined) throw ...` line per imported helper.
 */
export function withContextGuards(context) {
  return new Proxy(context, {
    get(target, property) {
      if (!(property in target)) {
        throw new Error(`spec split: missing context value ${String(property)}`);
      }
      return target[property];
    },
  });
}

/**
 * Shared assertions for the spec test parts.
 * `reportOrFindings` accepts a CLI/core report (anything with `findings`) or a findings array.
 */
export function findingsOf(reportOrFindings) {
  return Array.isArray(reportOrFindings) ? reportOrFindings : (reportOrFindings?.findings ?? []);
}

export function findFinding(reportOrFindings, code, predicate = () => true) {
  return findingsOf(reportOrFindings).find(finding => finding.code === code && predicate(finding));
}

/** Assert that a finding with `code` (and an optional predicate) exists; returns it. */
export function expectFinding(reportOrFindings, code, predicate = () => true, label = '') {
  const hit = findFinding(reportOrFindings, code, predicate);
  assert.ok(
    hit,
    `${label ? `${label}: ` : ''}expected finding ${code}, got ${JSON.stringify(findingsOf(reportOrFindings).map(finding => finding.code))}`,
  );
  return hit;
}

/** Assert that no finding with `code` (and an optional predicate) exists. */
export function expectNoFinding(reportOrFindings, code, predicate = () => true, label = '') {
  const hit = findFinding(reportOrFindings, code, predicate);
  assert.equal(hit, undefined, `${label ? `${label}: ` : ''}unexpected finding ${code}: ${JSON.stringify(hit)}`);
}

/** Parse captured CLI stdout as JSON, failing with the captured streams instead of a bare SyntaxError. */
export function parseCliJson(result, label = '') {
  try {
    return JSON.parse(result.stdout);
  } catch {
    assert.fail(`${label ? `${label}: ` : ''}CLI stdout is not JSON.\nstdout: ${result.stdout}\nstderr: ${result.stderr}`);
  }
}

/**
 * Every spec-aware skill must authorize the `ai-factory spec` CLI (and not the removed `spec-hash.mjs` helper).
 * Only the frontmatter `allowed-tools` line grants permissions - a prose mention must not pass.
 * With `{ readOnly: true }`, every `ai-factory spec` allowance must be a read-only subcommand, unless
 * `readOnlyCommands` is given: then only the single blanket `*` grant is accepted, and the skill text must
 * restrict it to exactly those read-only subcommands and forbid `spec pin` without `--check`.
 */
export function assertSkillAuthorizesSpecTooling(skillName, source, options = {}) {
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(frontmatter, `${skillName} must have YAML frontmatter`);
  const fmLines = frontmatter[1].split(/\r?\n/);
  const start = fmLines.findIndex(line => /^allowed-tools:/.test(line));
  assert.ok(start >= 0, `${skillName} must declare allowed-tools`);
  const allowedToolLines = [fmLines[start]];
  for (let i = start + 1; i < fmLines.length && /^\s+\S/.test(fmLines[i]); i += 1) {
    allowedToolLines.push(fmLines[i]);
  }
  const allowedTools = allowedToolLines.join(' ');

  assert.ok(
    /Bash\(ai-factory spec [^)]*\)/.test(allowedTools) && !allowedTools.includes('spec-hash.mjs'),
    `${skillName} must authorize ai-factory spec tooling (and no removed spec-hash.mjs helper)`,
  );

  if (options.readOnly) {
    const readOnlyPrefixes = ['hash', 'check', 'status', 'trace', 'impact', 'pin --check'];
    const specAllowances = [...allowedTools.matchAll(/Bash\(ai-factory spec ([^)]*)\)/g)].map(m => m[1].trim());
    assert.ok(specAllowances.length > 0, `${skillName} must authorize at least one ai-factory spec command`);
    if (Array.isArray(options.readOnlyCommands)) {
      assert.deepEqual(specAllowances, ['*'], `${skillName} must authorize a single ai-factory spec * grant`);
      assertSkillRestrictsSpecGrant(skillName, source, options.readOnlyCommands);
      return;
    }
    for (const allowance of specAllowances) {
      assert.ok(
        readOnlyPrefixes.some(prefix => allowance === prefix || allowance.startsWith(`${prefix} `)),
        `${skillName} must not authorize write-capable spec command "ai-factory spec ${allowance}"`,
      );
    }
  }
}

/**
 * A blanket `Bash(ai-factory spec *)` grant moves the read-only boundary into the skill text: the body must
 * name exactly `expectedCommands` after "grant is read-only: run only" and forbid `spec pin` without `--check`.
 */
export function assertSkillRestrictsSpecGrant(skillName, source, expectedCommands) {
  const body = source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const match = body.match(
    /`Bash\(ai-factory spec \*\)` grant is read-only: run only ([^.]+)\. Never run `ai-factory spec pin` without `--check`/,
  );
  assert.ok(
    match,
    `${skillName} must restrict its ai-factory spec * grant to named read-only commands and forbid spec pin without --check`,
  );
  const listed = [...match[1].matchAll(/`ai-factory spec ([^`]+)`/g)].map(m => m[1]);
  assert.deepEqual(
    [...listed].sort(),
    [...expectedCommands].sort(),
    `${skillName} must list exactly the read-only spec commands: ${expectedCommands.join(', ')}`,
  );
}
