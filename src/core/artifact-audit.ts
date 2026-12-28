import path from 'path';
import fs from 'fs-extra';
import { readTextFile, isPathInside, normalizeRelPath } from '../utils/fs.js';
import { sanitizeTerminalLine } from '../utils/text.js';
import { inspectFrontmatterObject } from '../utils/frontmatter.js';
import { compareCodePoints } from './spec/markdown.js';
import { detectDependencyCycles } from './spec/frontmatter.js';
import { isInsideProject } from './spec/paths.js';
import { logDebug } from './spec/log.js';
import { parsePlanSpecContext } from './spec/plan-scan.js';
import { discoverSpecFiles, resolveSpecPaths, resolveSpecProjectRoot } from './spec/discovery.js';

// Artifact graph audit: reads lightweight YAML frontmatter from markdown artifacts and reports
// broken relations, duplicate IDs, orphan specs and dependency cycles. Paths come from
// `.ai-factory/config.yaml` when present; the CLI only renders the report.

type RelationField = 'depends_on' | 'affects' | 'implements' | 'verifies' | 'documents' | 'supersedes' | 'overrides';

export interface ArtifactRecord {
  id: string;
  file: string;
  type?: string;
  status?: string;
  owners: string[];
  relations: Record<RelationField, string[]>;
}

export interface ArtifactAuditFinding {
  level: 'fail' | 'warn';
  file?: string;
  id?: string;
  message: string;
}

export interface ArtifactAuditReport {
  status: 'pass' | 'warn' | 'fail';
  artifacts: ArtifactRecord[];
  markdownWithoutMetadata: number;
  findings: ArtifactAuditFinding[];
  exitCode: 0 | 1;
}

interface CollectResult {
  files: string[];
  findings: ArtifactAuditFinding[];
}

const RELATION_FIELDS: RelationField[] = [
  'depends_on',
  'affects',
  'implements',
  'verifies',
  'documents',
  'supersedes',
  'overrides',
];

const DEFAULT_TARGETS = ['.ai-factory', 'docs', 'README.md', 'AGENTS.md'];
const DEFAULT_SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'coverage',
  'docs-html',
  'evolution',
  'evolutions',
  'qa',
]);

function emptyRelations(): Record<RelationField, string[]> {
  return {
    depends_on: [],
    affects: [],
    implements: [],
    verifies: [],
    documents: [],
    supersedes: [],
    overrides: [],
  };
}

// Frontmatter values are printed by the human report and may come from an untrusted repository
// artifact. YAML double-quoted scalars decode escapes, so `id: "x\nPASS …"` would forge an
// output line and `\e]52;…` would emit real terminal control sequences (OSC-52 clipboard).
// Strip ANSI/control characters and collapse line breaks at the boundary.
function sanitizeFieldText(value: string): string {
  return sanitizeTerminalLine(value).trim();
}

function toFieldValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(item => toFieldValues(item));
  }
  if (value === null || value === undefined) {
    return [];
  }
  if (typeof value === 'string') {
    const trimmed = sanitizeFieldText(value);
    return trimmed ? [trimmed] : [];
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return [String(value)];
  }
  return [];
}

function inspectFrontmatter(content: string): { kind: 'none' | 'invalid' } | { kind: 'valid'; fields: Record<string, string[]> } {
  const inspected = inspectFrontmatterObject(content);
  if (inspected.kind !== 'valid') {
    return { kind: inspected.kind };
  }

  const fields: Record<string, string[]> = Object.create(null);
  for (const [key, value] of Object.entries(inspected.fields)) {
    fields[key] = toFieldValues(value);
  }
  return { kind: 'valid', fields };
}

function first(fields: Record<string, string[]>, key: string): string | undefined {
  return fields[key]?.[0];
}

function getOwners(fields: Record<string, string[]>): string[] {
  return [...(fields.owners ?? []), ...(fields.owner ?? [])].filter(Boolean);
}

function toArtifact(projectDir: string, absPath: string, fields: Record<string, string[]>): ArtifactRecord | null {
  const id = first(fields, 'id');
  if (!id) return null;

  const relations = emptyRelations();
  for (const field of RELATION_FIELDS) {
    relations[field] = fields[field] ?? [];
  }

  return {
    id,
    file: normalizeRelPath(projectDir, absPath),
    type: first(fields, 'type'),
    status: first(fields, 'status'),
    owners: getOwners(fields),
    relations,
  };
}

function targetFindingLevel(isExplicit: boolean): 'fail' | 'warn' {
  return isExplicit ? 'fail' : 'warn';
}

async function realpathOrNull(filePath: string): Promise<string | null> {
  try {
    return await fs.realpath(filePath);
  } catch {
    return null;
  }
}

