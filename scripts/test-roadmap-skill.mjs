#!/usr/bin/env node
// Deterministic behavioral tests for skills/aif-roadmap/scripts/roadmap.mjs and its installation.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSkills } from '../dist/core/installer.js';
import { getAgentConfig } from '../dist/core/agents.js';
import {
  routeRoadmap,
  validateCheckpoint,
  nextUnresolved,
  allocateContextFile,
} from '../skills/aif-roadmap/scripts/roadmap.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT_PATH = path.join(ROOT_DIR, 'skills/aif-roadmap/scripts/roadmap.mjs');

function runCli(args, stdinText) {
  return execFileSync(process.execPath, [SCRIPT_PATH, ...args], {
    input: stdinText,
    encoding: 'utf8',
  });
}

function runCliExpectFail(args, stdinText) {
  let failed = false;
  let status = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, [SCRIPT_PATH, ...args], {
      input: stdinText,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    failed = true;
    status = err.status;
    stderr = err.stderr ?? '';
  }
  assert.equal(failed, true, `Expected roadmap.mjs ${args.join(' ')} to fail`);
  return { status, stderr };
}

// 1. Table-driven routeRoadmap tests
const routeCases = [
  {
    name: 'strips --dry-run at start',
    input: { args: '--dry-run ultra init my app', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'ultra', subcommand: 'init', dry_run: true, target: null, notes: 'my app', blockers: 0 },
  },
  {
    name: 'strips --dry-run in middle',
    input: { args: 'ultra --dry-run context billing invoices', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'context', dry_run: true, target: 'billing', notes: 'invoices', blockers: 0 },
  },
  {
    name: 'strips --dry-run at end',
    input: { args: 'ultra roadmap-sync --dry-run', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'roadmap-sync', dry_run: true, target: null, blockers: 0 },
  },
  {
    name: 'leading regular overrides config ultra',
    input: { args: 'regular add auth milestone', roadmap_mode: 'ultra', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'update', dry_run: false, notes: 'add auth milestone', blockers: 0 },
  },
  {
    name: 'leading ultra overrides config regular',
    input: { args: 'ultra init new platform', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'ultra', subcommand: 'init', dry_run: false, notes: 'new platform', blockers: 0 },
  },
  {
    name: 'exact check routes to Regular Mode 3',
    input: { args: 'check', roadmap_mode: 'ultra', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'check', dry_run: false, blockers: 0 },
  },
  {
    name: 'check with missing roadmap blocks',
    input: { args: 'check', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'regular', subcommand: 'check', blockers: 1 },
  },
  {
    name: 'spec subcommand without ultra auto-routes when specs active',
    input: { args: 'status', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'status', dry_run: false, blockers: 0 },
  },
  {
    name: 'spec subcommand without ultra blocks when specs inactive',
    input: { args: 'spec-check', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'ultra', subcommand: 'spec-check', blockers: 1, blockerMatch: /ultra init/ },
  },
  {
    name: 'update without ultra falls back to Regular Mode 1 when roadmap missing',
    input: { args: 'update add search', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'regular', subcommand: 'init', notes: 'add search', blockers: 0 },
  },
  {
    name: 'update without ultra falls back to Regular Mode 2 when roadmap exists',
    input: { args: 'update add search', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'update', notes: 'add search', blockers: 0 },
  },
  {
    name: 'init without ultra is free-text vision in regular mode',
    input: { args: 'init build cli tool', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'regular', subcommand: 'init', notes: 'init build cli tool', blockers: 0 },
  },
  {
    name: 'vision without ultra is free-text vision in regular mode',
    input: { args: 'vision build saas dashboard', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'regular', subcommand: 'init', notes: 'build saas dashboard', blockers: 0 },
  },
  {
    name: 'vision with existing roadmap updates regular roadmap',
    input: { args: 'vision add multi-region', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'update', notes: 'add multi-region', blockers: 0 },
  },
  {
    name: 'promote routes to ultra promote',
    input: { args: 'promote wave 2', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'promote', notes: 'wave 2', blockers: 0 },
  },
  {
    name: 'ultra update without target routes to promote when backlog exists',
    input: { args: 'ultra update', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true, has_backlog: true },
    expect: { mode: 'ultra', subcommand: 'promote', blockers: 0 },
  },
  {
    name: 'ultra update without target asks/blocks when no backlog exists',
    input: { args: 'ultra update', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true, has_backlog: false },
    expect: { mode: 'ultra', subcommand: 'update', blockers: 1, blockerMatch: /backlog|target/i },
  },
  {
    name: 'ultra subcommand without overview blocks',
    input: { args: 'ultra audit', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'ultra', subcommand: 'audit', blockers: 1, blockerMatch: /00-overview\.md/ },
  },
  {
    name: 'HANDOFF_MODE=1 allows ultra read-only status',
    input: { args: 'ultra status', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true, handoff_mode: true },
    expect: { mode: 'ultra', subcommand: 'status', blockers: 0 },
  },
  {
    name: 'HANDOFF_MODE=1 allows ultra spec-check',
    input: { args: 'spec-check', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true, handoff_mode: true },
    expect: { mode: 'ultra', subcommand: 'spec-check', blockers: 0 },
  },
  {
    name: 'HANDOFF_MODE=1 allows roadmap-sync --dry-run',
    input: { args: 'ultra roadmap-sync --dry-run', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true, handoff_mode: true },
    expect: { mode: 'ultra', subcommand: 'roadmap-sync', dry_run: true, blockers: 0 },
  },
  {
    name: 'HANDOFF_MODE=1 blocks writing ultra init',
    input: { args: 'ultra init new app', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false, handoff_mode: true },
    expect: { mode: 'ultra', subcommand: 'init', blockers: 1, blockerMatch: /HANDOFF_MODE/i },
  },
  {
    name: 'HANDOFF_MODE=1 blocks writing roadmap-sync without dry-run',
    input: { args: 'ultra roadmap-sync', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true, handoff_mode: true },
    expect: { mode: 'ultra', subcommand: 'roadmap-sync', blockers: 1, blockerMatch: /HANDOFF_MODE/i },
  },
  {
    name: 'HANDOFF_MODE=1 blocks accept',
    input: { args: 'ultra accept auth', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true, handoff_mode: true },
    expect: { mode: 'ultra', subcommand: 'accept', target: 'auth', blockers: 1, blockerMatch: /HANDOFF_MODE/i },
  },
  {
    name: 'dry-run writing mode declares required outputs',
    input: { args: 'ultra update billing add refund --dry-run', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'update', dry_run: true, target: 'billing', notes: 'add refund', blockers: 0, requiredInclude: 'planned_writes' },
  },
  {
    name: 'regular dry-run declares roadmap_diff output',
    input: { args: 'regular add payments --dry-run', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'update', dry_run: true, notes: 'add payments', blockers: 0, requiredInclude: 'roadmap_diff' },
  },
  // Free-text routing: keyword-led phrases without active specs stay Regular Mode
  // (pre-ultra behavior; only `check` and a lone keyword keep special meaning).
  {
    name: 'audit-led free text without specs stays regular update',
    input: { args: 'audit logging for admin actions', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'update', notes: 'audit logging for admin actions', blockers: 0 },
  },
  {
    name: 'status-led free text without specs and no roadmap inits regular',
    input: { args: 'status page and uptime monitoring', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'regular', subcommand: 'init', notes: 'status page and uptime monitoring', blockers: 0 },
  },
  {
    name: 'accept-led free text without specs stays regular update',
    input: { args: 'accept payments via Stripe', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'update', notes: 'accept payments via Stripe', blockers: 0 },
  },
  {
    name: 'lone spec keyword without specs still offers ultra init',
    input: { args: 'status', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'status', blockers: 1, blockerMatch: /ultra init/ },
  },
  {
    name: 'context-led free text without specs stays regular',
    input: { args: 'context aware help widget', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'update', notes: 'context aware help widget', blockers: 0 },
  },
  // `check` with trailing text must ask, never silently rewrite ROADMAP.md.
  {
    name: 'check with extra tokens blocks for confirmation',
    input: { args: 'check progress', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'regular', subcommand: 'check', blockers: 1, blockerMatch: /does not take arguments/ },
  },
  {
    name: 'check with extra tokens and missing roadmap reports both blockers',
    input: { args: 'check the auth milestone', roadmap_mode: 'regular', is_active_spec: false, has_overview: false, has_roadmap: false },
    expect: { mode: 'regular', subcommand: 'check', blockers: 2 },
  },
  // Active specs: no-argument subcommands must not swallow trailing free text.
  {
    name: 'status with free text and active specs blocks for confirmation',
    input: { args: 'status page and uptime', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'status', blockers: 1, blockerMatch: /does not take arguments/ },
  },
  {
    name: 'spec-check with extra tokens and active specs blocks',
    input: { args: 'spec-check billing now', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'spec-check', blockers: 1, blockerMatch: /does not take arguments/ },
  },
  {
    name: 'roadmap-sync with extra tokens and active specs blocks',
    input: { args: 'roadmap-sync please', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'roadmap-sync', blockers: 1, blockerMatch: /does not take arguments/ },
  },
  {
    name: 'audit with extra tokens and active specs blocks',
    input: { args: 'audit billing drift', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'audit', blockers: 1, blockerMatch: /does not take arguments/ },
  },
  {
    name: 'explicit ultra check with extra tokens blocks',
    input: { args: 'ultra check progress', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'check', blockers: 1, blockerMatch: /does not take arguments/ },
  },
  {
    name: 'argument-taking subcommand keeps trailing notes',
    input: { args: 'update billing add refund flow', roadmap_mode: 'regular', is_active_spec: true, has_overview: true, has_roadmap: true },
    expect: { mode: 'ultra', subcommand: 'update', target: 'billing', notes: 'add refund flow', blockers: 0 },
  },
];

