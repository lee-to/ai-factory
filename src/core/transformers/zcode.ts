import path from 'path';
import type { Stats } from 'fs';
import fs from 'fs-extra';
import chalk from 'chalk';
import { DefaultTransformer } from './default.js';
import { physicalProjectPath } from '../skill-targets.js';
import {
  listDirectories,
  readTextFile,
  writeTextFile,
  removeFile,
  fileExists,
} from '../../utils/fs.js';

const CONFIG_DIR = '.zcode';

// A command file belongs to AI Factory only when this marker appears on a line of
// its own. Every other file in .zcode/commands is user-authored and is never
// rewritten or removed.
const COMMAND_MARKER = '<!-- aif:zcode-command -->';
// ZCode drops a command whose name does not match this pattern after lowercasing.
const COMMAND_NAME_PATTERN = /^[a-z0-9][a-z0-9_:-]{0,63}$/;
// ZCode drops a skill whose description is longer than this.
const MAX_SKILL_DESCRIPTION_LENGTH = 1024;
const DEFAULT_ARGUMENT_HINT = '[arguments]';
// description, argument-hint and skills, in the order ZCode's own plugins write them.
const STUB_FRONTMATTER_LINES = 3;

// ZCode reads SKILL.md frontmatter with a flat parser: one `key: value` per line,
// indented lines ignored, `>` and `|` block scalars folded. Mirror it so a command
// stub shows the same values ZCode loaded for the skill. Returns null without frontmatter.
function parseFrontmatter(content: string): Record<string, string> | null {
  if (!content.startsWith('---')) return null;
  const lines = content.split(/\r?\n/);
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end <= 0) return null;

  const values: Record<string, string> = {};
  for (let index = 1; index < end; index += 1) {
    const line = lines[index];
    if (!line.trim() || line.trim().startsWith('#') || /^\s/.test(line)) continue;
    const separator = line.indexOf(':');
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (key in values) continue;

    if (!/^(>[+-]?|\|[+-]?)$/.test(value)) {
      values[key] = value;
      continue;
    }
    const block: string[] = [];
    let cursor = index + 1;
    while (cursor < end && (!lines[cursor].trim() || /^\s/.test(lines[cursor]))) {
      block.push(lines[cursor]);
      cursor += 1;
    }
    values[key] = toSingleLine(block.join(' '));
    index = cursor - 1;
  }
  return values;
}

function toSingleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// Removes YAML quoting and escapes from a scalar that is only ever shown as text,
// such as a description or an argument hint. It must not be used for a skill name.
function unquoteDisplayScalar(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === 'string') return parsed;
    } catch {
      // Not JSON-compatible; dropping the quotes is the closest faithful value.
    }
    return value.slice(1, -1);
  }
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replaceAll("''", "'");
  }
  return value;
}

// ZCode's parseScalar: trims and strips one pair of outer quotes, leaving escapes as
// written. A skill is bound by exactly this string, so a command must name it the same way.
function readSkillName(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const quoted = trimmed.length >= 2
    && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")));
  return quoted ? trimmed.slice(1, -1).trim() : trimmed;
}

// ZCode reads `skills` by stripping brackets and splitting on commas. A name that would
// not come back unchanged, or that carries a line break into the command frontmatter,
// cannot be bound from a command; the skill then stays available as a skill only.
function bindsFromCommand(skillReference: string): boolean {
  if (/[\r\n\u2028\u2029]/.test(skillReference)) return false;
  const bound = skillReference.replace(/^\[/, '').replace(/\]$/, '').split(',').map(entry => entry.trim()).filter(Boolean);
  return bound.length === 1 && bound[0] === skillReference;
}

// Replays ZCode's flat command parser on a generated stub and accepts only the three
// intended keys with the intended binding. Nothing is written without passing this.
function hasIntactFrontmatter(content: string, skillReference: string): boolean {
  const lines = content.split('\n');
  const end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end !== STUB_FRONTMATTER_LINES + 1) return false;
  const entries = lines.slice(1, end).map(line => {
    const separator = line.indexOf(':');
    return separator > 0 ? { key: line.slice(0, separator).trim(), value: line.slice(separator + 1).trim() } : null;
  });
  const [description, argumentHint, skills] = entries;
  return description?.key === 'description'
    && argumentHint?.key === 'argument-hint'
    && skills?.key === 'skills'
    && skills.value === skillReference
    && bindsFromCommand(skills.value);
}

function isManagedCommand(content: string | null): boolean {
  return content !== null && content.split(/\r?\n/).some(line => line.trim() === COMMAND_MARKER);
}

function skillNameFromCommandFile(filePath: string): string {
  return path.basename(filePath).replace(/\.md$/i, '');
}

