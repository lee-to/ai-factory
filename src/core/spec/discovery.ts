import path from 'path';
import fs from 'fs-extra';
import { parse as parseYaml } from 'yaml';
import { readTextFile } from '../../utils/fs.js';
import type { DiscoveredSpecFiles, SpecHashEntry, SpecPaths, SpecPolicy } from './types.js';
import { computeSpecHash, SPEC_HASH_NORMALIZATION_VERSION } from './hashing.js';
import { isActiveSpecContent, isOverviewSpecFile, parseSpecFrontmatter } from './frontmatter.js';
import { logDebug } from './log.js';
import { compareCodePoints } from './markdown.js';
import { assertBoundedPath, isInsideProject, normalizeRelPath, resolveNearestCanonicalPath } from './paths.js';

// Filesystem side: project/root resolution, config-backed artifact paths, bounded discovery of
// spec files (flat by design, symlinks confined to the project) and normalized hashing.
// VCS and dependency trees are never specification content: a paths.specs that points at (or
// links into) a tree root must not crawl them. Matched on the canonical directory name so a
// symlinked alias is skipped too.
const NESTED_WALK_SKIP_DIRS = new Set(['.git', '.hg', '.svn', 'node_modules']);
export async function resolveSpecProjectRoot(startDir: string): Promise<string> {
  const canonicalStart = await fs.realpath(startDir);
  let cursor = canonicalStart;
  while (true) {
    try {
      if ((await fs.stat(path.join(cursor, '.ai-factory'))).isDirectory()) {
        return cursor;
      }
    } catch {
      // Missing or unreadable .ai-factory entry; continue walking upward.
    }
    if (await fs.pathExists(path.join(cursor, '.git'))) {
      // The enclosing repository is the project root. Returning canonicalStart here made
      // default paths cwd-dependent for repositories without a .ai-factory directory.
      logDebug('[FIX] Resolved spec project root at git boundary', { startDir: canonicalStart, root: cursor });
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return canonicalStart;
    }
    cursor = parent;
  }
}

function pathsDifferForLog(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() !== b.toLowerCase() : a !== b;
}

/**
 * Resolve a user-supplied CLI path against the canonical working directory (`fs.realpath(cwd)`)
 * and nearest canonical parent directory so symlinked working directories or workspace aliases
 * normalize cleanly relative to `projectRoot` without bypassing leaf symlink escape checks.
 */
export async function resolveSpecInputPath(
  cwd: string,
  projectRoot: string,
  rawPath: string,
): Promise<string> {
  const canonicalCwd = await fs.realpath(cwd);
  const abs = path.resolve(canonicalCwd, rawPath);
  const parentAbs = path.dirname(abs);
  const canonicalParent = await resolveNearestCanonicalPath(parentAbs);
  const normalizedAbs = path.join(canonicalParent, path.basename(abs));
  const rel = path.relative(projectRoot, normalizedAbs).replaceAll('\\', '/');
  if (pathsDifferForLog(canonicalCwd, cwd) || pathsDifferForLog(canonicalParent, parentAbs)) {
    logDebug('Normalized spec CLI input path against canonical cwd/parent', {
      rawPath,
      cwd,
      canonicalCwd,
      projectRoot,
      resolvedRel: rel || '.',
    });
  }
  return rel || '.';
}

/**
 * Expand comma-separated spec path arguments unless the whole argument names an existing
 * file relative to `cwd` (preserving legal filenames containing commas).
 */
export async function expandCommaSeparatedSpecPaths(cwd: string, rawValues: string[]): Promise<string[]> {
  const expanded: string[] = [];
  for (const value of rawValues) {
    if (!value.includes(',')) {
      expanded.push(value);
      continue;
    }
    if (await fs.pathExists(path.resolve(cwd, value))) {
      expanded.push(value);
      continue;
    }
    for (const part of value.split(',')) {
      const trimmed = part.trim();
      if (trimmed) expanded.push(trimmed);
    }
  }
  return expanded;
}

/**
 * Resolve specification and related AI Factory artifact paths from `.ai-factory/config.yaml`.
 */