for (const tc of routeCases) {
  const actual = routeRoadmap(tc.input);
  assert.equal(actual.mode, tc.expect.mode, `${tc.name}: mode mismatch`);
  assert.equal(actual.subcommand, tc.expect.subcommand, `${tc.name}: subcommand mismatch`);
  if (tc.expect.dry_run !== undefined) assert.equal(actual.dry_run, tc.expect.dry_run, `${tc.name}: dry_run mismatch`);
  if (tc.expect.target !== undefined) assert.equal(actual.target, tc.expect.target, `${tc.name}: target mismatch`);
  if (tc.expect.notes !== undefined) assert.equal(actual.notes, tc.expect.notes, `${tc.name}: notes mismatch`);
  assert.equal(actual.blockers.length, tc.expect.blockers, `${tc.name}: expected ${tc.expect.blockers} blockers, got ${JSON.stringify(actual.blockers)}`);
  if (tc.expect.blockerMatch) {
    assert.match(actual.blockers.join('\n'), tc.expect.blockerMatch, `${tc.name}: blocker text mismatch`);
  }
  if (tc.expect.requiredInclude) {
    assert.ok(actual.required_outputs.includes(tc.expect.requiredInclude), `${tc.name}: missing required output ${tc.expect.requiredInclude} in ${JSON.stringify(actual.required_outputs)}`);
  }
}

