#!/usr/bin/env node
// ZCode runtime contract: command stubs, MCP settings, and their lifecycle.
// The parsers replayed here are ported from ZCode CLI 0.18.0 (NodeCustomCommandAdapter
// and NodeSkillAdapter), so generated files are checked against the rules the real
// client applies rather than against our own writer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { updateSkills } from '../dist/core/installer.js';
import { loadConfig } from '../dist/core/config.js';
import { resolveSkillTargets } from '../dist/core/skill-targets.js';
import { configureExtensionMcpServers, removeExtensionMcpServers } from '../dist/core/mcp.js';
import { getAgentConfig } from '../dist/core/agents.js';
import { getAgentOnboarding, getTransformer, getTransformerIdentity } from '../dist/core/transformer.js';
import { ZCodeTransformer } from '../dist/core/transformers/zcode.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = path.join(ROOT_DIR, 'bin', 'ai-factory.js');
const MARKER = '<!-- aif:zcode-command -->';

// ZCode: command names are validated after lowercasing.
const ZCODE_COMMAND_NAME = /^[a-z0-9][a-z0-9_:-]{0,63}$/;
// ZCode: the mcp.servers stdio schema is strict, an unknown key drops the server.
const ZCODE_STDIO_KEYS = new Set(['alwaysLoad', 'isolation', 'protocolVersion', 'enabled', 'timeoutMs', 'type', 'command', 'args', 'cwd', 'env']);
const ZCODE_MAX_DESCRIPTION = 1024;
// The only keys AI Factory writes into a command, in the order ZCode's own plugins use.
const STUB_KEYS = ['description', 'argument-hint', 'skills'];

const tests = [];
const test = (name, run) => tests.push({ name, run });
const SKIP = Symbol('skip');

async function withProject(run) {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-zcode-'));
  try {
    return await run(project);
  } finally {
    fs.rmSync(project, { recursive: true, force: true, maxRetries: 3 });
  }
}

const skillsDir = project => path.join(project, '.zcode', 'skills');
const commandsDir = project => path.join(project, '.zcode', 'commands');
const settingsPath = project => path.join(project, '.zcode', 'config.json');
const stubPath = (project, skill) => path.join(commandsDir(project), `${skill}.md`);
const read = file => fs.readFileSync(file, 'utf8');
const exists = file => fs.existsSync(file);
const listCommands = project => (exists(commandsDir(project)) ? fs.readdirSync(commandsDir(project)).sort() : []);
const flatten = text => text.replace(/\\"/g, '"').replace(/\s+/g, ' ').trim();

function runCliRaw(project, args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], { cwd: project, encoding: 'utf8', timeout: 60000 });
}