export async function resolveSpecPaths(projectDir: string, specsDirOverride?: string): Promise<SpecPaths> {
  const canonicalRoot = await fs.realpath(projectDir);
  const configPath = path.join(canonicalRoot, '.ai-factory', 'config.yaml');
  let specsRel = '.ai-factory/specs';
  let roadmapRel = '.ai-factory/ROADMAP.md';
  let planRel = '.ai-factory/PLAN.md';
  let fixPlanRel = '.ai-factory/FIX_PLAN.md';
  let plansRel = '.ai-factory/plans';
  let specPolicy: SpecPolicy = 'optional';

  let configRaw: string | null = null;
  try {
    configRaw = await fs.readFile(configPath, 'utf8');
  } catch (err) {
    // A missing config keeps defaults, but an unreadable one must not silently change the checked paths.
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`Unable to read ".ai-factory/config.yaml": ${(err as Error).message}`);
    }
  }
  if (configRaw !== null) {
    let parsedRaw: unknown;
    try {
      parsedRaw = parseYaml(configRaw);
    } catch (err) {
      throw new Error(`Failed to parse ".ai-factory/config.yaml": ${(err as Error).message}`);
    }
    if (parsedRaw !== null && parsedRaw !== undefined && (typeof parsedRaw !== 'object' || Array.isArray(parsedRaw))) {
      throw new Error('Invalid ".ai-factory/config.yaml": root value must be a YAML mapping.');
    }
    const parsed = parsedRaw as Record<string, unknown> | null | undefined;
    // A section that is present but not a mapping (scalar, list, null) must be a configuration
    // error: silently falling back to defaults would bypass spec_policy: required.
    const readSection = (key: string): Record<string, unknown> | undefined => {
      const value = parsed?.[key];
      if (value === undefined) return undefined;
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Invalid ".ai-factory/config.yaml": ${key} must be a YAML mapping.`);
      }
      return value as Record<string, unknown>;
    };
    const pathsCfg = readSection('paths');
    const readPathSetting = (key: string, value: unknown, fallback: string): string => {
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`Invalid ".ai-factory/config.yaml": paths.${key} must be a non-empty string.`);
      }
      return value.trim();
    };
    if (pathsCfg) {
      specsRel = readPathSetting('specs', pathsCfg.specs, specsRel);
      roadmapRel = readPathSetting('roadmap', pathsCfg.roadmap, roadmapRel);
      planRel = readPathSetting('plan', pathsCfg.plan, planRel);
      fixPlanRel = readPathSetting('fix_plan', pathsCfg.fix_plan, fixPlanRel);
      plansRel = readPathSetting('plans', pathsCfg.plans, plansRel);
    }
    const workflowCfg = readSection('workflow');
    if (workflowCfg && 'spec_policy' in workflowCfg) {
      const rawPolicy = workflowCfg.spec_policy;
      if (typeof rawPolicy !== 'string') {
        throw new Error(
          `Invalid ".ai-factory/config.yaml": workflow.spec_policy must be one of optional, recommended, or required (got ${rawPolicy === null ? 'null' : typeof rawPolicy}).`,
        );
      }
      const normalizedPolicy = rawPolicy.trim().toLowerCase();
      if (normalizedPolicy === 'optional' || normalizedPolicy === 'recommended' || normalizedPolicy === 'required') {
        specPolicy = normalizedPolicy;
      } else {
        throw new Error(
          `Invalid ".ai-factory/config.yaml": unknown workflow.spec_policy "${rawPolicy}" (expected optional, recommended, or required).`,
        );
      }
    }
  }

  if (specsDirOverride !== undefined && specsDirOverride.trim() === '') {
    throw new Error('Specification directory path must be non-empty.');
  }
  const chosenSpecs = specsDirOverride !== undefined ? specsDirOverride.trim() : specsRel;
  const resolved: SpecPaths = {
    specsDir: await assertBoundedPath(canonicalRoot, chosenSpecs, 'paths.specs'),
    roadmapPath: await assertBoundedPath(canonicalRoot, roadmapRel, 'paths.roadmap'),
    planPath: await assertBoundedPath(canonicalRoot, planRel, 'paths.plan'),
    fixPlanPath: await assertBoundedPath(canonicalRoot, fixPlanRel, 'paths.fix_plan'),
    plansDir: await assertBoundedPath(canonicalRoot, plansRel, 'paths.plans'),
    specPolicy,
  };

  // An explicit --dir pointing nowhere is a typo, not an empty project: never let it PASS.
  if (specsDirOverride !== undefined && !await fs.pathExists(resolved.specsDir)) {
    throw new Error(`Specification directory not found: ${chosenSpecs}`);
  }

  // Fail with a clear configuration error instead of a raw ENOTDIR/EISDIR later.
  const assertKind = async (absPath: string, kind: 'file' | 'directory', label: string, raw: string): Promise<void> => {
    if (!await fs.pathExists(absPath)) return;
    const stat = await fs.stat(absPath);
    if (kind === 'directory' ? !stat.isDirectory() : !stat.isFile()) {
      throw new Error(`Configured ${label} path "${raw}" must be a ${kind}.`);
    }
  };
  await assertKind(resolved.specsDir, 'directory', 'paths.specs', chosenSpecs);
  await assertKind(resolved.plansDir, 'directory', 'paths.plans', plansRel);
  await assertKind(resolved.roadmapPath, 'file', 'paths.roadmap', roadmapRel);
  await assertKind(resolved.planPath, 'file', 'paths.plan', planRel);
  await assertKind(resolved.fixPlanPath, 'file', 'paths.fix_plan', fixPlanRel);

  return resolved;
}

export async function discoverSpecFiles(
  canonicalRoot: string,
  specsDir: string,
): Promise<DiscoveredSpecFiles> {
  const specsDirMissing = !await fs.pathExists(specsDir);
  const canonicalSpecsDir = specsDirMissing ? null : await fs.realpath(specsDir).catch(() => null);
  // The specs root obeys the same exclusion as nested directories: paths.specs (or --dir)
  // pointing at a VCS/dependency tree — directly or through a symlink — is not spec content.
  const specsDirExcluded =
    canonicalSpecsDir !== null &&
    NESTED_WALK_SKIP_DIRS.has(path.basename(canonicalSpecsDir).toLowerCase());
  if (specsDirMissing || specsDirExcluded) {
    if (specsDirExcluded) {
      logDebug('Skipping spec discovery: specsDir resolves into an excluded VCS/dependency directory', {
        dir: normalizeRelPath(canonicalRoot, specsDir),
      });
    }
    return {
      contextPaths: [],
      unmarkedFiles: [],
      escapedFiles: [],
      brokenSymlinks: [],
      unreadableFiles: [],
      nestedMarkdownFiles: [],
      contentsByPath: new Map(),
    };
  }

  const entries = await fs.readdir(specsDir, { withFileTypes: true });
  const mdFiles = entries
    .filter(entry => entry.isFile() || entry.isSymbolicLink())
    .map(entry => entry.name)
    .filter(name => /\.md$/i.test(name))
    .sort(compareCodePoints);

  let overviewPath: string | undefined;
  const duplicateOverviewPaths: string[] = [];
  const contextPaths: string[] = [];
  const unmarkedFiles: string[] = [];
  const escapedFiles: string[] = [];
  const brokenSymlinks: string[] = [];
  const unreadableFiles: string[] = [];
  const nestedMarkdownFiles: string[] = [];
  const contentsByPath = new Map<string, string>();

  // Specs are flat by design; surface markdown in subdirectories instead of silently ignoring it.
  const visitedNestedDirs = new Set<string>([await fs.realpath(specsDir)]);
  // VCS and dependency trees are never specification content: a paths.specs that points at (or
  // links into) a tree root must not crawl them. Matched on the canonical directory name so a
  // symlinked alias is skipped too.
  const walkNestedDir = async (dirAbs: string): Promise<void> => {
    let canonicalDir: string;
    try {
      canonicalDir = await fs.realpath(dirAbs);
    } catch {
      const linkStat = await fs.lstat(dirAbs).catch(() => null);
      if (linkStat?.isSymbolicLink()) brokenSymlinks.push(dirAbs);
      // A permission error is not a symlink escape: report it as unreadable instead of
      // silently skipping the directory.
      else unreadableFiles.push(dirAbs);
      return;
    }
    if (visitedNestedDirs.has(canonicalDir)) return;
    if (!isInsideProject(canonicalRoot, canonicalDir)) {
      // Surface escaping nested links instead of silently ignoring their markdown.
      escapedFiles.push(dirAbs);
      return;
    }
    const dirStat = await fs.stat(canonicalDir).catch(() => null);
    if (!dirStat?.isDirectory()) return;
    if (NESTED_WALK_SKIP_DIRS.has(path.basename(canonicalDir).toLowerCase())) {
      logDebug('Skipping VCS/dependency directory during nested spec discovery', {
        dir: normalizeRelPath(canonicalRoot, dirAbs),
      });
      return;
    }
    visitedNestedDirs.add(canonicalDir);

    let dirEntries;
    try {
      dirEntries = await fs.readdir(canonicalDir, { withFileTypes: true });
    } catch {
      unreadableFiles.push(dirAbs);
      return;
    }
    for (const dirEntry of dirEntries) {
      const entryAbs = path.join(canonicalDir, dirEntry.name);
      if (dirEntry.isDirectory()) {
        await walkNestedDir(entryAbs);
      } else if (dirEntry.isSymbolicLink()) {
        const targetStat = await fs.stat(entryAbs).catch(() => null);
        if (targetStat?.isDirectory()) {
          await walkNestedDir(entryAbs);
        } else if (targetStat === null && /\.md$/i.test(dirEntry.name)) {
          brokenSymlinks.push(entryAbs);
        } else if (targetStat?.isFile() && /\.md$/i.test(dirEntry.name)) {
          // A nested markdown symlink must get the same containment verdict as a top-level one,
          // or an escaping link silently degrades from FAIL to WARN with directory depth.
          const canonicalTarget = await fs.realpath(entryAbs).catch(() => null);
          if (!canonicalTarget) brokenSymlinks.push(entryAbs);
          else if (!isInsideProject(canonicalRoot, canonicalTarget)) escapedFiles.push(entryAbs);
          else nestedMarkdownFiles.push(entryAbs);
        }
      } else if (dirEntry.isFile() && /\.md$/i.test(dirEntry.name)) {
        nestedMarkdownFiles.push(entryAbs);
      }
    }
  };
  for (const entry of entries) {
    const entryAbs = path.join(specsDir, entry.name);
    if (entry.isDirectory()) {
      await walkNestedDir(entryAbs);
    } else if (entry.isSymbolicLink()) {
      const targetStat = await fs.stat(entryAbs).catch(() => null);
      if (targetStat?.isDirectory()) {
        await walkNestedDir(entryAbs);
      } else if (/\.md$/i.test(entry.name)) {
        // Markdown symlinks (valid, broken, or escaping) are classified in the `mdFiles` loop below.
      }
    }
  }

  for (const name of mdFiles) {
    const absPath = path.join(specsDir, name);
    let canonicalFile: string;
    try {
      canonicalFile = await fs.realpath(absPath);
    } catch {
      const linkStat = await fs.lstat(absPath).catch(() => null);
      if (linkStat?.isSymbolicLink()) {
        brokenSymlinks.push(absPath);
      } else {
        // A permission error is not a symlink escape: report it as unreadable.
        unreadableFiles.push(absPath);
      }
      continue;
    }
    if (!isInsideProject(canonicalRoot, canonicalFile)) {
      escapedFiles.push(absPath);
      continue;
    }
    const stat = await fs.stat(canonicalFile).catch(() => null);
    if (!stat?.isFile()) continue;

    const content = await readTextFile(canonicalFile);
    if (content === null) {
      // An existing spec file that cannot be read must never silently disappear from checks.
      unreadableFiles.push(absPath);
      continue;
    }

    const active = isActiveSpecContent(content);
    if (isOverviewSpecFile(name)) {
      if (active) {
        if (overviewPath !== undefined) {
          // Preserve duplicate active overview files (e.g. case-sensitive FS) instead of silently overwriting.
          duplicateOverviewPaths.push(absPath);
        } else {
          overviewPath = absPath;
        }
        contentsByPath.set(absPath, content);
      } else {
        unmarkedFiles.push(absPath);
      }
      continue;
    }

    if (active) {
      contextPaths.push(absPath);
      contentsByPath.set(absPath, content);
    } else {
      unmarkedFiles.push(absPath);
    }
  }

  return {
    overviewPath,
    contextPaths,
    // The same path can be reached through the nested-directory walk and the markdown loop.
    unmarkedFiles: [...new Set(unmarkedFiles)],
    escapedFiles: [...new Set(escapedFiles)].sort(compareCodePoints),
    brokenSymlinks: [...new Set(brokenSymlinks)].sort(compareCodePoints),
    unreadableFiles: [...new Set(unreadableFiles)].sort(compareCodePoints),
    nestedMarkdownFiles: [...new Set(nestedMarkdownFiles)].sort(compareCodePoints),
    ...(duplicateOverviewPaths.length > 0 ? { duplicateOverviewPaths: [...new Set(duplicateOverviewPaths)].sort(compareCodePoints) } : {}),
    contentsByPath,
  };
}

/**
 * Reject escaping symlinks and unreadable spec files in `discoverSpecFiles` results so
 * commands that compute hashes, pins, traces, or impacts never silently omit a spec file.
 */
export function assertDiscoveredSpecsReadable(
  canonicalRoot: string,
  discovered: {
    escapedFiles: string[];
    brokenSymlinks: string[];
    unreadableFiles: string[];
    duplicateOverviewPaths?: string[];
  },
  caller: string,
): void {
  if (discovered.duplicateOverviewPaths && discovered.duplicateOverviewPaths.length > 0) {
    const dupRel = normalizeRelPath(canonicalRoot, discovered.duplicateOverviewPaths[0]);
    logDebug(`Duplicate active overview spec rejected in ${caller}`, { file: dupRel });
    throw new Error(
      `Multiple active overview specs found (duplicate: "${dupRel}"). Keep only one active 00-overview.md file.`,
    );
  }
  if (discovered.escapedFiles.length > 0) {
    const escapedRel = normalizeRelPath(canonicalRoot, discovered.escapedFiles[0]);
    logDebug(`Escaping spec symlink rejected in ${caller}`, { file: escapedRel });
    throw new Error(`Spec file "${escapedRel}" resolves via symlink outside project directory.`);
  }
  if (discovered.brokenSymlinks.length > 0) {
    const brokenRel = normalizeRelPath(canonicalRoot, discovered.brokenSymlinks[0]);
    logDebug(`Broken spec symlink rejected in ${caller}`, { file: brokenRel });
    throw new Error(
      `Spec symlink "${brokenRel}" has no target. Repair or remove it; silently omitting it would leave stale pins and digests unmarked.`,
    );
  }
  if (discovered.unreadableFiles.length > 0) {
    const unreadableRel = normalizeRelPath(canonicalRoot, discovered.unreadableFiles[0]);
    logDebug(`Unreadable spec file rejected in ${caller}`, { file: unreadableRel });
    throw new Error(`Unable to read spec file: ${unreadableRel}`);
  }
}

/**
 * Compute normalized SHA-256 digests for explicit spec files or all active specs in `paths.specs`.
 */
export async function hashSpecFiles(
  projectDir: string,
  requestedFiles: string[] = [],
  specsDirOverride?: string,
): Promise<{ normalization: string; files: SpecHashEntry[] }> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const targets: string[] = [];
  let cachedContents: Map<string, string> | undefined;

  if (requestedFiles.length > 0) {
    const seenCanonical = new Set<string>();
    for (const req of requestedFiles) {
      const abs = path.resolve(canonicalRoot, req);
      if (!isInsideProject(canonicalRoot, abs)) {
        throw new Error(`Spec path "${req}" is outside project directory.`);
      }
      const nearestCanonical = await resolveNearestCanonicalPath(abs);
      if (!isInsideProject(canonicalRoot, nearestCanonical)) {
        throw new Error(`Spec path "${req}" resolves via symlink outside project directory.`);
      }
      if (!await fs.pathExists(abs)) {
        throw new Error(`Spec file not found: ${req}`);
      }
      const canonicalFile = await fs.realpath(abs);
      if (!isInsideProject(canonicalRoot, canonicalFile)) {
        throw new Error(`Spec path "${req}" resolves via symlink outside project directory.`);
      }
      const fileStat = await fs.stat(canonicalFile).catch(() => null);
      if (!fileStat?.isFile()) {
        throw new Error(`Spec path "${req}" is not a file.`);
      }
      if (!seenCanonical.has(canonicalFile)) {
        seenCanonical.add(canonicalFile);
        targets.push(canonicalFile);
      }
    }
  } else {
    const discovered = await discoverSpecFiles(canonicalRoot, paths.specsDir);
    assertDiscoveredSpecsReadable(canonicalRoot, discovered, 'hashSpecFiles');
    if (discovered.overviewPath) targets.push(discovered.overviewPath);
    targets.push(...discovered.contextPaths);
    cachedContents = discovered.contentsByPath;
  }

  const files: SpecHashEntry[] = [];
  for (const absPath of targets) {
    const content = cachedContents?.get(absPath) ?? await readTextFile(absPath);
    if (content === null) {
      throw new Error(`Unable to read spec file: ${normalizeRelPath(canonicalRoot, absPath)}`);
    }
    const fm = parseSpecFrontmatter(content);
    const entry: SpecHashEntry = {
      file: normalizeRelPath(canonicalRoot, absPath),
      id: fm?.id,
      version: fm?.version,
      status: fm?.status,
      sha256: computeSpecHash(content),
      active: isActiveSpecContent(content),
    };
    logDebug('Computed normalized spec hash', { file: entry.file, sha256: entry.sha256 });
    files.push(entry);
  }

  return { normalization: SPEC_HASH_NORMALIZATION_VERSION, files };
}