// CLI route smoke + invalid stdin exit 2
const cliRoute = JSON.parse(runCli(['route'], JSON.stringify({
  args: 'ultra status --dry-run',
  roadmap_mode: 'regular',
  is_active_spec: true,
  has_overview: true,
  has_roadmap: true,
})));
assert.equal(cliRoute.mode, 'ultra');
assert.equal(cliRoute.subcommand, 'status');
assert.equal(cliRoute.dry_run, true);
assert.equal(runCliExpectFail(['route'], '{not-json').status, 2);
assert.equal(runCliExpectFail(['unknown-cmd'], '').status, 2);

// 2. Checkpoint validation & resume
const validCp = {
  schema_version: 1,
  mode: 'context',
  slug: 'billing',
  layer: 'layer-2',
  decisions: [{ key: 'preset', value: 'standard' }],
  open_questions: ['Currency rounding policy?'],
  updated: '2026-12-27',
};
assert.equal(validateCheckpoint(validCp).valid, true);
assert.deepEqual(nextUnresolved(validCp), {
  layer: 'layer-2',
  next_layer: 'layer-3',
  open_question: 'Currency rounding policy?',
  research_pending: false,
});

const validOverviewCp = {
  schema_version: 1,
  mode: 'overview',
  slug: 'overview',
  layer: 'research',
  decisions: [],
  open_questions: [],
  updated: '2026-12-27',
  research: { selected_prompts: ['p1'], bundles: [], completed: false },
};
assert.equal(validateCheckpoint(validOverviewCp).valid, true);
assert.equal(nextUnresolved(validOverviewCp).research_pending, true);