async function collectMarkdownFiles(
  projectDir: string,
  targets: string[],
  isExplicit: boolean,
  targetBase: string = projectDir,
): Promise<CollectResult> {
  const canonicalProjectDir = await fs.realpath(projectDir);
  const files = new Set<string>();
  const findings: ArtifactAuditFinding[] = [];
  const visitedDirectories = new Set<string>();

  async function walk(currentPath: string, requestedPath: string, isRootTarget = false): Promise<void> {
    const canonicalPath = await realpathOrNull(currentPath);
    if (!canonicalPath) {
      findings.push({
        level: targetFindingLevel(isExplicit),
        file: requestedPath,
        message: `Requested audit target does not exist: ${requestedPath}`,
      });
      return;
    }

    if (!isInsideProject(canonicalProjectDir, canonicalPath)) {
      findings.push({
        level: targetFindingLevel(isExplicit),
        file: requestedPath,
        message: `Requested audit target is outside the project boundary: ${requestedPath}`,
      });
      return;
    }

    let targetStats;
    try {
      const stats = await fs.lstat(currentPath);
      targetStats = stats.isSymbolicLink() ? await fs.stat(canonicalPath) : stats;
    } catch {
      findings.push({
        level: targetFindingLevel(isExplicit),
        file: requestedPath,
        message: `Requested audit target does not exist: ${requestedPath}`,
      });
      return;
    }

    if (targetStats.isFile()) {
      if (/\.md$/i.test(canonicalPath)) {
        // Always record the canonical path: a cwd reached through a symlink must not
        // leak into artifact.file and break relation matching.
        files.add(canonicalPath);
      }
      return;
    }

    if (!targetStats.isDirectory()) {
      return;
    }

    if (visitedDirectories.has(canonicalPath)) {
      return;
    }
    visitedDirectories.add(canonicalPath);

    const directoryName = path.basename(canonicalPath);
    if (!isRootTarget && DEFAULT_SKIP_DIRS.has(directoryName)) {
      return;
    }

    const entries = await fs.readdir(canonicalPath, { withFileTypes: true });
    entries.sort((a, b) => compareCodePoints(a.name, b.name));

    for (const entry of entries) {
      const entryPath = path.join(canonicalPath, entry.name);
      const entryRequestedPath = path.join(requestedPath, entry.name).replaceAll('\\', '/');
      await walk(entryPath, entryRequestedPath);
    }
  }

  const resolvedProjectDir = path.resolve(projectDir);
  for (const target of targets) {
    // Explicit targets resolve against the caller's cwd (kept for display as written), while
    // default targets resolve against the project root.
    const absTarget = path.resolve(targetBase, target);
    if (!isInsideProject(canonicalProjectDir, absTarget) && !isInsideProject(resolvedProjectDir, absTarget)) {
      findings.push({
        level: targetFindingLevel(isExplicit),
        file: target,
        message: `Requested audit target is outside the project boundary: ${target}`,
      });
      continue;
    }

    if (!await fs.pathExists(absTarget)) {
      if (isExplicit) {
        findings.push({
          level: 'fail',
          file: target,
          message: `Requested audit target does not exist: ${target}`,
        });
      }
      continue;
    }

    await walk(absTarget, target, true);
  }

  return {
    files: [...files].sort(compareCodePoints),
    findings,
  };
}

function relationTargets(artifact: ArtifactRecord): string[] {
  return RELATION_FIELDS.flatMap(field => artifact.relations[field]);
}

function hasIncomingRelation(artifactId: string, artifacts: ArtifactRecord[], fields: RelationField[]): boolean {
  return artifacts.some(artifact =>
    fields.some(field => artifact.relations[field].includes(artifactId)),
  );
}

