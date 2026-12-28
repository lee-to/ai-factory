import fs from 'fs-extra';
import path from 'path';
import { createHash, randomBytes } from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getPackageRoot(): string {
  return path.resolve(__dirname, '..', '..');
}

export function getSkillsDir(): string {
  return path.join(getPackageRoot(), 'skills');
}

export function getPackagePath(...segments: string[]): string {
  return path.join(getPackageRoot(), ...segments);
}

export function getMcpDir(): string {
  return path.join(getPackageRoot(), 'mcp');
}

export interface CopyDirectoryOptions {
  filter?: (srcPath: string, destPath: string) => boolean;
}

export async function copyDirectory(src: string, dest: string, options?: CopyDirectoryOptions): Promise<void> {
  await fs.ensureDir(dest);
  await fs.copy(src, dest, { overwrite: true, filter: options?.filter });
}

export async function copyFile(src: string, dest: string): Promise<void> {
  await fs.ensureDir(path.dirname(dest));
  await fs.copy(src, dest, { overwrite: true });
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}

/**
 * Write via a sibling temp file + rename so readers never observe a truncated file.
 * The temp file inherits the destination's permission bits when it already exists.
 */
async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  await fs.ensureDir(path.dirname(filePath));
  // Rename would replace a symlink/hardlinked destination instead of writing through it.
  const destStat = await fs.lstat(filePath).catch(() => null);
  if (destStat?.isSymbolicLink() || (destStat !== null && destStat.nlink > 1)) {
    await fs.writeFile(filePath, content, 'utf-8');
    return;
  }
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmpPath, content, 'utf-8');
    if (destStat) await fs.chmod(tmpPath, destStat.mode);
    await fs.rename(tmpPath, filePath);
  } catch (error) {
    await fs.remove(tmpPath).catch(() => {});
    throw error;
  }
}

export async function writeJsonFile(filePath: string, data: unknown): Promise<void> {
  await writeFileAtomic(filePath, JSON.stringify(data, null, 2) + '\n');
}

export async function readTextFile(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, 'utf-8');
  } catch {
    return null;
  }
}

export async function readFileBuffer(filePath: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(filePath);
  } catch {
    return null;
  }
}

export async function listDirectories(dirPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return entries
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name);
  } catch {
    return [];
  }
}

/** Render `absPath` relative to `projectDir` with forward slashes (portable report paths). */
export function normalizeRelPath(projectDir: string, absPath: string): string {
  return path.relative(projectDir, absPath).replaceAll('\\', '/');
}

/**
 * Determine whether `candidate` stays inside `parent` without `..` prefix false positives
 * (a sibling named `..foo` is not an escape). Both arguments are compared lexically; callers
 * that must follow symlinks canonicalize the paths first.
 * `path.relative` compares case-insensitively on Windows, so a mixed-case root is not an escape.
 */
export function isPathInside(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  if (relative === '') return true;
  if (path.isAbsolute(relative)) return false;
  const firstSegment = relative.split(/[\\/]/)[0];
  return firstSegment !== '..';
}

export async function writeTextFile(filePath: string, content: string): Promise<void> {
  await writeFileAtomic(filePath, content);
}

export interface ListFilesOptions {
  skipDirectory?: (absPath: string, name: string) => boolean;
}

export async function listFilesRecursive(dirPath: string, options?: ListFilesOptions): Promise<string[]> {
  const files: string[] = [];
  const skipDirectory = options?.skipDirectory;

  async function walk(currentDir: string): Promise<void> {
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (skipDirectory?.(fullPath, entry.name)) {
          continue;
        }
        await walk(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  }

  try {
    const stats = await fs.stat(dirPath);
    if (!stats.isDirectory()) {
      return [];
    }
  } catch {
    return [];
  }

  await walk(dirPath);
  files.sort((a, b) => a.localeCompare(b));
  return files;
}

export async function hashDirectory(dirPath: string, options?: ListFilesOptions): Promise<string | null> {
  const files = await listFilesRecursive(dirPath, options);
  if (files.length === 0) {
    return null;
  }

  const hasher = createHash('sha256');
  for (const absFile of files) {
    const content = await readFileBuffer(absFile);
    if (!content) {
      return null;
    }
    const relPath = path.relative(dirPath, absFile).replaceAll('\\', '/');
    hasher.update(`path:${relPath}\n`);
    hasher.update(content);
    hasher.update('\n');
  }

  return hasher.digest('hex');
}

export async function ensureDir(dirPath: string): Promise<void> {
  await fs.ensureDir(dirPath);
}

export async function removeDirectory(dirPath: string): Promise<void> {
  await fs.remove(dirPath);
}

export async function removeFile(filePath: string): Promise<void> {
  await fs.remove(filePath);
}

export async function removeEmptyDirBottomUp(dirPath: string): Promise<boolean> {
  if (!await fileExists(dirPath)) {
    return true;
  }
  let entries: fs.Dirent[];
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      await removeEmptyDirBottomUp(path.join(dirPath, entry.name));
    }
  }
  try {
    const remaining = await fs.readdir(dirPath);
    if (remaining.length === 0) {
      await removeDirectory(dirPath);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
