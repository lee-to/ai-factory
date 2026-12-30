import path from 'path';
import fs from 'fs-extra';
import { readTextFile } from '../../utils/fs.js';
import type {
  DiscoveredSpecFiles,
  MarkdownSection,
  SpecFrontmatter,
  SpecPaths,
} from './types.js';
import { assertDiscoveredSpecsReadable, discoverSpecFiles, resolveSpecPaths } from './discovery.js';
import { extractSectionsOutsideFences } from './markdown.js';
import { parseSpecFrontmatter } from './frontmatter.js';
import { extractDeclaredSpecBullets, extractDeclaredSpecIds, parseContextFileToIdMap } from './declarations.js';
import { resolveSupersedeMarkers } from './supersede.js';
import type { SupersedeMarkerSite } from './supersede.js';
import { parseAcceptanceCriteriaRows } from './scope.js';
import { isAcId, isCapId, REQ_LIKE_SPEC_ID_RE } from './ids.js';
import { normalizeRelPath, stripMdExtension } from './paths.js';

/**
 * Shared, read-only model of one `paths.specs` tree. Every spec command used to repeat the same
 * discovery/read/parse/index sequence with slightly different maps; loading it once here keeps
 * superseded handling, slug derivation and ID ownership identical across check/trace/pin/impact.
 */
export interface SpecFileRecord {
  abs: string;
  /** Symlink-resolved absolute path (`abs` itself when it cannot be resolved). */
  canonicalAbs: string;
  rel: string;
  /** File basename without the numeric prefix and extension, lowercased. */
  slug: string;
  content: string;
  frontmatter: SpecFrontmatter | null;
  sections: MarkdownSection[];
  isOverview: boolean;
  isSuperseded: boolean;
}

export interface SpecAcRow {
  file: string;
  acId: string;
  linkedReqIds: string[];
  category: string;
  verificationMethod: string;
}

export interface SpecDeclaredIds {
  /** SPEC IDs declared by each file (declaration sites only, see extractDeclaredSpecIds). */
  byFile: Map<string, Set<string>>;
  /** SPEC ID -> declaring files, in discovery order. */
  idOwners: Map<string, SpecFileRecord[]>;
  acIds: Set<string>;
  /** Requirement-like IDs (REQ/INV/NFR/EXT); CAPs and ACs are excluded. */
  reqIds: Set<string>;
  /** Declared by at least one non-superseded file. */
  activeIds: Set<string>;
  /** Declared only by superseded files. */
  historicalIds: Set<string>;
  activeAcIds: Set<string>;
  activeReqIds: Set<string>;
}

export interface SpecProjectModel {
  canonicalRoot: string;
  paths: SpecPaths;
  specsDirRel: string;
  specsDirExists: boolean;
  discovered: DiscoveredSpecFiles;
  /** Overview first (when present), then context files, in deterministic discovery order. */
  files: SpecFileRecord[];
  /** Raw overview entry (may be superseded). */
  overview?: SpecFileRecord;
  /** Overview entry only when it is a usable active contract. */
  activeOverview?: SpecFileRecord;
  contextFileToId: Map<string, string>;
  acceptanceCriteria: SpecAcRow[];
  declared: SpecDeclaredIds;
  /** Context aliases (ID, slug, file name) -> APP requirement IDs the context fully overrides. */
  overridesByContext: Map<string, Set<string>>;
}