function auditRecords(
  artifacts: ArtifactRecord[],
  markdownWithoutMetadata: number,
  implicitSpecRefs: Set<string>,
): ArtifactAuditFinding[] {
  const findings: ArtifactAuditFinding[] = [];
  const ids = new Map<string, ArtifactRecord[]>();

  for (const artifact of artifacts) {
    ids.set(artifact.id, [...(ids.get(artifact.id) ?? []), artifact]);
  }

  for (const [id, matches] of ids) {
    if (matches.length > 1) {
      findings.push({
        level: 'fail',
        id,
        message: `Duplicate artifact id is used by ${matches.map(match => match.file).join(', ')}`,
      });
    }
  }

  const knownIds = new Set(ids.keys());
  for (const artifact of artifacts) {
    if (!artifact.type) {
      findings.push({ level: 'warn', file: artifact.file, id: artifact.id, message: 'Missing type.' });
    }
    if (!artifact.status) {
      findings.push({ level: 'warn', file: artifact.file, id: artifact.id, message: 'Missing status.' });
    }
    if (artifact.owners.length === 0) {
      findings.push({ level: 'warn', file: artifact.file, id: artifact.id, message: 'Missing owner/owners.' });
    }

    for (const field of RELATION_FIELDS) {
      for (const targetId of artifact.relations[field]) {
        if (targetId === artifact.id) {
          findings.push({
            level: 'fail',
            file: artifact.file,
            id: artifact.id,
            message: `Self-reference in ${field}.`,
          });
        } else if (field !== 'overrides' && !knownIds.has(targetId)) {
          // APP requirement IDs are declared in spec bullets, not as frontmatter artifacts, so
          // they are not in knownIds; spec check validates override targets instead.
          findings.push({
            level: 'fail',
            file: artifact.file,
            id: artifact.id,
            message: `${field} references unknown artifact "${targetId}".`,
          });
        }
      }
    }

    const type = artifact.type?.toLowerCase();
    const status = artifact.status?.toLowerCase();
    if ((type === 'spec' || type === 'requirement' || type === 'requirements') && relationTargets(artifact).length === 0) {
      findings.push({
        level: 'warn',
        file: artifact.file,
        id: artifact.id,
        message: 'Spec has no explicit dependency/impact links.',
      });
    }
    if (
      (type === 'spec' || type === 'requirement' || type === 'requirements') &&
      !hasIncomingRelation(artifact.id, artifacts, ['implements', 'verifies', 'documents']) &&
      !implicitSpecRefs.has(artifact.file)
    ) {
      findings.push({
        level: 'warn',
        file: artifact.file,
        id: artifact.id,
        message: 'Spec is not referenced by code/tests/docs metadata.',
      });
    }
    if (type === 'adr' && status === 'accepted' && artifact.relations.affects.length === 0) {
      findings.push({
        level: 'warn',
        file: artifact.file,
        id: artifact.id,
        message: 'Accepted ADR has no affects links.',
      });
    }
  }

  const dependencyAdjacency = new Map(artifacts.map(artifact => [artifact.id, artifact.relations.depends_on]));
  for (const cycle of detectDependencyCycles(dependencyAdjacency)) {
    findings.push({
      level: 'fail',
      message: `Dependency cycle: ${cycle.join(' -> ')}`,
    });
  }

  if (markdownWithoutMetadata > 0 && artifacts.length === 0) {
    findings.push({
      level: 'warn',
      message: `${markdownWithoutMetadata} markdown file(s) were found, but none had artifact frontmatter with an id.`,
    });
  }

  return findings;
}

/**
 * Audit artifact frontmatter links and traceability metadata.
 * `cwd` is the caller's working directory: explicit targets resolve against it, while the
 * project root is resolved upward for default targets and config-relative paths.
 */
