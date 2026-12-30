import path from 'path';
import fs from 'fs-extra';
import { isPathInside, normalizeRelPath } from '../../utils/fs.js';

// Shared with non-spec callers (extensions, CLI audits): keep the spec-facing names here so
// existing consumers of `core/spec` do not need to know where the implementation lives.
export { normalizeRelPath };

/** Strip a trailing `.md` extension regardless of letter case (`01-Auth.MD` -> `01-Auth`). */
export function stripMdExtension(fileName: string): string {
  return fileName.replace(/\.md$/i, '');
}

/**
 * Compare two resolved project paths, treating letter case as equivalent on Windows.
 */
export function isSameProjectPath(a: string, b: string): boolean {
  const left = path.resolve(a);
  const right = path.resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/**
 * Determine whether `candidate` stays inside `canonicalProjectDir` without `..` prefix false positives.
 */
export function isInsideProject(canonicalProjectDir: string, candidate: string): boolean {
  return isPathInside(canonicalProjectDir, candidate);
}

export async function resolveNearestCanonicalPath(targetPath: string): Promise<string> {
  let cursor = path.resolve(targetPath);
  const tailSegments: string[] = [];
  while (true) {
    try {
      const canonical = await fs.realpath(cursor);
      return tailSegments.length > 0 ? path.join(canonical, ...tailSegments) : canonical;
    } catch (err) {
      // On Windows, fs.access(F_OK) (used by fs.pathExists) succeeds on a dangling symlink
      // via GetFileAttributesW, whereas realpath follows the link and throws ENOENT/stat.
      // Calling realpath directly avoids both that divergence and the extra TOCTOU check.
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw err;
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return tailSegments.length > 0 ? path.join(cursor, ...tailSegments) : cursor;
    }
    tailSegments.unshift(path.basename(cursor));
    cursor = parent;
  }
}

export async function assertBoundedPath(canonicalRoot: string, rawPath: string, label: string): Promise<string> {
  const abs = path.resolve(canonicalRoot, rawPath);
  if (!isInsideProject(canonicalRoot, abs)) {
    throw new Error(`Configured ${label} path "${rawPath}" escapes project directory "${canonicalRoot}".`);
  }
  const canonicalTarget = await resolveNearestCanonicalPath(abs);
  if (!isInsideProject(canonicalRoot, canonicalTarget)) {
    throw new Error(`Configured ${label} path "${rawPath}" resolves via symlink outside project directory "${canonicalRoot}".`);
  }
  return (await fs.pathExists(abs)) ? canonicalTarget : abs;
}