function emptyDiscoveredSpecFiles(): DiscoveredSpecFiles {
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

/**
 * Discovery half of `loadSpecProject`, for commands that only need the file inventory
 * (no parsed indexes): avoids reading and indexing every spec twice.
 */
export async function loadSpecProjectDiscovery(
  projectDir: string,
  specsDirOverride?: string,
  options: { assertReadableCaller?: string } = {},
): Promise<{
  canonicalRoot: string;
  paths: SpecPaths;
  specsDirRel: string;
  specsDirExists: boolean;
  discovered: DiscoveredSpecFiles;
}> {
  const canonicalRoot = await fs.realpath(projectDir);
  const paths = await resolveSpecPaths(canonicalRoot, specsDirOverride);
  const specsDirRel = normalizeRelPath(canonicalRoot, paths.specsDir);
  const specsDirExists = await fs.pathExists(paths.specsDir);
  const discovered = specsDirExists
    ? await discoverSpecFiles(canonicalRoot, paths.specsDir)
    : emptyDiscoveredSpecFiles();
  if (options.assertReadableCaller) {
    assertDiscoveredSpecsReadable(canonicalRoot, discovered, options.assertReadableCaller);
  }
  return { canonicalRoot, paths, specsDirRel, specsDirExists, discovered };
}

/**
 * Read and parse `paths.specs` once.
 * `assertReadableCaller` turns escaped/broken/unreadable symlinks into a thrown error with that
 * caller name; `check` omits it because it reports them as findings instead.
 */
export async function loadSpecProject(
  projectDir: string,
  specsDirOverride?: string,
  options: { assertReadableCaller?: string } = {},
): Promise<SpecProjectModel> {
  const { canonicalRoot, paths, specsDirRel, specsDirExists, discovered } =
    await loadSpecProjectDiscovery(projectDir, specsDirOverride, options);

  const files: SpecFileRecord[] = [];
  const rawAbsPaths = [
    ...(discovered.overviewPath ? [discovered.overviewPath] : []),
    ...discovered.contextPaths,
  ];
  const canonicalByAbs = new Map<string, string>();
  const preferredByCanonical = new Map<string, string>();
  for (const abs of rawAbsPaths) {
    const canonicalAbs = await fs.realpath(abs).catch(() => abs);
    canonicalByAbs.set(abs, canonicalAbs);
    const existing = preferredByCanonical.get(canonicalAbs);
    // Prefer the overview slot or the direct (non-symlink) path so an in-project symlink
    // alias in paths.specs deduplicates to the canonical spec across pin/trace/impact.
    if (!existing || (existing !== discovered.overviewPath && abs === canonicalAbs)) {
      preferredByCanonical.set(canonicalAbs, abs);
    }
  }
  const allAbsPaths = rawAbsPaths.filter(
    abs => preferredByCanonical.get(canonicalByAbs.get(abs) ?? abs) === abs,
  );

  for (const abs of allAbsPaths) {
    const content = discovered.contentsByPath.get(abs) ?? await readTextFile(abs);
    // Unreadable files are reported by assertDiscoveredSpecsReadable or by the caller's findings;
    // there is nothing to index here.
    if (content === null) continue;
    const rel = normalizeRelPath(canonicalRoot, abs);
    const isOverview = abs === discovered.overviewPath;
    const frontmatter = parseSpecFrontmatter(content);
    const canonicalAbs = canonicalByAbs.get(abs) ?? abs;
    const record: SpecFileRecord = {
      abs,
      canonicalAbs,
      rel,
      slug: stripMdExtension(path.basename(abs)).replace(/^\d+-/, '').toLowerCase(),
      content,
      frontmatter,
      sections: extractSectionsOutsideFences(content),
      isOverview,
      isSuperseded: frontmatter?.status?.toLowerCase() === 'superseded',
    };
    files.push(record);
  }

  const overview = files.find(file => file.isOverview);
  const activeOverview = overview && !overview.isSuperseded ? overview : undefined;
  const activeContexts = files.filter(file => !file.isOverview && !file.isSuperseded);
  const contextFileToId = overview ? parseContextFileToIdMap(overview.sections) : new Map<string, string>();

  const acceptanceCriteria: SpecAcRow[] = [];
  for (const record of files) {
    if (record.isSuperseded) continue;
    for (const ac of parseAcceptanceCriteriaRows(record.sections, record.rel)) {
      acceptanceCriteria.push({ file: record.rel, ...ac });
    }
  }

  const declared: SpecDeclaredIds = {
    byFile: new Map(),
    idOwners: new Map(),
    acIds: new Set(),
    reqIds: new Set(),
    activeIds: new Set(),
    historicalIds: new Set(),
    activeAcIds: new Set(),
    activeReqIds: new Set(),
  };
  // Declaration-site granularity for the `[Superseded by SPEC-...]` marker (SPEC-UPDATE-AND-AUDIT
  // §1.4): an ID whose every declaration in active files carries the marker is historical even
  // though its file stays active. Table-declared IDs (AC/CAP first cells) cannot carry the
  // marker and always count as live declarations.
  const liveDeclaredIds = new Set<string>();
  const supersedeMarkers: SupersedeMarkerSite[] = [];
  for (const record of files) {
    const ids = new Set(extractDeclaredSpecIds(record.content, record.isOverview));
    declared.byFile.set(record.rel, ids);
    for (const id of ids) {
      const owners = declared.idOwners.get(id) ?? [];
      owners.push(record);
      declared.idOwners.set(id, owners);
      if (isAcId(id)) declared.acIds.add(id);
      else if (!isCapId(id)) declared.reqIds.add(id);
    }
    if (record.isSuperseded) continue;
    const bullets = extractDeclaredSpecBullets(record.content, record.isOverview);
    const bulletIds = new Set(bullets.map(bullet => bullet.id));
    for (const bullet of bullets) {
      if (bullet.supersededBy) {
        supersedeMarkers.push({
          id: bullet.id,
          supersededBy: bullet.supersededBy,
          file: record.rel,
          lineNo: bullet.lineNo,
        });
      } else {
        liveDeclaredIds.add(bullet.id);
      }
    }
    for (const id of ids) {
      if (!bulletIds.has(id)) liveDeclaredIds.add(id);
    }
  }
  const hasActiveOwnerIds = new Set<string>();
  for (const [id, owners] of declared.idOwners) {
    if (owners.some(owner => !owner.isSuperseded)) hasActiveOwnerIds.add(id);
  }
  // Same marker-validity rule as `spec check`: an invalid `[Superseded by ...]`
  // target never retires the ID, so trace/pin/impact stay consistent.
  const declaredIdSet = new Set(declared.idOwners.keys());
  const supersedeResolution = resolveSupersedeMarkers({
    declaredIds: declaredIdSet,
    hasActiveOwner: hasActiveOwnerIds,
    markers: supersedeMarkers,
    liveDeclaredIds,
    isRequirementTarget: id => REQ_LIKE_SPEC_ID_RE.test(id),
  });
  for (const id of declared.idOwners.keys()) {
    if (hasActiveOwnerIds.has(id) && !supersedeResolution.markerRetiredIds.has(id)) {
      declared.activeIds.add(id);
      if (isAcId(id)) declared.activeAcIds.add(id);
      else if (!isCapId(id)) declared.activeReqIds.add(id);
    } else {
      declared.historicalIds.add(id);
    }
  }

  // A context's `overrides` frontmatter departs from a global APP requirement. Key it by the
  // resolved context ID first, then by unambiguous aliases (slug, file name): two files that
  // share a slug must not merge their overrides into each other.
  const overridesByContext = new Map<string, Set<string>>();
  const aliasOwners = new Map<string, string>();
  const addOverrides = (key: string, overrideIds: string[]): void => {
    if (!key) return;
    const target = overridesByContext.get(key) ?? new Set<string>();
    for (const id of overrideIds) target.add(id);
    overridesByContext.set(key, target);
  };
  for (const record of activeContexts) {
    const overrideIds = record.frontmatter?.overrides ?? [];
    if (overrideIds.length === 0) continue;
    const fileBase = path.basename(record.rel).toLowerCase();
    const slug = stripMdExtension(fileBase).replace(/^\d+-/, '');
    const contextId = (contextFileToId.get(fileBase) ?? slug).toLowerCase();
    for (const key of new Set([contextId, slug, fileBase, stripMdExtension(fileBase)])) {
      const owner = aliasOwners.get(key);
      if (owner !== undefined && owner !== contextId) continue;
      aliasOwners.set(key, contextId);
      addOverrides(key, overrideIds);
    }
  }

  return {
    canonicalRoot,
    paths,
    specsDirRel,
    specsDirExists,
    discovered,
    files,
    overview,
    activeOverview,
    contextFileToId,
    acceptanceCriteria,
    declared,
    overridesByContext,
  };
}