export async function auditArtifacts(
  cwd: string,
  targets: string[] = [],
  options: { strict?: boolean } = {},
): Promise<ArtifactAuditReport> {
  // Resolve the enclosing project root so running from a subdirectory still audits the project
  // (previously cwd was used directly and a subdirectory run silently audited nothing).
  const projectDir = await resolveSpecProjectRoot(cwd);
  const canonicalProjectDir = await fs.realpath(projectDir);
  // Explicit positional targets are relative to the caller's cwd, canonicalized so a cwd
  // reached through a symlink/junction still resolves inside the project boundary.
  const canonicalCwd = await fs.realpath(cwd);

  // Only real plan artifacts may implicitly reference specs: documentation examples of
  // `## Spec Context` must not suppress orphan-spec warnings for unrelated artifacts.
  const configFindings: ArtifactAuditFinding[] = [];
  const specPaths = await resolveSpecPaths(canonicalProjectDir).catch(err => {
    configFindings.push({
      level: 'fail',
      file: '.ai-factory/config.yaml',
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  });

  const resolvedTargets = [...DEFAULT_TARGETS];
  if (targets.length === 0 && specPaths) {
    const defaultTargetAbs = DEFAULT_TARGETS.map(t => path.resolve(canonicalProjectDir, t));
    const configuredCandidates = [
      specPaths.specsDir,
      specPaths.plansDir,
      specPaths.planPath,
      specPaths.fixPlanPath,
      specPaths.roadmapPath,
    ];
    for (const candidateAbs of configuredCandidates) {
      if (!await fs.pathExists(candidateAbs)) continue;
      const canonicalCandidate = await fs.realpath(candidateAbs).catch(() => candidateAbs);
      if (defaultTargetAbs.some(base => isInsideProject(base, canonicalCandidate))) continue;
      const rel = normalizeRelPath(canonicalProjectDir, canonicalCandidate);
      if (rel && !resolvedTargets.includes(rel)) {
        resolvedTargets.push(rel);
      }
    }
  }
  const effectiveTargets = targets.length > 0 ? targets : resolvedTargets;
  const explicitTargets = targets.length > 0;
  const { files: markdownFiles, findings: collectionFindings } = await collectMarkdownFiles(
    projectDir,
    effectiveTargets,
    explicitTargets,
    explicitTargets ? canonicalCwd : projectDir,
  );
  const artifacts: ArtifactRecord[] = [];
  const implicitSpecRefs = new Set<string>();
  const knownSpecFiles = new Set<string>();
  if (specPaths && await fs.pathExists(specPaths.specsDir)) {
    const discoveredSpecs = await discoverSpecFiles(canonicalProjectDir, specPaths.specsDir).catch(err => {
      logDebug('[FIX] Failed to discover known spec files during artifact audit', {
        specsDir: specPaths.specsDir,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    });
    if (discoveredSpecs) {
      for (const specAbs of discoveredSpecs.contentsByPath.keys()) {
        const rel = normalizeRelPath(canonicalProjectDir, specAbs);
        if (rel) knownSpecFiles.add(rel);
      }
      logDebug('[FIX] Loaded known spec files for plan Spec Context resolution', {
        count: knownSpecFiles.size,
      });
    }
  }
  const frontmatterFindings: ArtifactAuditFinding[] = [];
  let markdownWithoutMetadata = 0;
  const normalizeForCompare = (value: string): string => {
    const resolved = path.resolve(value);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const isPlanLikeFile = (file: string): boolean => {
    if (!specPaths) return false;
    const target = normalizeForCompare(file);
    if (target === normalizeForCompare(specPaths.planPath) || target === normalizeForCompare(specPaths.fixPlanPath)) {
      return true;
    }
    const rel = path.relative(specPaths.plansDir, file);
    return rel !== '' && isPathInside(specPaths.plansDir, file);
  };

  for (const file of markdownFiles) {
    const content = await readTextFile(file);
    if (content === null) {
      // An existing but unreadable artifact must not silently disappear from the audit:
      // dropping it here could turn a broken repository into a PASS.
      frontmatterFindings.push({
        level: 'fail',
        file: normalizeRelPath(canonicalProjectDir, file),
        message: 'Artifact exists but could not be read; it cannot be audited.',
      });
      continue;
    }
    if (content.trim() === '') continue;

    const inspected = inspectFrontmatter(content);
    const fields = inspected.kind === 'valid' ? inspected.fields : null;
    const artifactType = fields ? first(fields, 'type')?.toLowerCase() : undefined;
    if (
      isPlanLikeFile(file) &&
      artifactType !== 'spec' &&
      artifactType !== 'requirement' &&
      artifactType !== 'requirements'
    ) {
      for (const ref of parsePlanSpecContext(content, { knownSpecFiles })) {
        const raw = ref.specFile.replaceAll('\\', '/');
        // Refs are conventionally project-root-relative, but a plan may write them relative to
        // its own directory; register both canonical forms so the orphan check is not fooled by
        // spelling (`./x.md`, `a/../x.md`, `../specs/x.md`).
        implicitSpecRefs.add(path.posix.normalize(raw).replace(/^\.\//, ''));
        implicitSpecRefs.add(normalizeRelPath(canonicalProjectDir, path.resolve(path.dirname(file), raw)));
      }
    }

    if (!fields) {
      if (inspected.kind === 'invalid') {
        frontmatterFindings.push({
          level: 'fail',
          file: normalizeRelPath(canonicalProjectDir, file),
          message: 'Frontmatter is present but is not a valid YAML mapping; the artifact cannot be audited.',
        });
      } else {
        markdownWithoutMetadata += 1;
      }
      continue;
    }

    const artifact = toArtifact(canonicalProjectDir, file, fields);
    if (artifact) {
      artifacts.push(artifact);
    } else {
      markdownWithoutMetadata += 1;
    }
  }

  const findings = [
    ...configFindings,
    ...collectionFindings,
    ...frontmatterFindings,
    ...auditRecords(artifacts, markdownWithoutMetadata, implicitSpecRefs),
  ];
  const failCount = findings.filter(finding => finding.level === 'fail').length;
  const warnCount = findings.filter(finding => finding.level === 'warn').length;
  const shouldFail = options.strict ? failCount + warnCount > 0 : failCount > 0;

  return {
    status: shouldFail ? 'fail' : warnCount > 0 ? 'warn' : 'pass',
    artifacts,
    markdownWithoutMetadata,
    findings,
    exitCode: shouldFail ? 1 : 0,
  };
}