// Top-level entries only: AI Factory never writes namespaced command directories. Symbolic
// links are listed as well, so the callers that own commands report them instead of following them.
async function listCommandFiles(commandsDir: string): Promise<string[]> {
  if (!(await fileExists(commandsDir))) return [];
  const entries = await fs.readdir(commandsDir, { withFileTypes: true });
  return entries
    .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && entry.name.toLowerCase().endsWith('.md'))
    .map(entry => path.join(commandsDir, entry.name))
    .sort();
}

async function lstatOrNull(target: string): Promise<Stats | null> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

// readTextFile hides why a read failed; for a file that lstat just found, the reason is reported.
async function readCommandFile(filePath: string): Promise<{ content: string | null; error?: string }> {
  try {
    return { content: await fs.readFile(filePath, 'utf8') };
  } catch (error) {
    return { content: null, error: (error as NodeJS.ErrnoException).code ?? 'unknown error' };
  }
}

// The marker says who wrote a file's contents; it says nothing about where a path leads.
// AI Factory therefore touches commands only below a `.zcode/commands` that is reached without
// crossing a link and lies inside the project. Returns null after reporting why otherwise.
async function resolveCommandsDir(projectDir: string): Promise<string | null> {
  const configDir = path.join(projectDir, CONFIG_DIR);
  const commandsDir = path.join(configDir, 'commands');
  const preserved = (linked: string, why: string): null => {
    console.log(chalk.yellow(`  [zcode] Preserved linked path: ${linked} (${why}, commands were not touched)`));
    return null;
  };

  for (const directory of [configDir, commandsDir]) {
    const stat = await lstatOrNull(directory);
    if (stat?.isSymbolicLink()) return preserved(path.relative(projectDir, directory), 'symbolic link');
    if (stat && !stat.isDirectory()) return preserved(path.relative(projectDir, directory), 'not a directory');
  }
  try {
    await physicalProjectPath(projectDir, `${CONFIG_DIR}/commands`);
  } catch {
    return preserved(`${CONFIG_DIR}/commands`, 'outside the project');
  }
  return commandsDir;
}

// Returns null when ZCode cannot expose the skill as a command.
async function buildCommandStub(skillsDir: string, skillName: string): Promise<{ fileName: string; content: string } | null> {
  if (!COMMAND_NAME_PATTERN.test(skillName.toLowerCase())) return null;
  const skillMd = await readTextFile(path.join(skillsDir, skillName, 'SKILL.md'));
  if (skillMd === null) return null;

  const frontmatter = parseFrontmatter(skillMd);
  // Without frontmatter ZCode names a skill after its directory.
  const skillReference = frontmatter === null ? skillName : readSkillName(frontmatter.name);
  const description = frontmatter === null ? '' : toSingleLine(unquoteDisplayScalar(frontmatter.description ?? ''));
  // ZCode drops a skill whose frontmatter lacks a name or description, or whose
  // description is too long, so a command pointing at it could never load it.
  if (!skillReference || !bindsFromCommand(skillReference)) {
    return null;
  }
  if (frontmatter !== null && (!description || description.length > MAX_SKILL_DESCRIPTION_LENGTH)) {
    return null;
  }

  const argumentHint = toSingleLine(unquoteDisplayScalar(frontmatter?.['argument-hint'] ?? '')) || DEFAULT_ARGUMENT_HINT;
  const content = [
    '---',
    // A bare single line: ZCode's command parser reads flat `key: value` lines only.
    `description: ${description || `Run the ${skillReference} skill`}`,
    // Quoted like ZCode's own plugins; ZCode strips the outer quotes.
    `argument-hint: "${argumentHint}"`,
    `skills: ${skillReference}`,
    '---',
    COMMAND_MARKER,
    '',
    `Execute the "${skillReference}" skill (loaded via the skills frontmatter above) with these arguments: $ARGUMENTS`,
    '',
  ].join('\n');
  if (!hasIntactFrontmatter(content, skillReference)) {
    return null;
  }
  return { fileName: `${skillName}.md`, content };
}

