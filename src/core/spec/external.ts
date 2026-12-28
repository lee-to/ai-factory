import path from 'path';
import fs from 'fs-extra';
import { readTextFile } from '../../utils/fs.js';
import type { SpecFrontmatter } from './types.js';
import { computeSpecHash } from './hashing.js';
import { isActiveSpecContent, parseSpecFrontmatter } from './frontmatter.js';
import { logDebug } from './log.js';
import { isInsideProject, resolveNearestCanonicalPath } from './paths.js';

// Resolution of spec files referenced from plans/markdown that are not part of the
// discovered suite: same project boundary, symlink and readability rules.
export type ExternalSpecResolution =
  | {
      ok: true;
      canonicalFile: string;
      content: string;
      frontmatter: SpecFrontmatter | null;
      sha256: string;
    }
  | {
      ok: false;
      reason:
        | 'outside-project'
        | 'symlink-escape'
        | 'broken-symlink'
        | 'not-found'
        | 'not-file'
        | 'unreadable'
        | 'inactive-spec';
      escaped: boolean;
    };

/**
 * Safely resolve and validate an arbitrary spec file reference inside `canonicalRoot`.
 */
export async function resolveExternalSpecFile(
  canonicalRoot: string,
  rawRef: string,
): Promise<ExternalSpecResolution> {
  const abs = path.resolve(canonicalRoot, rawRef);
  if (!isInsideProject(canonicalRoot, abs)) {
    return { ok: false, reason: 'outside-project', escaped: true };
  }
  const nearestCanonical = await resolveNearestCanonicalPath(abs);
  if (!isInsideProject(canonicalRoot, nearestCanonical)) {
    return { ok: false, reason: 'symlink-escape', escaped: true };
  }
  let lstat: fs.Stats;
  try {
    lstat = await fs.lstat(abs);
  } catch {
    return { ok: false, reason: 'not-found', escaped: false };
  }
  let canonicalFile: string;
  try {
    canonicalFile = await fs.realpath(abs);
  } catch {
    logDebug('Unresolvable symlink in resolveExternalSpecFile', { ref: rawRef });
    return lstat.isSymbolicLink()
      ? { ok: false, reason: 'broken-symlink', escaped: true }
      : { ok: false, reason: 'not-found', escaped: false };
  }
  if (!isInsideProject(canonicalRoot, canonicalFile)) {
    return { ok: false, reason: 'symlink-escape', escaped: true };
  }
  let stat: fs.Stats;
  try {
    stat = await fs.stat(canonicalFile);
  } catch {
    return { ok: false, reason: 'not-found', escaped: false };
  }
  if (!stat.isFile()) {
    return { ok: false, reason: 'not-file', escaped: false };
  }
  if (!/\.md$/i.test(canonicalFile)) {
    logDebug('[FIX] Rejected non-markdown file in resolveExternalSpecFile', { rawRef, canonicalFile });
    return { ok: false, reason: 'inactive-spec', escaped: false };
  }
  const content = await readTextFile(canonicalFile);
  if (content === null) {
    return { ok: false, reason: 'unreadable', escaped: false };
  }
  if (!isActiveSpecContent(content)) {
    return { ok: false, reason: 'inactive-spec', escaped: false };
  }
  return {
    ok: true,
    canonicalFile,
    content,
    frontmatter: parseSpecFrontmatter(content),
    sha256: computeSpecHash(content),
  };
}

export async function tryResolveExternalSpec(
  canonicalRoot: string,
  normalizedRef: string,
): Promise<
  | { ok: true; entry: { sha256: string; status?: string; id?: string; version?: string; dependsOn?: string[]; content: string } }
  | { ok: false; escaped: boolean }
> {
  const resolved = await resolveExternalSpecFile(canonicalRoot, normalizedRef);
  if (!resolved.ok) {
    return { ok: false, escaped: resolved.escaped };
  }
  return {
    ok: true,
    entry: {
      sha256: resolved.sha256,
      status: resolved.frontmatter?.status,
      id: resolved.frontmatter?.id,
      version: resolved.frontmatter?.version,
      dependsOn: resolved.frontmatter?.depends_on,
      content: resolved.content,
    },
  };
}