const badCp = validateCheckpoint({ schema_version: 2, mode: 'other', decisions: 'nope' });
assert.equal(badCp.valid, false);
assert.ok(badCp.errors.length >= 2);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-roadmap-script-'));
try {
  const cpFile = path.join(tmpDir, 'billing.json');
  fs.writeFileSync(cpFile, JSON.stringify(validCp), 'utf8');
  const validated = JSON.parse(runCli(['checkpoint', 'validate', cpFile], ''));
  assert.equal(validated.valid, true);
  const resumed = JSON.parse(runCli(['checkpoint', 'resume', cpFile], ''));
  assert.equal(resumed.next_layer, 'layer-3');

  const foreignFile = path.join(tmpDir, 'foreign.json');
  fs.writeFileSync(foreignFile, JSON.stringify({ hello: 'world' }), 'utf8');
  const foreignBefore = fs.readFileSync(foreignFile, 'utf8');
  const badRes = runCliExpectFail(['checkpoint', 'validate', foreignFile], '');
  assert.equal(badRes.status, 2);
  assert.ok(badRes.stderr.includes('foreign.json'), `Expected file path in error, got: ${badRes.stderr}`);
  assert.equal(fs.readFileSync(foreignFile, 'utf8'), foreignBefore, 'Invalid checkpoint file must never be mutated');

  // Checkpoint filename must match its identity: refunds.json cannot carry slug "billing".
  const mismatchedCp = path.join(tmpDir, 'refunds.json');
  fs.writeFileSync(mismatchedCp, JSON.stringify(validCp), 'utf8');
  const mismatchedRes = runCliExpectFail(['checkpoint', 'validate', mismatchedCp], '');
  assert.equal(mismatchedRes.status, 2);
  assert.match(mismatchedRes.stderr, /requires the filename "billing\.json"/);
  const mismatchedResume = runCliExpectFail(['checkpoint', 'resume', mismatchedCp], '');
  assert.equal(mismatchedResume.status, 2, 'checkpoint resume must reject the same mismatch');

  const overviewModeCp = path.join(tmpDir, 'billing.json');
  fs.writeFileSync(overviewModeCp, JSON.stringify({ ...validOverviewCp, slug: 'overview' }), 'utf8');
  // billing.json holding mode:"overview" is a mismatch even though slug is "overview".
  const overviewNameRes = runCliExpectFail(['checkpoint', 'validate', overviewModeCp], '');
  assert.equal(overviewNameRes.status, 2);
  assert.match(overviewNameRes.stderr, /requires the filename "overview\.json"/);

  const okOverviewFile = path.join(tmpDir, 'overview.json');
  fs.writeFileSync(okOverviewFile, JSON.stringify(validOverviewCp), 'utf8');
  const okOverviewRes = JSON.parse(runCli(['checkpoint', 'validate', okOverviewFile], ''));
  assert.equal(okOverviewRes.valid, true, 'overview.json with mode:"overview" must pass');

  // checkpoint delete: confined to <paths.specs>/.drafts/*.json inside a project root, validated before removal
  fs.mkdirSync(path.join(tmpDir, '.ai-factory'), { recursive: true });
  const draftsDir = path.join(tmpDir, '.ai-factory', 'specs', '.drafts');
  fs.mkdirSync(draftsDir, { recursive: true });
  const draftCp = path.join(draftsDir, 'billing.json');
  fs.writeFileSync(draftCp, JSON.stringify(validCp), 'utf8');
  const delOutside = runCliExpectFail(['checkpoint', 'delete', cpFile], '');
  assert.equal(delOutside.status, 2, 'checkpoint delete must refuse files outside .drafts');
  assert.equal(fs.existsSync(cpFile), true, 'outside-.drafts file must never be deleted');
  const delRes = JSON.parse(runCli(['checkpoint', 'delete', draftCp], ''));
  assert.equal(delRes.deleted, true);
  assert.equal(fs.existsSync(draftCp), false, 'validated checkpoint must be deleted');
  const delMissing = runCliExpectFail(['checkpoint', 'delete', draftCp], '');
  assert.equal(delMissing.status, 2, 'deleting a missing checkpoint must fail');
  fs.writeFileSync(draftCp, JSON.stringify({ hello: 'world' }), 'utf8');
  const delBad = runCliExpectFail(['checkpoint', 'delete', draftCp], '');
  assert.equal(delBad.status, 2, 'invalid checkpoint must never be deleted');
  assert.equal(fs.existsSync(draftCp), true);

  // checkpoint delete must refuse .drafts directories outside any project root
  const foreignRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-roadmap-noproject-'));
  try {
    const foreignDrafts = path.join(foreignRoot, '.drafts');
    fs.mkdirSync(foreignDrafts, { recursive: true });
    const foreignCp = path.join(foreignDrafts, 'billing.json');
    fs.writeFileSync(foreignCp, JSON.stringify(validCp), 'utf8');
    const delNoProject = runCliExpectFail(['checkpoint', 'delete', foreignCp], '');
    assert.equal(delNoProject.status, 2, 'checkpoint delete must refuse .drafts outside <paths.specs>');
    assert.match(delNoProject.stderr, /Refusing to delete/);
    assert.equal(fs.existsSync(foreignCp), true, 'out-of-project checkpoint must never be deleted');
  } finally {
    fs.rmSync(foreignRoot, { recursive: true, force: true });
  }

  // checkpoint delete must refuse a .drafts symlink/junction escaping <paths.specs>
  const escapeTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-roadmap-escape-'));
  const linkProject = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-roadmap-linkproj-'));
  try {
    const escapeDrafts = path.join(escapeTarget, 'real-drafts');
    fs.mkdirSync(escapeDrafts, { recursive: true });
    const escapeCp = path.join(escapeDrafts, 'billing.json');
    fs.writeFileSync(escapeCp, JSON.stringify(validCp), 'utf8');
    const linkSpecs = path.join(linkProject, '.ai-factory', 'specs');
    fs.mkdirSync(linkSpecs, { recursive: true });
    const linkDrafts = path.join(linkSpecs, '.drafts');
    let linkMade = false;
    try {
      fs.symlinkSync(escapeDrafts, linkDrafts, process.platform === 'win32' ? 'junction' : 'dir');
      linkMade = true;
    } catch {
      // Symlink creation may require privileges; skip this case when unavailable.
    }
    if (linkMade) {
      const delEscape = runCliExpectFail(['checkpoint', 'delete', path.join(linkDrafts, 'billing.json')], '');
      assert.equal(delEscape.status, 2, 'checkpoint delete must refuse a .drafts symlink escaping paths.specs');
      assert.equal(fs.existsSync(escapeCp), true, 'escaped checkpoint target must never be deleted');
    }
  } finally {
    fs.rmSync(escapeTarget, { recursive: true, force: true });
    fs.rmSync(linkProject, { recursive: true, force: true });
  }

  // 3. Context allocation
  const specsDir = path.join(tmpDir, 'specs');
  fs.mkdirSync(specsDir, { recursive: true });
  fs.writeFileSync(path.join(specsDir, '00-overview.md'), '---\nid: spec-overview\nstatus: accepted\n---\n');
  fs.writeFileSync(path.join(specsDir, '01-auth.md'), '---\nid: spec-auth\nstatus: accepted\n---\n');
  fs.writeFileSync(path.join(specsDir, '02-legacy-billing.md'), '---\nid: spec-billing-old\nstatus: superseded\n---\n');

  const allocated = allocateContextFile([
    { file: '00-overview.md', id: 'spec-overview', status: 'accepted' },
    { file: '01-auth.md', id: 'spec-auth', status: 'accepted' },
    { file: '02-legacy-billing.md', id: 'spec-billing-old', status: 'superseded' },
  ], 'notifications');
  assert.equal(allocated.number, '03', 'Must not reuse number 02 of superseded file');
  assert.equal(allocated.filename, '03-notifications.md');
  assert.equal(allocated.context_code, 'NOTIFICATIONS');

  // Reserved APP
  assert.throws(() => allocateContextFile([], 'app'), /reserved/i);
  // Case-insensitive slug collision
  assert.throws(() => allocateContextFile([{ file: '01-Auth.md', id: 'spec-auth', status: 'accepted' }], 'auth'), /collision|exists/i);
  // Case-insensitive id collision
  assert.throws(() => allocateContextFile([{ file: '01-accounts.md', id: 'spec-billing', status: 'accepted' }], 'billing'), /collision|exists/i);
  // Invalid slug characters
  assert.throws(() => allocateContextFile([], 'Bad_Slug!'), /invalid/i);
  // Invalid context code characters
  assert.throws(() => allocateContextFile([], 'billing', { contextCode: 'bad-code' }), /invalid/i);

  // Context code uniqueness: 'user-auth' and 'userauth' both derive USERAUTH.
  const codeEntries = [
    { file: '01-userauth.md', id: 'spec-userauth', status: 'accepted', contextCode: 'USERAUTH' },
  ];
  assert.throws(
    () => allocateContextFile(codeEntries, 'user-auth'),
    /Context code collision: "USERAUTH"/,
    'Derived context code must collide with an existing spec code',
  );
  assert.throws(
    () => allocateContextFile(codeEntries, 'user-auth', { contextCode: 'USERAUTH' }),
    /Context code collision/,
    'An explicit context code must not bypass the uniqueness check',
  );
  const overridden = allocateContextFile(codeEntries, 'user-auth', { contextCode: 'UAUTH' });
  assert.equal(overridden.context_code, 'UAUTH', 'A distinct explicit context code resolves the collision');
  assert.equal(overridden.filename, '02-user-auth.md');

  // Entries without a `file` field must not leak "undefined" into collision messages.
  assert.throws(
    () => allocateContextFile([{ id: 'spec-billing', status: 'accepted' }], 'billing'),
    (err) => /Spec id collision/.test(err.message) && !err.message.includes('undefined'),
  );

  // Symlinked spec files count toward numbering (spec discovery parity); skipped on EPERM.
  try {
    fs.symlinkSync(path.join(specsDir, '01-auth.md'), path.join(specsDir, '07-via-link.md'));
    const withLink = JSON.parse(runCli(['context', 'allocate', specsDir, 'invoices'], ''));
    assert.equal(withLink.filename, '08-invoices.md', 'Symlinked spec file must occupy its <NN> slot');
    fs.rmSync(path.join(specsDir, '07-via-link.md'));
  } catch (err) {
    if (err && err.code === 'EPERM') {
      console.warn('WARN: symlink unavailable (EPERM); skipping allocator symlink numbering test');
    } else {
      throw err;
    }
  }

  // CLI-level context code collision via SPEC-<CTX>-* tokens in file content.
  fs.writeFileSync(path.join(specsDir, '08-userauth.md'), '---\nid: spec-userauth2\nstatus: draft\n---\n\n- `SPEC-USERAUTH-REQ-001` [MVP]: x.\n');
  const codeCollision = runCliExpectFail(['context', 'allocate', specsDir, 'user-auth'], '');
  assert.equal(codeCollision.status, 2);
  assert.match(codeCollision.stderr, /Context code collision: "USERAUTH"/);
  const codeOverride = JSON.parse(runCli(['context', 'allocate', specsDir, 'user-auth', '--context-code', 'UAUTH'], ''));
  assert.equal(codeOverride.context_code, 'UAUTH');

  const cliAlloc = JSON.parse(runCli(['context', 'allocate', specsDir, 'payments'], ''));
  assert.equal(cliAlloc.filename, '09-payments.md');

  // --- Declaration-aware context-code reservation (chatgpt P2 / claude #2 / zai) ---
  const nsDir = path.join(tmpDir, 'specs-namespace');
  fs.mkdirSync(nsDir, { recursive: true });

  // BOM file: frontmatter id/status must still parse, and declaration bullets
  // reserve the context code (BILLING is claimed without any slug collision).
  fs.writeFileSync(path.join(nsDir, '01-billing.md'), '﻿---\nid: spec-billing\nstatus: accepted\n---\n\n## Requirements\n- `SPEC-BILLING-REQ-001` [MVP]: x.\n', 'utf8');
  const bomCodeCollision = runCliExpectFail(['context', 'allocate', nsDir, 'invoices', '--context-code', 'BILLING'], '');
  assert.match(bomCodeCollision.stderr, /Context code collision: "BILLING"/);

  // BOM must not hide frontmatter `id:` either: spec-<slug> id collision still fires.
  fs.writeFileSync(path.join(nsDir, '07-bom-id.md'), '﻿---\nid: spec-bomtarget\nstatus: draft\n---\n\n## Requirements\n- `SPEC-BOMID-REQ-001` [MVP]: x.\n', 'utf8');
  const bomIdCollision = runCliExpectFail(['context', 'allocate', nsDir, 'bomtarget'], '');
  assert.match(bomIdCollision.stderr, /Spec id collision/, 'BOM file must still expose its frontmatter id');

  // Foreign/global references BEFORE own declarations must not steal the
  // namespace: prose mentions of SPEC-APP-*/SPEC-OTHER-* are not declarations.
  fs.writeFileSync(path.join(nsDir, '02-payments.md'), [
    '---', 'id: spec-payments', 'status: draft', '---', '',
    '## Requirements',
    '- References `SPEC-APP-REQ-001` and `SPEC-OTHER-REQ-001` for context.',
    '- `SPEC-PAYMENT-REQ-001` [MVP]: x.',
    '',
  ].join('\n'), 'utf8');
  const paymentCollision = runCliExpectFail(['context', 'allocate', nsDir, 'checkout', '--context-code', 'PAYMENT'], '');
  assert.match(paymentCollision.stderr, /Context code collision: "PAYMENT"/, 'Own declaration must reserve PAYMENT');
  const otherFree = JSON.parse(runCli(['context', 'allocate', nsDir, 'other-thing', '--context-code', 'OTHER'], ''));
  assert.equal(otherFree.context_code, 'OTHER', 'Prose-mentioned SPEC-OTHER-* must not reserve OTHER');

  // A malformed declaration-position token `SPEC-LEGACY-REQ-001x` must NOT
  // reserve LEGACY (right boundary rule, same as extractSpecTokens).
  fs.writeFileSync(path.join(nsDir, '03-legacy.md'), [
    '---', 'id: spec-legacy', 'status: draft', '---', '',
    '## Requirements',
    '- `SPEC-LEGACY-REQ-001x` [MVP]: malformed id with lowercase suffix.',
    '- `SPEC-LEGACY-REQ-002` [MVP]: x.',
    '',
  ].join('\n'), 'utf8');
  const legacyCollision = runCliExpectFail(['context', 'allocate', nsDir, 'old-stuff', '--context-code', 'LEGACY'], '');
  assert.match(legacyCollision.stderr, /Context code collision: "LEGACY"/, 'The valid declaration still reserves LEGACY');

  // A file whose ONLY spec token is malformed reserves nothing.
  fs.writeFileSync(path.join(nsDir, '04-misc.md'), [
    '---', 'id: spec-misc', 'status: draft', '---', '',
    '## Requirements',
    '- `SPEC-MISC-REQ-001x` [MVP]: malformed id with lowercase suffix.',
    '',
  ].join('\n'), 'utf8');
  const miscFree = JSON.parse(runCli(['context', 'allocate', nsDir, 'misc-two', '--context-code', 'MISC'], ''));
  assert.equal(miscFree.context_code, 'MISC', 'Malformed-only file must not reserve MISC');

  // Tokens inside fenced code, HTML comments, and a coverage appendix never declare.
  fs.writeFileSync(path.join(nsDir, '05-shipping.md'), [
    '---', 'id: spec-shipping', 'status: draft', '---', '',
    '## Requirements',
    '- `SPEC-SHIPPING-REQ-001` [MVP]: x.',
    '',
    '```',
    '- `SPEC-HIDDEN-REQ-001` [MVP]: fenced example',
    '```',
    '',
    '<!--',
    '- `SPEC-COMMENTED-REQ-001` [MVP]: commented out',
    '-->',
    '',
    '## Coverage Appendix',
    '| AC ID | Linked Req(s) |',
    '|---|---|',
    '| `SPEC-SHIPPING-AC-001` | `SPEC-APP-REQ-001` |',
    '',
  ].join('\n'), 'utf8');
  const hiddenFree = JSON.parse(runCli(['context', 'allocate', nsDir, 'hidden-ctx', '--context-code', 'HIDDEN'], ''));
  assert.equal(hiddenFree.context_code, 'HIDDEN', 'Fenced example must not reserve HIDDEN');
  const commentedFree = JSON.parse(runCli(['context', 'allocate', nsDir, 'commented-ctx', '--context-code', 'COMMENTED'], ''));
  assert.equal(commentedFree.context_code, 'COMMENTED', 'Commented-out declaration must not reserve COMMENTED');

  // Ambiguous files reserve EVERY distinct code, not just the first match.
  fs.writeFileSync(path.join(nsDir, '06-multi.md'), [
    '---', 'id: spec-multi', 'status: draft', '---', '',
    '## Requirements',
    '- `SPEC-ALPHA-REQ-001` [MVP]: x.',
    '- `SPEC-BETA-REQ-001` [MVP]: y.',
    '',
  ].join('\n'), 'utf8');
  const alphaCollision = runCliExpectFail(['context', 'allocate', nsDir, 'a-ctx', '--context-code', 'ALPHA'], '');
  assert.match(alphaCollision.stderr, /Context code collision: "ALPHA"/);
  const betaCollision = runCliExpectFail(['context', 'allocate', nsDir, 'b-ctx', '--context-code', 'BETA'], '');
  assert.match(betaCollision.stderr, /Context code collision: "BETA"/);

  // 00-overview.md never reserves a namespace, even with CAPs of every context.
  fs.writeFileSync(path.join(nsDir, '00-overview.md'), [
    '---', 'id: spec-overview', 'status: accepted', '---', '',
    '## Master Scope Register',
    '| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |',
    '|---|---|---|---|---|---|---|',
    '| `SPEC-GAMMA-CAP-001` | `GAMMA` | g | `[MVP]` | `SPEC-GAMMA-REQ-001` | — | M1 |',
    '| `SPEC-DELTA-CAP-001` | `DELTA` | d | `[MVP]` | `SPEC-DELTA-REQ-001` | — | M1 |',
    '',
  ].join('\n'), 'utf8');
  const gammaFree = JSON.parse(runCli(['context', 'allocate', nsDir, 'gamma-ctx', '--context-code', 'GAMMA'], ''));
  assert.equal(gammaFree.context_code, 'GAMMA', '00-overview.md must not reserve GAMMA');
  const deltaFree = JSON.parse(runCli(['context', 'allocate', nsDir, 'delta-ctx', '--context-code', 'DELTA'], ''));
  assert.equal(deltaFree.context_code, 'DELTA', '00-overview.md must not reserve DELTA');

  // 4. Installation check across agents (including flat-workflow kilocode behavior)
  const expectedInstalled = [
    { id: 'claude', expectsScript: true, rel: '.claude/skills/aif-roadmap/scripts/roadmap.mjs' },
    { id: 'antigravity', expectsScript: true, rel: '.agents/skills/aif-roadmap/scripts/roadmap.mjs' },
    { id: 'codex', expectsScript: true, rel: '.codex/skills/aif-roadmap/scripts/roadmap.mjs' },
    { id: 'qwen', expectsScript: true, rel: '.qwen/skills/aif-roadmap/scripts/roadmap.mjs' },
    // Flat workflows (kilocode) copy only references/ per src/core/installer.ts:922; SKILL.md provides manual fallback.
    { id: 'kilocode', expectsScript: false, rel: '.kilocode/workflows/scripts/roadmap.mjs' },
  ];
  for (const agent of expectedInstalled) {
    const cfg = getAgentConfig(agent.id);
    const projectDir = path.join(tmpDir, `install-${agent.id}`);
    await installSkills({ projectDir, skillsDir: cfg.skillsDir, skills: ['aif-roadmap'], agentId: agent.id });
    assert.equal(
      fs.existsSync(path.join(projectDir, agent.rel)),
      agent.expectsScript,
      `${agent.id}: unexpected roadmap.mjs install presence at ${agent.rel}`,
    );
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`roadmap helper tests passed (${routeCases.length} route cases + checkpoint + context allocate + 5-agent install).`);

// KiloCode legacy skills/aif-roadmap directory -> flat workflows/aif-roadmap.md migration.
{
  const { updateSkills } = await import('../dist/core/installer.js');
  const { createHash } = await import('node:crypto');
  const INJECTION_BLOCK = /\n?<!-- aif-ext:[^:]+:[^:]+:[^:]+:start -->\n[\s\S]*?\n<!-- aif-ext:[^:]+:[^:]+:[^:]+:end -->\n?/g;
  const hashDir = (files, { raw = false } = {}) => {
    const h = createHash('sha256');
    for (const rel of Object.keys(files).sort()) {
      let bytes = files[rel];
      if (!raw) {
        bytes = Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n').replace(INJECTION_BLOCK, '').trimEnd(), 'utf8');
      }
      h.update(`path:${rel}\n`);
      h.update(bytes);
      h.update('\n');
    }
    return h.digest('hex');
  };
  const migrateAgent = (managedSkills) => ({
    id: 'kilocode',
    skillsDir: '.kilocode/skills',
    installedSkills: ['aif-roadmap'],
    managedSkills,
    mcp: { github: false, filesystem: false, postgres: false, chromeDevtools: false, playwright: false },
  });

  // Unmodified legacy directory with a proven raw receipt is removed.
  {
    const migrateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-kilo-migrate-'));
    try {
      const legacyDir = path.join(migrateDir, '.kilocode', 'skills', 'aif-roadmap');
      fs.mkdirSync(legacyDir, { recursive: true });
      fs.writeFileSync(path.join(legacyDir, 'SKILL.md'), '# legacy 2.x roadmap dir');
      const files = { 'SKILL.md': '# legacy 2.x roadmap dir' };
      const installedHash = hashDir(files);
      const rawInstalledHash = hashDir(files, { raw: true });

      await updateSkills(migrateAgent({
        'aif-roadmap': { sourceHash: installedHash, installedHash, rawInstalledHash },
      }), migrateDir);

      const flatExists = fs.existsSync(path.join(migrateDir, '.kilocode', 'workflows', 'aif-roadmap.md'));
      const oldDirExists = fs.existsSync(legacyDir);
      assert.equal(flatExists, true, 'KiloCode update must install flat workflows/aif-roadmap.md');
      assert.equal(oldDirExists, false, 'KiloCode update must remove unmodified legacy skills/aif-roadmap directory');
    } finally {
      fs.rmSync(migrateDir, { recursive: true, force: true });
    }
  }

  // A local edit inside an injection block leaves the normalized hash
  // unchanged; the raw receipt mismatch must preserve the legacy directory.
  {
    const migrateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-kilo-migrate-'));
    try {
      const legacyDir = path.join(migrateDir, '.kilocode', 'skills', 'aif-roadmap');
      fs.mkdirSync(legacyDir, { recursive: true });
      const original = '# roadmap\n\n<!-- aif-ext:demo:aif-roadmap:append:start -->\ninjected line\n<!-- aif-ext:demo:aif-roadmap:append:end -->\n';
      const installedHash = hashDir({ 'SKILL.md': original });
      const rawInstalledHash = hashDir({ 'SKILL.md': original }, { raw: true });
      const edited = original.replace('injected line', 'user edit inside injection block');
      fs.writeFileSync(path.join(legacyDir, 'SKILL.md'), edited);

      await updateSkills(migrateAgent({
        'aif-roadmap': { sourceHash: installedHash, installedHash, rawInstalledHash },
      }), migrateDir);

      const flatExists = fs.existsSync(path.join(migrateDir, '.kilocode', 'workflows', 'aif-roadmap.md'));
      const oldDirExists = fs.existsSync(legacyDir);
      assert.equal(flatExists, true, 'KiloCode update must install flat workflows/aif-roadmap.md');
      assert.equal(oldDirExists, true, 'KiloCode update must preserve legacy directory with in-block local edits');
      assert.equal(fs.readFileSync(path.join(legacyDir, 'SKILL.md'), 'utf8'), edited);
    } finally {
      fs.rmSync(migrateDir, { recursive: true, force: true });
    }
  }

  // Without a raw receipt the legacy directory is preserved even when the
  // normalized hash still matches.
  {
    const migrateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-kilo-migrate-'));
    try {
      const legacyDir = path.join(migrateDir, '.kilocode', 'skills', 'aif-roadmap');
      fs.mkdirSync(legacyDir, { recursive: true });
      fs.writeFileSync(path.join(legacyDir, 'SKILL.md'), '# legacy 2.x roadmap dir');
      const installedHash = hashDir({ 'SKILL.md': '# legacy 2.x roadmap dir' });

      await updateSkills(migrateAgent({
        'aif-roadmap': { sourceHash: installedHash, installedHash },
      }), migrateDir);

      assert.equal(fs.existsSync(legacyDir), true, 'KiloCode update must preserve legacy directory without a raw receipt');
    } finally {
      fs.rmSync(migrateDir, { recursive: true, force: true });
    }
  }

  // Hashes ignore symlinks: an added link must preserve the legacy directory.
  {
    const migrateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-kilo-migrate-'));
    try {
      const legacyDir = path.join(migrateDir, '.kilocode', 'skills', 'aif-roadmap');
      fs.mkdirSync(legacyDir, { recursive: true });
      fs.writeFileSync(path.join(legacyDir, 'SKILL.md'), '# legacy 2.x roadmap dir');
      const linkTarget = path.join(migrateDir, 'link-target');
      fs.mkdirSync(linkTarget);
      fs.symlinkSync(linkTarget, path.join(legacyDir, 'extra-link'), 'junction');
      const files = { 'SKILL.md': '# legacy 2.x roadmap dir' };
      const installedHash = hashDir(files);
      const rawInstalledHash = hashDir(files, { raw: true });

      await updateSkills(migrateAgent({
        'aif-roadmap': { sourceHash: installedHash, installedHash, rawInstalledHash },
      }), migrateDir);

      assert.equal(fs.existsSync(legacyDir), true, 'KiloCode update must preserve legacy directory containing a symlink');
      assert.equal(fs.existsSync(path.join(legacyDir, 'extra-link')), true, 'KiloCode update must not delete the user symlink');
    } finally {
      fs.rmSync(migrateDir, { recursive: true, force: true });
    }
  }

  // Hashes ignore empty directories: an added empty dir must preserve the legacy directory.
  {
    const migrateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-kilo-migrate-'));
    try {
      const legacyDir = path.join(migrateDir, '.kilocode', 'skills', 'aif-roadmap');
      fs.mkdirSync(legacyDir, { recursive: true });
      fs.writeFileSync(path.join(legacyDir, 'SKILL.md'), '# legacy 2.x roadmap dir');
      fs.mkdirSync(path.join(legacyDir, 'empty-dir'));
      const files = { 'SKILL.md': '# legacy 2.x roadmap dir' };
      const installedHash = hashDir(files);
      const rawInstalledHash = hashDir(files, { raw: true });

      await updateSkills(migrateAgent({
        'aif-roadmap': { sourceHash: installedHash, installedHash, rawInstalledHash },
      }), migrateDir);

      assert.equal(fs.existsSync(legacyDir), true, 'KiloCode update must preserve legacy directory containing an empty directory');
      assert.equal(fs.existsSync(path.join(legacyDir, 'empty-dir')), true, 'KiloCode update must not delete the user empty directory');
    } finally {
      fs.rmSync(migrateDir, { recursive: true, force: true });
    }
  }
}

console.log('KiloCode flat-workflow migration check passed.');