// Creates the stub, refreshes it when AI Factory owns the file, and otherwise preserves
// what is there and reports why.
async function writeManagedCommand(projectDir: string, commandsDir: string, fileName: string, content: string): Promise<void> {
  const filePath = path.join(commandsDir, fileName);
  const displayPath = path.relative(projectDir, filePath);
  const preserved = (kind: string, reason: string) => console.log(chalk.yellow(`  [zcode] Preserved ${kind}: ${displayPath} (${reason})`));

  // Judged before anything is read, so a marker behind a link never counts as ownership.
  const stat = await lstatOrNull(filePath);
  if (stat?.isSymbolicLink()) return preserved('linked path', 'symbolic link, not written through');
  if (stat && !stat.isFile()) return preserved('existing path', 'not a regular file');
  if (stat && stat.nlink > 1) return preserved('linked path', 'hard-linked from another path');

  // An existing file is written only after its contents showed the marker. One that cannot
  // be read stays as it is, whatever lstat found.
  const existing = stat ? await readCommandFile(filePath) : { content: null };
  if (existing.error) return preserved('existing path', `read failed: ${existing.error}, not written`);
  if (existing.content === content) return;
  if (existing.content !== null && !isManagedCommand(existing.content)) {
    return preserved('user command', 'delete it to let AI Factory generate this command');
  }
  await writeTextFile(filePath, content);
}

// Removes a command only when AI Factory wrote it, the file is its own and the marker was read.
async function removeManagedCommand(projectDir: string, filePath: string): Promise<void> {
  const preserved = (kind: string, reason: string) => console.log(chalk.yellow(`  [zcode] Preserved ${kind}: ${path.relative(projectDir, filePath)} (${reason})`));
  const stat = await lstatOrNull(filePath);
  if (stat?.isSymbolicLink()) return preserved('linked path', 'symbolic link, not removed');
  if (!stat?.isFile()) return;
  // A name the user gave to a file that also lives elsewhere is theirs to remove.
  if (stat.nlink > 1) return preserved('linked path', 'hard-linked from another path, not removed');
  const { content, error } = await readCommandFile(filePath);
  if (content === null) {
    if (error) preserved('existing path', `read failed: ${error}, not removed`);
    return;
  }
  if (isManagedCommand(content)) {
    await removeFile(filePath);
  }
}

// Removes the directory only when nothing is left in it. User subdirectories,
// even empty ones, keep it in place.
async function removeEmptyCommandsDir(commandsDir: string): Promise<void> {
  await fs.rmdir(commandsDir).catch(() => undefined);
}

async function removeManagedCommands(projectDir: string, skillNames: string[]): Promise<void> {
  const commandsDir = await resolveCommandsDir(projectDir);
  if (commandsDir === null) return;
  for (const skillName of skillNames) {
    await removeManagedCommand(projectDir, path.join(commandsDir, `${skillName}.md`));
  }
  await removeEmptyCommandsDir(commandsDir);
}

export class ZCodeTransformer extends DefaultTransformer {
  async postInstall(projectDir: string): Promise<void> {
    await this.reconcile(projectDir);
  }

  // A pure function of the skills currently on disk, so callers may run it at any point.
  async reconcile(projectDir: string): Promise<void> {
    const skillsDir = path.join(projectDir, CONFIG_DIR, 'skills');
    if (!(await fileExists(skillsDir))) {
      return;
    }
    const commandsDir = await resolveCommandsDir(projectDir);
    if (commandsDir === null) {
      return;
    }

    const installedSkills = await listDirectories(skillsDir);
    const exposedSkills = new Set<string>();
    for (const skillName of installedSkills) {
      const stub = await buildCommandStub(skillsDir, skillName);
      if (stub) {
        await writeManagedCommand(projectDir, commandsDir, stub.fileName, stub.content);
        exposedSkills.add(skillName);
      }
    }

    // Prune managed stubs whose skill no longer exists or can no longer be loaded.
    for (const filePath of await listCommandFiles(commandsDir)) {
      if (!exposedSkills.has(skillNameFromCommandFile(filePath))) {
        await removeManagedCommand(projectDir, filePath);
      }
    }
  }

  // Called for every removal path, including updates that install nothing afterwards.
  async postRemove(projectDir: string, removedSkills: string[]): Promise<void> {
    await removeManagedCommands(projectDir, removedSkills);
  }

  async cleanup(projectDir: string): Promise<void> {
    const commandsDir = await resolveCommandsDir(projectDir);
    if (commandsDir === null) {
      return;
    }
    for (const filePath of await listCommandFiles(commandsDir)) {
      await removeManagedCommand(projectDir, filePath);
    }
    await removeEmptyCommandsDir(commandsDir);
  }

  getWelcomeMessage(): string[] {
    return [
      '1. Open ZCode in this directory',
      '2. Skills installed to .zcode/skills/ and exposed as /aif-* commands via .zcode/commands/',
      '3. MCP servers configured in .zcode/config.json under mcp.servers (if selected); trust them once in Settings > MCP before ZCode connects them',
      '4. Run /aif to analyze project and use /aif-plan, /aif-commit for daily workflow',
    ];
  }

  getInvocationHint(): string {
    return 'ZCode: /aif, /aif-plan, /aif-commit';
  }
}