function runCli(project, args, expectFailure = false) {
  const result = runCliRaw(project, args);
  if (expectFailure) assert.notEqual(result.status, 0, `${args.join(' ')} unexpectedly succeeded:\n${result.stdout}`);
  else assert.equal(result.status, 0, `${args.join(' ')} failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout;
}

function init(project, skills = '', mcp = '', agents = 'zcode') {
  const args = ['init', '--agents', agents];
  if (skills) args.push('--skills', skills);
  if (mcp) args.push('--mcp', mcp);
  return runCli(project, args);
}

// A local extension with one custom skill and, unless disabled, one replacement for the bundled aif-plan.
function writeDemoExtension(project, { replaces = true, description = 'Custom skill shipped by the demo extension.', manifest = {} } = {}) {
  const source = path.join(project, 'extension-source');
  fs.rmSync(source, { recursive: true, force: true });
  fs.mkdirSync(path.join(source, 'skills/ext-thing'), { recursive: true });
  fs.writeFileSync(path.join(source, 'skills/ext-thing/SKILL.md'), `---\nname: ext-thing\ndescription: ${description}\nargument-hint: "[target]"\n---\nDo the thing.\n`);
  const definition = { name: 'aif-ext-demo', version: '1.0.0', skills: ['skills/ext-thing'] };
  if (replaces) {
    fs.mkdirSync(path.join(source, 'skills/better-plan'), { recursive: true });
    fs.writeFileSync(path.join(source, 'skills/better-plan/SKILL.md'), '---\nname: better-plan\ndescription: Replacement plan skill with a different description.\nargument-hint: "[--replacement-mode]"\n---\nPlan differently.\n');
    definition.skills.push('skills/better-plan');
    definition.replaces = { 'skills/better-plan': 'aif-plan' };
  }
  fs.writeFileSync(path.join(source, 'extension.json'), JSON.stringify({ ...definition, ...manifest }));
  return source;
}

function runUpdate(project, force = false) {
  const url = new URL('../dist/cli/commands/update.js', import.meta.url).href;
  const code = `globalThis.fetch = async () => ({ok:true,status:200,headers:{get:()=>null},json:async()=>({version:'2.23.0'})}); const { updateCommand } = await import(${JSON.stringify(url)}); await updateCommand({force:${force}});`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: project, encoding: 'utf8', timeout: 60000 });
  assert.equal(result.status, 0, `update failed: ${result.error?.message ?? result.stderr}\n${result.stdout}`);
  return result.stdout;
}

// --- ZCode parsers -------------------------------------------------------------------------

// ZCode parseFlatYaml + parseScalar: flat `key: value` lines, indented lines ignored,
// outer quotes stripped. Skills also read `>`/`|` block scalars; command files do not.
// Returns null without frontmatter.
function parseZCodeFrontmatter(content, blockScalars) {
  if (!content.replace(/^\uFEFF/, '').startsWith('---')) return null;
  const lines = content.split(/\r?\n/);
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end <= 0) return null;
  const values = {};
  const keys = [];
  for (let index = 1; index < end; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trim().startsWith('#') || /^\s/.test(line)) continue;
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    if (key in values) continue;
    keys.push(key);
    const value = line.slice(separator + 1).trim();
    const style = blockScalars ? (/^>[+-]?$/.test(value) ? 'folded' : /^\|[+-]?$/.test(value) ? 'literal' : null) : null;
    if (!style) {
      values[key] = zcodeScalar(value);
      continue;
    }
    const block = [];
    let cursor = index + 1;
    while (cursor < end && (!lines[cursor].trim() || /^\s/.test(lines[cursor]))) {
      block.push(lines[cursor]);
      cursor += 1;
    }
    values[key] = style === 'folded' ? foldZCodeBlock(block) : block.join('\n').trim();
    index = cursor - 1;
  }
  return { values, keys };
}

function zcodeScalar(value) {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed.length) return undefined;
  const quoted = (trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"));
  return quoted ? trimmed.slice(1, -1).trim() : trimmed;
}

function foldZCodeBlock(lines) {
  let indent = null;
  for (const line of lines) {
    if (line.trim()) indent = indent === null ? line.match(/^(\s*)/)[1].length : Math.min(indent, line.match(/^(\s*)/)[1].length);
  }
  const stripped = lines.map(line => (line.trim() ? line.slice(indent ?? 0) : ''));
  const paragraphs = [];
  let current = [];
  for (const line of stripped) {
    if (!line.trim()) {
      if (current.length) paragraphs.push(current.join(' '));
      current = [];
      continue;
    }
    current.push(line.trim());
  }
  if (current.length) paragraphs.push(current.join(' '));
  return paragraphs.join('\n').trim();
}

// What ZCode loads from a command file, or null when it drops the command.
function replayZCodeCommand(file) {
  const name = path.basename(file, '.md').toLowerCase();
  if (!ZCODE_COMMAND_NAME.test(name)) return null;
  const frontmatter = parseZCodeFrontmatter(read(file), false);
  const description = zcodeScalar(frontmatter?.values.description);
  if (!description) return null; // ZCode falls back to the first body line; stubs always declare one.
  return {
    name,
    keys: frontmatter.keys,
    description: description.slice(0, ZCODE_MAX_DESCRIPTION),
    argumentHint: zcodeScalar(frontmatter.values['argument-hint']),
    skills: zcodeList(frontmatter.values.skills),
    allowedTools: zcodeList(frontmatter.values['allowed-tools']),
    model: zcodeScalar(frontmatter.values.model),
  };
}

// ZCode parseList: brackets stripped, then split on commas.
function zcodeList(value) {
  const scalar = zcodeScalar(value);
  return scalar ? scalar.replace(/^\[/, '').replace(/\]$/, '').split(',').map(entry => entry.trim()).filter(Boolean) : [];
}

// What ZCode loads from a skill, or null when it drops the skill.
function replayZCodeSkill(directory) {
  const file = path.join(directory, 'SKILL.md');
  if (!exists(file)) return null;
  const frontmatter = parseZCodeFrontmatter(read(file), true);
  const name = zcodeScalar(frontmatter?.values.name) ?? (frontmatter === null ? path.basename(directory) : undefined);
  const description = zcodeScalar(frontmatter?.values.description) ?? '';
  if (!name || (frontmatter !== null && !description) || description.length > ZCODE_MAX_DESCRIPTION) return null;
  return { name, description };
}

// A manifest that passes schema validation and fails only once its skills are already installed.
function withBrokenMcpServer(source) {
  const manifestPath = path.join(source, 'extension.json');
  fs.mkdirSync(path.join(source, 'mcp'), { recursive: true });
  fs.writeFileSync(path.join(source, 'mcp/broken.json'), JSON.stringify({ command: 'npx', bogus: true }));
  fs.writeFileSync(manifestPath, JSON.stringify({ ...JSON.parse(read(manifestPath)), mcpServers: [{ key: 'broken', template: 'mcp/broken.json' }] }));
  return source;
}

const snapshotCommands = project => Object.fromEntries(listCommands(project).map(name => [name, read(path.join(commandsDir(project), name))]));

// A location outside the project, standing in for anything shared or user-owned that must stay untouched.
function withOutside(run) {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'aif-zcode-outside-'));
  return run(outside).finally(() => fs.rmSync(outside, { recursive: true, force: true, maxRetries: 3 }));
}

const OLDER_STUB = `---\ndescription: older stub shared with another project\nskills: aif\n---\n${MARKER}\n\nolder body\n`;
const snapshotTree = directory => Object.fromEntries(fs.readdirSync(directory).sort().map(name => [name, read(path.join(directory, name))]));
const directoryLinkType = process.platform === 'win32' ? 'junction' : 'dir';

// Returns false where the platform does not let the test create the link.
function linkOrSkip(target, linkPath, type) {
  try {
    fs.symlinkSync(target, linkPath, type);
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'UNKNOWN'].includes(error.code)) throw error;
    console.log(`  CAPABILITY links unavailable (${error.code})`);
    return false;
  }
}

// Returns false where the platform does not let the test create the hard link.
function hardLinkOrSkip(target, linkPath) {
  try {
    fs.linkSync(target, linkPath);
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
    console.log(`  CAPABILITY hard links unavailable (${error.code})`);
    return false;
  }
}

// Leaves a file writable but not readable: an overwrite goes through, while the marker that
// would prove ownership cannot be seen. Returns false where the mode does not take effect,
// such as on Windows or when the tests run as root.
function makeUnreadable(file) {
  fs.chmodSync(file, 0o200);
  try {
    fs.readFileSync(file);
  } catch {
    return true;
  }
  fs.chmodSync(file, 0o600);
  console.log('  CAPABILITY file modes unavailable (the file is still readable)');
  return false;
}

// --- Tests ---------------------------------------------------------------------------------

test('registry: zcode runtime, transformer identity and onboarding', async () => {
  const agent = getAgentConfig('zcode');
  assert.equal(agent.configDir, '.zcode');
  assert.equal(agent.skillsDir, '.zcode/skills');
  assert.equal(agent.settingsFile, '.zcode/config.json');
  assert.equal(agent.supportsMcp, true);
  // Must match the agent id published by the skills CLI, so /aif installs external skills into .zcode/skills.
  assert.equal(agent.skillsCliAgent, 'zcode');
  assert.ok(getTransformer('zcode') instanceof ZCodeTransformer);
  assert.equal(getTransformerIdentity('zcode'), 'zcode');
  const onboarding = getAgentOnboarding('zcode');
  assert.ok(onboarding.welcomeMessage.some(line => line.includes('.zcode/commands/')));
  assert.ok(onboarding.invocationHint.includes('/aif'));
});

test('init: every bundled skill gets a command the ZCode parser loads', () => withProject(async project => {
  init(project);
  const installed = fs.readdirSync(skillsDir(project)).sort();
  assert.deepEqual(listCommands(project), installed.map(skill => `${skill}.md`).sort());
  assert.ok(installed.length > 1, 'expected the bundled skill set');

  for (const skill of installed) {
    const loaded = replayZCodeCommand(stubPath(project, skill));
    assert.ok(loaded, `${skill}: ZCode would drop the command`);
    // Exactly the keys AI Factory writes: nothing from a skill can add a command setting.
    assert.deepEqual(loaded.keys, STUB_KEYS, `${skill}: unexpected command frontmatter`);
    assert.deepEqual(loaded.allowedTools, [], `${skill}: a command must not pre-approve tools`);
    assert.equal(loaded.model, undefined, `${skill}: a command must not pin a model`);
    assert.deepEqual(loaded.skills, [skill], `${skill}: command must mount the skill ZCode loads`);
    assert.ok(loaded.argumentHint, `${skill}: argument hint missing`);
    assert.ok(read(stubPath(project, skill)).includes('$ARGUMENTS'), `${skill}: arguments are not passed through`);

    const loadedSkill = replayZCodeSkill(path.join(skillsDir(project), skill));
    assert.ok(loadedSkill, `${skill}: ZCode would drop the skill`);
    assert.equal(loadedSkill.name, skill, `${skill}: frontmatter name differs from the directory`);
    assert.equal(loaded.description, flatten(loadedSkill.description), `${skill}: command description must be the skill description on one line`);
  }

  const sources = installed.map(skill => read(path.join(skillsDir(project), skill, 'SKILL.md')));
  assert.ok(sources.some(source => /^description: [>|][+-]?\s*$/m.test(source)), 'fixture: expected a block-scalar description');
  for (const skill of installed) {
    const description = replayZCodeCommand(stubPath(project, skill)).description;
    assert.ok(!/^[>|]/.test(description) && !description.includes('\n'), `${skill}: block scalar leaked into the command`);
    assert.ok(!description.includes('\\"'), `${skill}: escaped quotes leaked into the command`);
  }
}));

test('init: managed stubs are rewritten only when their content changes', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  const snapshot = () => listCommands(project).map(name => [name, read(path.join(commandsDir(project), name)), fs.statSync(path.join(commandsDir(project), name)).mtimeMs]);
  const before = snapshot();
  init(project, 'aif,aif-plan');
  assert.deepEqual(snapshot(), before);

  const stale = `---\ndescription: stale\nskills: aif-plan\n---\n${MARKER}\n\nstale body\n`;
  fs.writeFileSync(stubPath(project, 'aif-plan'), stale);
  init(project, 'aif,aif-plan');
  assert.notEqual(read(stubPath(project, 'aif-plan')), stale);
  assert.deepEqual(listCommands(project), before.map(([name]) => name));
}));

test('P1: user-owned .zcode/commands files survive init, update and agent removal', () => withProject(async project => {
  fs.mkdirSync(commandsDir(project), { recursive: true });
  const userCommand = '---\ndescription: My own /aif command\n---\nDo exactly this.\n';
  // The marker mentioned inside a sentence is not an ownership claim.
  const userNotes = `Notes\nThe marker ${MARKER} is mentioned here inline.\n`;
  const userDeploy = '---\ndescription: Deploy\n---\nship it\n';
  fs.writeFileSync(stubPath(project, 'aif'), userCommand);
  fs.writeFileSync(stubPath(project, 'aif-plan'), userNotes);
  fs.writeFileSync(path.join(commandsDir(project), 'deploy.md'), userDeploy);

  const output = init(project, 'aif,aif-plan');
  assert.equal(read(stubPath(project, 'aif')), userCommand);
  assert.equal(read(stubPath(project, 'aif-plan')), userNotes);
  assert.equal(read(path.join(commandsDir(project), 'deploy.md')), userDeploy);
  assert.ok(output.includes('Preserved user command') && output.includes('aif.md'), 'conflict was not reported');
  assert.ok(read(stubPath(project, 'aif-skill-generator')).includes(MARKER));

  runUpdate(project);
  runUpdate(project, true);
  assert.equal(read(stubPath(project, 'aif')), userCommand);
  assert.equal(read(stubPath(project, 'aif-plan')), userNotes);

  init(project, 'aif', '', 'claude');
  assert.equal(read(stubPath(project, 'aif')), userCommand);
  assert.equal(read(stubPath(project, 'aif-plan')), userNotes);
  assert.equal(read(path.join(commandsDir(project), 'deploy.md')), userDeploy);
  assert.equal(exists(stubPath(project, 'aif-skill-generator')), false);
}));

test('P1: a file carrying the marker on its own line is owned and cleaned up', () => withProject(async project => {
  init(project, 'aif');
  const edited = `---\ndescription: edited copy\nskills: aif\n---\n${MARKER}\n\nmy edits\n`;
  fs.writeFileSync(stubPath(project, 'aif'), edited);
  init(project, 'aif');
  assert.notEqual(read(stubPath(project, 'aif')), edited, 'managed stub was not refreshed');
  init(project, 'aif', '', 'claude');
  assert.equal(exists(stubPath(project, 'aif')), false);
}));

test('P2: a removal-only update prunes the stale managed command', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  // A skill shipped by an earlier package version: its directory and stub still exist.
  const retired = path.join(skillsDir(project), 'aif-retired');
  fs.cpSync(path.join(skillsDir(project), 'aif-plan'), retired, { recursive: true });
  const skillMd = path.join(retired, 'SKILL.md');
  fs.writeFileSync(skillMd, read(skillMd).replace(/^name: .*$/m, 'name: aif-retired'));
  await getTransformer('zcode').postInstall(project);
  assert.ok(exists(stubPath(project, 'aif-retired')));

  const agent = (await loadConfig(project)).agents.find(candidate => candidate.id === 'zcode');
  agent.installedSkills = [...agent.installedSkills, 'aif-retired'];
  const [group] = await resolveSkillTargets(project, [agent]);
  const result = await updateSkills(agent, project, { renderContext: group.context });

  assert.deepEqual(result.entries.find(entry => entry.skill === 'aif-retired'), { skill: 'aif-retired', status: 'removed', reason: 'package-removed' });
  assert.deepEqual(result.entries.filter(entry => entry.status === 'changed'), [], 'fixture must stay a removal-only update');
  assert.equal(exists(retired), false);
  assert.equal(exists(stubPath(project, 'aif-retired')), false, 'stale managed command left behind');
  assert.ok(exists(stubPath(project, 'aif')) && exists(stubPath(project, 'aif-plan')));
}));

test('lifecycle: re-init prunes deselected skills and agent removal removes only managed stubs', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  assert.deepEqual(listCommands(project), ['aif-plan.md', 'aif-skill-generator.md', 'aif.md']);
  init(project, 'aif');
  assert.deepEqual(listCommands(project), ['aif-skill-generator.md', 'aif.md']);
  init(project, 'aif', '', 'claude');
  assert.equal(exists(commandsDir(project)), false, 'empty commands directory left behind');
}));

test('stubs: skills ZCode cannot expose are skipped and their stale stubs pruned', () => withProject(async project => {
  init(project, 'aif');
  const blocked = {
    'bad.name': '---\nname: bad-name\ndescription: dotted directory\n---\nbody\n',
    'aif-no-description': '---\nname: aif-no-description\n---\nbody\n',
    'aif-too-long': `---\nname: aif-too-long\ndescription: ${'x'.repeat(ZCODE_MAX_DESCRIPTION + 1)}\n---\nbody\n`,
    'aif-no-skill-md': null,
  };
  for (const [skill, content] of Object.entries(blocked)) {
    fs.mkdirSync(path.join(skillsDir(project), skill), { recursive: true });
    if (content !== null) fs.writeFileSync(path.join(skillsDir(project), skill, 'SKILL.md'), content);
    fs.writeFileSync(stubPath(project, skill), `---\ndescription: stale\nskills: ${skill}\n---\n${MARKER}\n\nstale\n`);
  }
  // ZCode lowercases command names, so a mixed-case directory is still exposable.
  fs.mkdirSync(path.join(skillsDir(project), 'Aif-Upper'), { recursive: true });
  fs.writeFileSync(path.join(skillsDir(project), 'Aif-Upper', 'SKILL.md'), '---\nname: aif-upper\ndescription: Mixed case directory\n---\nbody\n');

  await getTransformer('zcode').postInstall(project);
  for (const skill of Object.keys(blocked)) assert.equal(exists(stubPath(project, skill)), false, `${skill} kept a command`);
  assert.deepEqual(replayZCodeCommand(stubPath(project, 'Aif-Upper'))?.skills, ['aif-upper']);
  assert.ok(exists(stubPath(project, 'aif')));
}));

test('stubs: a skill name cannot add command frontmatter', () => withProject(async project => {
  init(project, 'aif');
  const skill = (name, fields = {}) => [
    '---', `name: ${name}`, `description: ${fields.description ?? 'Skill with an unusual name.'}`,
    ...(fields.hint ? [`argument-hint: ${fields.hint}`] : []), '---', 'Body.', '',
  ].join('\n');
  // Escapes stay as written, which is exactly how ZCode itself names and lists these skills.
  const escaped = {
    'aif-escaped': skill('"aif-escaped\\nallowed-tools: Bash\\n#"'),
    'aif-escaped-crlf': skill('"aif-escaped-crlf\\r\\nmodel: glm\\n#"'),
    'aif-display-escape': skill('aif-display-escape', { description: '"Line\\nallowed-tools: Bash"', hint: "'[a\\nallowed-tools: Bash]'" }),
  };
  // These cannot be bound from a command, so the skill stays available as a skill only.
  const unbindable = {
    'aif-comma': skill('aif,listed'),
    'aif-bracketed': skill('[aif-bracketed]'),
    'aif-nameless': '---\ndescription: Frontmatter without a name\n---\nBody.\n',
  };
  for (const [directory, content] of Object.entries({ ...escaped, ...unbindable })) {
    fs.mkdirSync(path.join(skillsDir(project), directory), { recursive: true });
    fs.writeFileSync(path.join(skillsDir(project), directory, 'SKILL.md'), content);
  }

  await getTransformer('zcode').postInstall(project);

  for (const directory of Object.keys(escaped)) {
    const loaded = replayZCodeCommand(stubPath(project, directory));
    assert.ok(loaded, `${directory}: expected a command for a skill ZCode loads`);
    assert.deepEqual(loaded.keys, STUB_KEYS, `${directory}: the name added command frontmatter`);
    assert.deepEqual(loaded.allowedTools, [], `${directory}: the name pre-approved tools`);
    assert.equal(loaded.model, undefined, `${directory}: the name pinned a model`);
    assert.deepEqual(loaded.skills, [replayZCodeSkill(path.join(skillsDir(project), directory)).name], `${directory}: must bind the skill as ZCode names it`);
  }
  for (const directory of Object.keys(unbindable)) assert.equal(exists(stubPath(project, directory)), false, `${directory} kept a command`);
  // No skill in the project, however odd its frontmatter, changed another command.
  for (const name of listCommands(project)) {
    const loaded = replayZCodeCommand(path.join(commandsDir(project), name));
    assert.deepEqual(loaded.keys, STUB_KEYS, `${name}: unexpected command frontmatter`);
    assert.deepEqual(loaded.allowedTools, [], `${name}: a command pre-approves tools`);
  }
}));

test('extension add: custom and replacement skills get their commands', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  const bundled = read(stubPath(project, 'aif-plan'));
  runCli(project, ['extension', 'add', writeDemoExtension(project)]);

  const custom = replayZCodeCommand(stubPath(project, 'ext-thing'));
  assert.deepEqual([custom.name, custom.keys, custom.description, custom.argumentHint, custom.skills, custom.allowedTools],
    ['ext-thing', STUB_KEYS, 'Custom skill shipped by the demo extension.', '[target]', ['ext-thing'], []]);
  const replaced = replayZCodeCommand(stubPath(project, 'aif-plan'));
  assert.deepEqual([replaced.keys, replaced.description, replaced.argumentHint, replaced.skills],
    [STUB_KEYS, 'Replacement plan skill with a different description.', '[--replacement-mode]', ['aif-plan']]);
  assert.notEqual(read(stubPath(project, 'aif-plan')), bundled, 'the replaced skill kept the bundled command');
}));

test('extension remove: the custom command goes and the replaced one returns to the bundled skill', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  const bundled = read(stubPath(project, 'aif-plan'));
  runCli(project, ['extension', 'add', writeDemoExtension(project)]);
  runCli(project, ['extension', 'remove', 'aif-ext-demo']);
  assert.equal(exists(stubPath(project, 'ext-thing')), false, 'removed extension skill kept its command');
  assert.equal(read(stubPath(project, 'aif-plan')), bundled, 'restored bundled skill kept the replacement command');
}));

test('update and re-init rebuild a missing extension command', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  runCli(project, ['extension', 'add', writeDemoExtension(project)]);
  const expected = read(stubPath(project, 'ext-thing'));
  // update reinstalls no base skill, so only the composition pass can rebuild the command.
  fs.rmSync(stubPath(project, 'ext-thing'));
  runUpdate(project);
  assert.equal(exists(stubPath(project, 'ext-thing')), true, 'update left the extension skill without a command');
  assert.equal(read(stubPath(project, 'ext-thing')), expected);
  fs.rmSync(stubPath(project, 'ext-thing'));
  init(project, 'aif,aif-plan');
  assert.equal(read(stubPath(project, 'ext-thing')), expected, 're-init left the extension skill without a command');
}));

test('rollback: a failed extension install leaves every command byte-identical', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  const before = snapshotCommands(project);
  runCli(project, ['extension', 'add', withBrokenMcpServer(writeDemoExtension(project, { replaces: false }))], true);
  assert.deepEqual(snapshotCommands(project), before);
  assert.equal(exists(path.join(skillsDir(project), 'ext-thing')), false, 'rollback left the extension skill behind');
  assert.equal(exists(path.join(project, '.ai-factory', 'extensions', 'aif-ext-demo')), false, 'rollback left the extension behind');
}));

test('rollback: a failed extension update brings back the previous commands', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  runCli(project, ['extension', 'add', writeDemoExtension(project)]);
  const before = snapshotCommands(project);
  assert.equal(replayZCodeCommand(stubPath(project, 'aif-plan')).description, 'Replacement plan skill with a different description.');

  // The next version changes both skills and then fails; the previous one must be back afterwards.
  const next = writeDemoExtension(project, { description: 'Changed by the failed update.', manifest: { version: '2.0.0' } });
  fs.writeFileSync(path.join(next, 'skills/better-plan/SKILL.md'), '---\nname: better-plan\ndescription: Changed by the failed update.\n---\nPlan differently.\n');
  runCli(project, ['extension', 'add', withBrokenMcpServer(next)], true);

  assert.deepEqual(snapshotCommands(project), before);
  assert.deepEqual(listCommands(project), ['aif-plan.md', 'aif-skill-generator.md', 'aif.md', 'ext-thing.md']);
  assert.ok(!read(path.join(skillsDir(project), 'aif-plan', 'SKILL.md')).includes('Changed by the failed update'), 'rollback left the failed version behind');
}));

test('reconcile is ZCode-only: an extension install leaves other runtimes untouched', () => withProject(async project => {
  init(project, 'aif', '', 'antigravity');
  const guardrails = path.join(project, '.agents', 'rules', 'aif-guardrails.md');
  assert.ok(exists(guardrails), 'fixture: Antigravity init writes its rules');
  fs.rmSync(guardrails); // Removed by the user on purpose; postInstall would recreate it.
  runCli(project, ['extension', 'add', writeDemoExtension(project)]);
  assert.equal(exists(guardrails), false, 'extension install rewrote Antigravity rules through postInstall');
  assert.equal(getTransformer('antigravity').reconcile, undefined);
}));

test('links: a linked command file is neither rewritten nor removed', () => withProject(project => withOutside(async outside => {
  fs.writeFileSync(path.join(outside, 'aif.md'), OLDER_STUB);
  fs.writeFileSync(path.join(outside, 'aif-gone.md'), OLDER_STUB.replace('skills: aif\n', 'skills: aif-gone\n'));
  fs.mkdirSync(commandsDir(project), { recursive: true });
  if (!linkOrSkip(path.join(outside, 'aif.md'), stubPath(project, 'aif'), 'file')) return SKIP;
  linkOrSkip(path.join(outside, 'aif-gone.md'), stubPath(project, 'aif-gone'), 'file');

  const output = init(project, 'aif');
  assert.equal(read(path.join(outside, 'aif.md')), OLDER_STUB, 'init wrote through the link');
  assert.ok(fs.lstatSync(stubPath(project, 'aif')).isSymbolicLink(), 'init replaced the link');
  assert.match(output, /Preserved linked path: .*aif\.md \(symbolic link, not written through\)/);
  assert.ok(exists(stubPath(project, 'aif-skill-generator')), 'unlinked skills must still get their commands');
  assert.ok(fs.lstatSync(stubPath(project, 'aif-gone')).isSymbolicLink(), 'pruning removed the link');
  assert.match(output, /Preserved linked path: .*aif-gone\.md \(symbolic link, not removed\)/);

  // Removing the agent cleans up behind neither link.
  const cleanupOutput = init(project, 'aif', '', 'claude');
  assert.equal(read(path.join(outside, 'aif.md')), OLDER_STUB, 'cleanup wrote through the link');
  assert.ok(fs.lstatSync(stubPath(project, 'aif')).isSymbolicLink(), 'cleanup removed the link');
  assert.match(cleanupOutput, /Preserved linked path: .*aif\.md/);
})));

test('links: a commands directory linked outside the project is left alone, on install and on cleanup', () => withProject(project => withOutside(async outside => {
  fs.writeFileSync(path.join(outside, 'deploy.md'), '---\ndescription: Deploy\n---\nship it\n');
  fs.writeFileSync(path.join(outside, 'aif.md'), OLDER_STUB);
  const before = snapshotTree(outside);
  fs.mkdirSync(path.join(project, '.zcode'), { recursive: true });
  if (!linkOrSkip(outside, commandsDir(project), directoryLinkType)) return SKIP;

  const output = init(project, 'aif');
  assert.deepEqual(snapshotTree(outside), before, 'init wrote into the linked directory');
  assert.match(output, /Preserved linked path: .*\.zcode[\\/]commands \(symbolic link, commands were not touched\)/);
  const cleanupOutput = init(project, 'aif', '', 'claude');
  assert.deepEqual(snapshotTree(outside), before, 'cleanup removed files from the linked directory');
  assert.ok(fs.lstatSync(commandsDir(project)).isSymbolicLink(), 'the linked directory itself was removed');
  assert.match(cleanupOutput, /Preserved linked path: .*commands/);
})));

test('links: a commands directory linked inside the project is not written through either', () => withProject(async project => {
  const elsewhere = path.join(project, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.mkdirSync(path.join(project, '.zcode'), { recursive: true });
  if (!linkOrSkip(elsewhere, commandsDir(project), directoryLinkType)) return SKIP;
  const output = init(project, 'aif');
  assert.deepEqual(fs.readdirSync(elsewhere), [], 'init wrote through the linked directory');
  assert.match(output, /Preserved linked path: .*commands \(symbolic link/);
}));

test('links: a .zcode directory linked outside the project is rejected before anything is written', () => withProject(project => withOutside(async outside => {
  if (!linkOrSkip(outside, path.join(project, '.zcode'), directoryLinkType)) return SKIP;
  const result = runCliRaw(project, ['init', '--agents', 'zcode', '--skills', 'aif']);
  assert.notEqual(result.status, 0, 'init accepted a .zcode directory that leads outside the project');
  assert.match(result.stderr, /Unsafe path outside project/);
  assert.deepEqual(fs.readdirSync(outside), [], 'init wrote behind the linked .zcode');
})));

test('links: a hard-linked command file is not rewritten', () => withProject(async project => {
  fs.mkdirSync(commandsDir(project), { recursive: true });
  const twin = path.join(project, 'elsewhere', 'aif.md');
  fs.mkdirSync(path.dirname(twin));
  fs.writeFileSync(twin, OLDER_STUB);
  if (!hardLinkOrSkip(twin, stubPath(project, 'aif'))) return SKIP;
  const output = init(project, 'aif');
  assert.equal(read(twin), OLDER_STUB, 'init wrote through the hard link');
  assert.match(output, /Preserved linked path: .*aif\.md \(hard-linked from another path\)/);
}));

test('links: a hard-linked command file is not removed either', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  // One copy of an older stub, kept elsewhere and linked to this project's command name.
  const twin = path.join(project, 'elsewhere', 'aif.md');
  fs.mkdirSync(path.dirname(twin));
  fs.writeFileSync(twin, OLDER_STUB);
  fs.rmSync(stubPath(project, 'aif'));
  if (!hardLinkOrSkip(twin, stubPath(project, 'aif'))) return SKIP;

  const pruned = init(project, 'aif-plan');
  assert.ok(fs.lstatSync(stubPath(project, 'aif')).isFile(), 'pruning removed the hard-linked command');
  assert.equal(fs.statSync(twin).nlink, 2, 'pruning unlinked the hard-linked command');
  assert.match(pruned, /Preserved linked path: .*aif\.md \(hard-linked from another path, not removed\)/);

  const cleaned = init(project, 'aif', '', 'claude');
  assert.ok(fs.lstatSync(stubPath(project, 'aif')).isFile(), 'agent removal removed the hard-linked command');
  assert.equal(read(twin), OLDER_STUB);
  assert.match(cleaned, /Preserved linked path: .*aif\.md \(hard-linked from another path, not removed\)/);
}));

test('preserved: a command file that cannot be read is neither rewritten nor removed', () => withProject(async project => {
  init(project, 'aif,aif-plan');
  const userCommand = '---\ndescription: My own /aif command\n---\nDo exactly this.\n';
  const stale = `---\ndescription: stale\nskills: aif-plan\n---\n${MARKER}\n\nstale body\n`;
  fs.writeFileSync(stubPath(project, 'aif'), userCommand);
  fs.writeFileSync(stubPath(project, 'aif-plan'), stale);
  for (const skill of ['aif', 'aif-plan']) {
    if (!makeUnreadable(stubPath(project, skill))) return SKIP;
  }

  const refreshed = init(project, 'aif,aif-plan');
  for (const skill of ['aif', 'aif-plan']) {
    assert.match(refreshed, new RegExp(`Preserved existing path: .*${skill}\\.md \\(read failed: EACCES, not written\\)`));
  }
  const cleaned = init(project, 'aif', '', 'claude');
  assert.match(cleaned, /Preserved existing path: .*aif-plan\.md \(read failed: EACCES, not removed\)/);

  for (const skill of ['aif', 'aif-plan']) fs.chmodSync(stubPath(project, skill), 0o600);
  assert.equal(read(stubPath(project, 'aif')), userCommand, 'init overwrote a user command it could not read');
  assert.equal(read(stubPath(project, 'aif-plan')), stale, 'init refreshed a managed command it could not read');
}));

test('mcp: servers use the strict stdio shape and inherit credentials from the environment', () => withProject(async project => {
  const userSettings = { model: 'glm-5', hooks: { enabled: false }, mcp: { servers: { 'user-server': { type: 'stdio', command: 'keep-me' } } } };
  fs.mkdirSync(path.join(project, '.zcode'), { recursive: true });
  fs.writeFileSync(settingsPath(project), JSON.stringify(userSettings));

  init(project, 'aif', 'github,postgres,filesystem');
  const saved = JSON.parse(read(settingsPath(project)));
  assert.equal(saved.model, 'glm-5');
  assert.deepEqual(saved.hooks, { enabled: false });
  const servers = saved.mcp.servers;
  assert.deepEqual(servers['user-server'], userSettings.mcp.servers['user-server']);
  assert.ok(!read(settingsPath(project)).includes('${'), 'ZCode does not expand templates in configuration files');
  for (const key of ['github', 'postgres', 'filesystem']) {
    const template = JSON.parse(read(path.join(ROOT_DIR, 'mcp', 'templates', `${key}.json`)));
    // Every bundled credential is a bare ${VAR} placeholder: omitted so the server reads the real variable.
    assert.deepEqual(servers[key], { type: 'stdio', command: template.command, args: template.args }, `${key}`);
    assert.deepEqual(Object.keys(servers[key]).filter(field => !ZCODE_STDIO_KEYS.has(field)), [], `${key}: ZCode drops servers with unknown keys`);
  }

  await configureExtensionMcpServers(project, 'zcode', [{
    key: 'custom',
    template: { command: 'node', args: ['server.js'], env: { API_KEY: '${API_KEY}', REGION: 'eu-west-1', URL: 'https://${HOST}/x' } },
  }]);
  assert.deepEqual(JSON.parse(read(settingsPath(project))).mcp.servers.custom, {
    type: 'stdio', command: 'node', args: ['server.js'], env: { REGION: 'eu-west-1', URL: 'https://${HOST}/x' },
  });

  await removeExtensionMcpServers(project, 'zcode', ['custom']);
  const after = JSON.parse(read(settingsPath(project)));
  assert.equal('custom' in after.mcp.servers, false);
  assert.ok(after.mcp.servers.github && after.mcp.servers['user-server'] && after.model === 'glm-5');
}));

test('live ZCode client discovers the generated commands and skills', () => withProject(async project => {
  const cli = process.env.ZCODE_CLI;
  if (!cli) return SKIP;
  init(project, 'aif,aif-plan,aif-verify');
  runCli(project, ['extension', 'add', writeDemoExtension(project)]);
  const expected = ['aif', 'aif-plan', 'aif-skill-generator', 'aif-verify', 'ext-thing'];
  for (const kind of ['commands', 'skills']) {
    const result = spawnSync(process.execPath, [cli, kind, 'list', '--json', '--cwd', project], { encoding: 'utf8', timeout: 120000 });
    assert.equal(result.status, 0, `${kind} list failed: ${result.error?.message ?? result.stderr}`);
    const listing = JSON.parse(result.stdout);
    const mine = listing[kind].filter(entry => entry.scope === 'project' && entry.source === 'zcode');
    assert.deepEqual(mine.map(entry => entry.name).sort(), expected);
    assert.deepEqual(listing.diagnostics.filter(diagnostic => diagnostic.severity === 'error'), []);
    if (kind === 'commands') {
      for (const command of mine) assert.deepEqual(command.skills, [command.name]);
      assert.equal(mine.find(command => command.name === 'ext-thing').description, 'Custom skill shipped by the demo extension.');
      assert.equal(mine.find(command => command.name === 'aif-plan').description, 'Replacement plan skill with a different description.');
    }
  }
}));

let failures = 0;
let skipped = 0;
for (const { name, run } of tests) {
  try {
    if (await run() === SKIP) {
      skipped += 1;
      console.log(`SKIP ${name} (set ZCODE_CLI=/path/to/zcode.cjs to run it)`);
      continue;
    }
    console.log(`PASS ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}: ${error.message}`);
  }
}
console.log(failures ? `\nFAILED: ${failures}/${tests.length}` : `\nPASSED: ${tests.length - skipped}/${tests.length}${skipped ? ` (${skipped} skipped)` : ''}`);
process.exitCode = failures ? 1 : 0;
