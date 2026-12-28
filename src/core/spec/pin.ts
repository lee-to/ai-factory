import path from 'path';
import fs from 'fs-extra';
import { readTextFile } from '../../utils/fs.js';
import type {
  MarkdownSection,
  ScopeRow,
  SpecFrontmatter,
  SpecPaths,
  SpecPinCheckIssue,
  SpecPinCheckReport,
  SpecPinEntry,
  SpecPinReport,
  SpecPinSkippedEntry,
  SpecPinWarning,
  SpecPolicy,
} from './types.js';
import {
  assertBoundedPath,
  isInsideProject,
  isSameProjectPath,
  normalizeRelPath,
  stripMdExtension,
} from './paths.js';
import {
  compareCodePoints,
  countMarkerOccurrences,
  extractSectionsOutsideFences,
  findSection,
  scanMarkdownLines,
  stripBomAndNormalizeLf,
} from './markdown.js';
import { computeSpecHash } from './hashing.js';
import { detectDependencyCycles, isOverviewSpecFile, parseSpecFrontmatter, VALID_SPEC_STATUSES } from './frontmatter.js';
import { discoverSpecFiles } from './discovery.js';
import { extractDeclaredSpecIds, findUnpinnedTransitiveDependencies, parseContextFileToIdMap } from './declarations.js';
import { extractSpecTokens, isCapId, isExtId, REQ_LIKE_SPEC_ID_RE } from './ids.js';
import {
  collectActivePlanFiles,
  findPlanLeakLocation,
  findSpecContextSectionLines,
  formatScopeLeakMessage,
  hasChainedSpecContextRef,
  parsePlanSpecContext,
  readPlanAndPhaseTokens,
  readTextFilesMap,
  TASK_HEADING_RE,
} from './plan-scan.js';
import { logDebug } from './log.js';
import { parseAcceptanceCriteriaRows, parseScopeTableRows, findPlanScopeLeaks } from './scope.js';
import { resolveExternalSpecFile } from './external.js';
import { SPEC_HASH_NORMALIZATION_VERSION } from './hashing.js';
import { loadSpecProject } from './project.js';
import { hasUnclosedHtmlComment } from './markdown.js';
import { findSpecContextRefRegion } from './plan-scan.js';
import { describeMissingPlanRef, evaluatePlanRefs } from './plan-pin.js';
import { isSpecContextControlLine, matchSpecContextScopeLine } from './plan-context.js';

function isPlaceholderScopeValue(line: string | undefined): boolean {
  if (!line) return true;
  const idx = line.indexOf(':');
  const val = idx >= 0 ? line.slice(idx + 1).trim() : '';
  return val === '' || val === '—' || val === '-' || /^tbd$/i.test(val);
}

interface PlanSpecContextBlockOptions {
  pinned: SpecPinEntry[];
  existingBody?: string;
  overviewScopeRows?: ScopeRow[];
  inScopeOverviewRows?: ScopeRow[];
  preserveExistingScope?: boolean;
  extraInScopeIds?: string[];
  overriddenGlobals?: Array<{ id: string; files: string[] }>;
}

/**
 * Strip characters that would break a single markdown line when a value is echoed into a plan:
 * delimiters that could become a link, code span, HTML tag/comment, heading, or a new
 * `Version:`/`Status:`/`SHA256:` metadata field.
 */
function sanitizeInline(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/[`[\]()<>:;,]/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
    .trim();
}

function buildPlanSpecContextBlock(options: PlanSpecContextBlockOptions): string {
  const {
    pinned,
    existingBody,
    overviewScopeRows = [],
    inScopeOverviewRows = overviewScopeRows,
    preserveExistingScope = true,
    extraInScopeIds = [],
    overriddenGlobals = [],
  } = options;
  const existingLines = new Map<string, string>();
  if (existingBody) {
    let ignoredScopeLines = 0;
    for (const entry of scanMarkdownLines(existingBody)) {
      const keyMatch = matchSpecContextScopeLine(entry.outside);
      if (entry.inFence) {
        if (keyMatch) ignoredScopeLines += 1;
        continue;
      }
      // Canonical scope lines live before any `###` subsection. Reading fenced examples or
      // preserved notes (and letting the last occurrence win) silently rewrote the pinned scope.
      if (/^ {0,3}#{3,6}\s+/.test(entry.outside)) break;
      if (!keyMatch) continue;
      const key = keyMatch.label.toLowerCase();
      if (existingLines.has(key)) {
        ignoredScopeLines += 1;
        continue;
      }
      existingLines.set(key, `${keyMatch.label}: ${keyMatch.value.trim()}`);
    }
    if (ignoredScopeLines > 0) {
      logDebug('[FIX] Ignored non-canonical scope lines in ## Spec Context', { ignoredScopeLines });
    }
  }

  const mvpInScopeIds: string[] = [];
  const mvpInScopeSeen = new Set<string>();
  for (const row of inScopeOverviewRows) {
    if (row.statusTag !== 'mvp') continue;
    if (row.capId && !mvpInScopeSeen.has(row.capId)) {
      mvpInScopeSeen.add(row.capId);
      mvpInScopeIds.push(row.capId);
    }
    for (const tok of extractSpecTokens(row.linkedReqs)) {
      if (REQ_LIKE_SPEC_ID_RE.test(tok) && !mvpInScopeSeen.has(tok)) {
        mvpInScopeSeen.add(tok);
        mvpInScopeIds.push(tok);
      }
    }
  }
  // When only external specs are pinned, the overview register cannot supply scope:
  // fall back to the [MVP] IDs declared by the pinned specs themselves.
  for (const id of extraInScopeIds) {
    if (mvpInScopeSeen.has(id)) continue;
    mvpInScopeSeen.add(id);
    mvpInScopeIds.push(id);
  }

  const extItems: string[] = [];
  const extSeen = new Set<string>();
  for (const row of inScopeOverviewRows) {
    if (row.statusTag !== 'ext') continue;
    const contract = sanitizeInline(row.extensionContract.replace(/`/g, '').trim());
    if (contract !== row.extensionContract.trim()) {
      logDebug('[FIX] Sanitized extension-contract text before embedding it in ## Spec Context', {
        raw: row.extensionContract.trim(),
        sanitized: contract,
      });
    }
    const hasContract = Boolean(contract && contract !== '—' && contract !== '-' && !/^tbd$/i.test(contract));
    for (const id of extractSpecTokens(row.linkedReqs)) {
      if (!isExtId(id) || extSeen.has(id)) continue;
      extSeen.add(id);
      extItems.push(hasContract ? `${id} (${contract})` : id);
    }
  }
  const backlogIds = [...new Set(overviewScopeRows.filter(r => r.statusTag === 'backlog' && r.capId).map(r => r.capId!))];
  const excludedIds = [...new Set(overviewScopeRows.filter(r => r.statusTag === 'out_of_scope' && r.capId).map(r => r.capId!))];

  const specsList = pinned
    .map(p => {
      // A file name is attacker-controlled repository content: CR/LF or other control characters
      // would inject extra markdown lines (scope lines, headings, fake tasks) into the plan, and a
      // backtick would close the code span early and desynchronize the pin line from the path.
      if (/[\u0000-\u001F\u007F-\u009F]/.test(p.file) || p.file.includes('`')) {
        throw new Error(
          `Spec file path contains control characters or backticks and cannot be pinned safely: ${JSON.stringify(p.file)}`,
        );
      }
      return `- \`${p.file}\` (Version: ${sanitizeInline(p.version)}, Status: ${sanitizeInline(p.status)}, SHA256: ${p.sha256}, Norm: ${SPEC_HASH_NORMALIZATION_VERSION})`;
    })
    .join('\n');

  const existingInScope = existingLines.get('in-scope requirements');
  const existingExt = existingLines.get('extension points reserved');
  const hasCuratedInScope = Boolean(existingInScope && !isPlaceholderScopeValue(existingInScope));
  const hasOverviewRows = overviewScopeRows.length > 0;
  // Without 00-overview.md there is nothing to recompute scope from unless the caller selected
  // specs explicitly and those specs declare [MVP] IDs (`extraInScopeIds`).
  const keepExistingScope = preserveExistingScope || (!hasOverviewRows && extraInScopeIds.length === 0);
  const inScopeLine =
    keepExistingScope && hasCuratedInScope
      ? existingInScope!
      : `In-Scope Requirements: ${mvpInScopeIds.length > 0 ? mvpInScopeIds.join(', ') : '—'}`;
  const extLine =
    keepExistingScope && existingExt && (!isPlaceholderScopeValue(existingExt) || hasCuratedInScope)
      ? existingExt
      : `Extension Points Reserved: ${extItems.length > 0 ? extItems.join(', ') : '—'}`;
  const deferredLine = hasOverviewRows
    ? `Deferred (Backlog): ${backlogIds.length > 0 ? backlogIds.join(', ') : '—'}`
    : existingLines.get('deferred (backlog)') ?? 'Deferred (Backlog): —';
  const excludedLine = hasOverviewRows
    ? `Excluded (Out of Scope): ${excludedIds.length > 0 ? excludedIds.join(', ') : '—'}`
    : existingLines.get('excluded (out of scope)') ?? 'Excluded (Out of Scope): —';
  // Global requirements stay in scope, but the plan must show which ones the pinned
  // contexts override so the reader sees both rules and their relationship.
  const overriddenLine = overriddenGlobals.length > 0
    ? `Overridden Global Requirements: ${overriddenGlobals
        .map(o => `${sanitizeInline(o.id)} (${o.files.map(f => sanitizeInline(path.basename(f))).join(', ')})`)
        .join(', ')}`
    : null;

  return [
    '## Spec Context',
    'Specs:',
    specsList,
    inScopeLine,
    extLine,
    deferredLine,
    excludedLine,
    ...(overriddenLine ? [overriddenLine] : []),
  ].join('\n');
}

async function resolvePlanEntrypoint(
  canonicalRoot: string,
  planTarget: string,
  paths: Pick<SpecPaths, 'specsDir' | 'planPath' | 'fixPlanPath' | 'plansDir'>,
): Promise<string> {
  let planAbs = await assertBoundedPath(canonicalRoot, planTarget, 'plan');
  if (!await fs.pathExists(planAbs)) {
    throw new Error(`Plan file not found: ${planTarget}`);
  }
  const planStat = await fs.stat(planAbs);
  if (planStat.isDirectory()) {
    planAbs = path.join(planAbs, 'index.md');
    if (!await fs.pathExists(planAbs)) {
      throw new Error(`Ultra plan entrypoint index.md not found in "${planTarget}".`);
    }
    planAbs = await fs.realpath(planAbs);
    if (!isInsideProject(canonicalRoot, planAbs)) {
      throw new Error(`Plan entrypoint "${planTarget}" escapes project directory.`);
    }
  } else if (!planStat.isFile()) {
    throw new Error(`Plan target "${planTarget}" is not a markdown plan file.`);
  }
  // Specs are read-only contracts for pinning: never write ## Spec Context into them.
  if (isInsideProject(paths.specsDir, planAbs)) {
    throw new Error(
      `Refusing to pin into the specification directory: "${normalizeRelPath(canonicalRoot, planAbs)}" is a spec path. Target a plan file instead.`,
    );
  }
  const planRel = normalizeRelPath(canonicalRoot, planAbs);
  if (path.extname(planAbs).toLowerCase() !== '.md') {
    throw new Error(
      `Refusing to target non-markdown file "${planRel}" as a plan entrypoint; target a .md plan file under configured plan paths.`,
    );
  }
  // In-project symlinks are allowed only when their canonical target is itself a configured
  // plan location. Raw-path membership alone would let `plans/shortcut.md -> ../../README.md`
  // (or a phase file) authorize writes to an arbitrary project file.
  const isRootPlan = isSameProjectPath(planAbs, paths.planPath);
  const isFixPlan = isSameProjectPath(planAbs, paths.fixPlanPath);
  const inPlansByCanonical = isInsideProject(paths.plansDir, planAbs);
  const isConfiguredPlanPath = isRootPlan || isFixPlan || inPlansByCanonical;
  if (!isConfiguredPlanPath) {
    throw new Error(
      `Refusing to target "${planRel}": expected ${normalizeRelPath(canonicalRoot, paths.planPath)}, ${normalizeRelPath(canonicalRoot, paths.fixPlanPath)}, or a plan inside ${normalizeRelPath(canonicalRoot, paths.plansDir)}.`,
    );
  }
  if (!isRootPlan && !isFixPlan) {
    // Shape checks must use the canonical path: a depth-1 alias must not smuggle in a phase file.
    const relFromPlans = path.relative(paths.plansDir, planAbs).split(/[\\/]/).filter(Boolean);
    if (relFromPlans.length > 1) {
      const validUltraChild =
        relFromPlans.length === 2 &&
        relFromPlans[1].toLowerCase() === 'index.md';
      if (!validUltraChild) {
        throw new Error(
          `Refusing to target nested plan file "${planRel}": target the ultra bundle directory or its index.md entrypoint instead.`,
        );
      }
      const entryContent = await readTextFile(planAbs);
      if (!entryContent || countMarkerOccurrences(entryContent, '<!-- aif:plan-mode:ultra -->') !== 1) {
        throw new Error(
          `Refusing to target "${planRel}": ultra bundle index.md must contain <!-- aif:plan-mode:ultra --> exactly once.`,
        );
      }
    }
  }
  return planAbs;
}

/**
 * Validate the selected specs and turn them into pin entries.
 * Draft specs are refused under `workflow.spec_policy: required`; a spec without a valid
 * frontmatter status is an error, while a missing version only warns and pins `1.0.0`.
 */
function buildPinnedSpecEntries(
  orderedRels: string[],
  specs: ReadonlyMap<string, { fm: SpecFrontmatter | null; content: string }>,
  specPolicy: SpecPolicy,
): { pinned: SpecPinEntry[]; warnings: SpecPinWarning[] } {
  const warnings: SpecPinWarning[] = [];
  const draftRels = orderedRels.filter(rel => specs.get(rel)?.fm?.status?.toLowerCase() === 'draft');
  if (specPolicy === 'required' && draftRels.length > 0) {
    throw new Error(
      `Refusing to pin draft spec(s) under workflow.spec_policy: required: ${draftRels.join(', ')}. Accept them via /aif-roadmap ultra or change workflow.spec_policy.`,
    );
  }
  const pinned: SpecPinEntry[] = orderedRels.map(rel => {
    const entry = specs.get(rel)!;
    const rawStatus = entry.fm?.status?.trim();
    if (!rawStatus || !VALID_SPEC_STATUSES.has(rawStatus.toLowerCase())) {
      throw new Error(
        `Spec "${rel}" is missing a valid frontmatter status (expected: draft, accepted, or superseded). Run "ai-factory spec check" first.`,
      );
    }
    const rawVersion = entry.fm?.version?.trim();
    if (!rawVersion) {
      logDebug('Spec missing frontmatter version during pin', { file: rel });
      warnings.push({
        code: 'spec-pin-missing-version',
        file: rel,
        message: `Spec "${rel}" is missing frontmatter version; pinned fallback "1.0.0".`,
      });
    }
    return {
      file: rel,
      id: entry.fm?.id,
      version: rawVersion || '1.0.0',
      status: rawStatus.toLowerCase(),
      sha256: computeSpecHash(entry.content),
    };
  });
  if (pinned.length === 0) {
    throw new Error('No active non-superseded specification files were selected to pin.');
  }
  return { pinned, warnings };
}

/**
 * Deterministically generate or update a plan's `## Spec Context` block with current versions,
 * statuses, and normalized SHA-256 digests (following transitive `depends_on`).
 */
/**
 * A bullet that carries a `.md` spec reference with optional pin metadata. Shared by the pin
 * writer (preservation) and `pin --check` (unverified-line reporting) so both classify alike.
 */
function isPinLikeSpecContextLine(line: string): boolean {
  return (
    /^\s*[-*+]\s+`[^`]+\.md`/i.test(line) ||
    /^\s*[-*+]\s+[^\s`]+\.md\s*(?:\([^)]*\))?\s*$/i.test(line)
  );
}

export async function pinPlanSpecContext(
  projectDir: string,
  planTarget: string,
  options: {
    specs?: string[];
    contexts?: string[];
    specsDirOverride?: string;
    dryRun?: boolean;
    prune?: boolean;
  } = {},
): Promise<SpecPinReport> {
  const model = await loadSpecProject(projectDir, options.specsDirOverride, {
    assertReadableCaller: 'pinPlanSpecContext',
  });
  const { canonicalRoot, paths } = model;

  const planAbs = await resolvePlanEntrypoint(canonicalRoot, planTarget, paths);

  const planContent = await readTextFile(planAbs);
  if (planContent === null) {
    throw new Error(`Unable to read plan file: ${planTarget}`);
  }
  // readTextFile decodes as UTF-8 with replacement: a Latin-1/UTF-16 plan would be silently
  // rewritten as mojibake by pin. Refuse instead of corrupting the file.
  if (planContent.includes('\u0000') || planContent.includes('\uFFFD')) {
    throw new Error(
      `Plan "${planTarget}" is not valid UTF-8 text (NUL or replacement characters found); re-encode it as UTF-8 before pinning.`,
    );
  }
  if (hasUnclosedHtmlComment(planContent)) {
    // A write on ambiguous markdown can corrupt the plan; the scanners can see through the
    // comment for safety, but pinning must not rewrite around a malformed block.
    logDebug('[FIX] Refusing to pin a plan with an unclosed HTML comment', { planTarget });
    throw new Error(
      `Plan "${planTarget}" contains an unclosed HTML comment ("<!--" without "-->"); close it before pinning.`,
    );
  }
  // Snapshot taken with the read; re-checked right before rename to narrow the write race.
  const planStatAtRead = await fs.stat(planAbs);

  const knownSpecRels = model.files.map(record => record.rel);
  const specContextSectionLines = findSpecContextSectionLines(planContent);
  if (specContextSectionLines.length > 1) {
    throw new Error(
      `Plan "${planTarget}" contains ${specContextSectionLines.length} ## Spec Context sections (lines ${specContextSectionLines.join(', ')}); merge them into one before pinning.`,
    );
  }
  const existingRefs = parsePlanSpecContext(planContent, { knownSpecFiles: knownSpecRels });
  const hasExplicitSpecs = Boolean(options.specs && options.specs.length > 0);
  const hasExplicitContexts = Boolean(options.contexts && options.contexts.length > 0);
  if (!model.overview && !hasExplicitSpecs && !(hasExplicitContexts && model.discovered.contextPaths.length > 0) && existingRefs.length === 0) {
    throw new Error(`No active modular specifications found in "${normalizeRelPath(canonicalRoot, paths.specsDir)}".`);
  }

  const specByRel = new Map<string, { abs: string; canonicalAbs: string; content: string; fm: SpecFrontmatter | null }>();
  const specRelByCanonical = new Map<string, string>();
  const specById = new Map<string, Map<string, string>>();
  const indexedDirs = new Set<string>([paths.specsDir]);
  const escapedSiblingsByDir = new Map<string, string[]>();

  const registerSpecEntry = (
    rel: string,
    abs: string,
    canonicalAbs: string,
    content: string,
    fm: SpecFrontmatter | null,
  ): void => {
    if (!specByRel.has(rel)) {
      specByRel.set(rel, { abs, canonicalAbs, content, fm });
    }
    if (!specRelByCanonical.has(canonicalAbs) || abs === canonicalAbs) {
      specRelByCanonical.set(canonicalAbs, rel);
    }
    if (fm?.id) {
      const owners = specById.get(fm.id) ?? new Map<string, string>();
      if (!owners.has(canonicalAbs)) owners.set(canonicalAbs, rel);
      specById.set(fm.id, owners);
    }
  };

  for (const record of model.files) {
    registerSpecEntry(record.rel, record.abs, record.canonicalAbs, record.content, record.frontmatter);
  }

  const selectedRels = new Set<string>();
  const addWithDeps = (rel: string): void => {
    const queue = [rel.replace(/^\.\//, '')];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (selectedRels.has(cur)) continue;
      const entry = specByRel.get(cur);
      if (!entry || entry.fm?.status?.toLowerCase() === 'superseded') continue;
      const canonicalRel = specRelByCanonical.get(entry.canonicalAbs) ?? cur;
      if (selectedRels.has(canonicalRel)) continue;
      selectedRels.add(canonicalRel);
      for (const depId of entry.fm?.depends_on ?? []) {
        const depOwners = specById.get(depId);
        if (!depOwners || depOwners.size === 0) {
          const escapedInDir = escapedSiblingsByDir.get(path.dirname(entry.canonicalAbs));
          if (escapedInDir && escapedInDir.length > 0) {
            throw new Error(
              `Spec dependency "${depId}" for "${cur}" could not be resolved safely because "${escapedInDir[0]}" resolves via symlink outside project directory.`,
            );
          }
          throw new Error(
            `Spec dependency "${depId}" declared in "${cur}" was not found among active specifications.`,
          );
        }
        if (depOwners.size > 1) {
          throw new Error(
            `Spec dependency "${depId}" declared in "${cur}" is ambiguous: ${[...depOwners.values()].sort(compareCodePoints).join(', ')}.`,
          );
        }
        const depRel = [...depOwners.values()][0];
        const depEntry = specByRel.get(depRel);
        if (depEntry?.fm?.status?.toLowerCase() === 'superseded') {
          throw new Error(
            `Active spec "${cur}" depends_on superseded spec "${depId}".`,
          );
        }
        if (!selectedRels.has(depRel)) {
          queue.push(depRel);
        }
      }
    }
  };

  if (options.specs && options.specs.length > 0 && options.contexts && options.contexts.length > 0) {
    throw new Error('Cannot combine --specs and --context; specify one selector.');
  }

  const hasExplicitSelector = Boolean(
    (options.specs && options.specs.length > 0) ||
    (options.contexts && options.contexts.length > 0),
  );
  let hasScopedSelection = hasExplicitSelector;

  const overviewRel = model.overview?.rel;
  const rawOverviewEntry = overviewRel ? specByRel.get(overviewRel) : undefined;
  const overviewEntry =
    rawOverviewEntry && rawOverviewEntry.fm?.status?.toLowerCase() !== 'superseded'
      ? rawOverviewEntry
      : undefined;
  if (rawOverviewEntry && !overviewEntry) {
    logDebug('Ignoring superseded 00-overview.md scope rows in pinPlanSpecContext', { overviewRel });
  }
  const overviewSections = overviewEntry ? extractSectionsOutsideFences(overviewEntry.content) : [];
  const contextFileToId = parseContextFileToIdMap(overviewSections);

  const registerExplicitSpecFile = async (explicit: string, requireActive: boolean): Promise<string | null> => {
    const resolved = await resolveExternalSpecFile(canonicalRoot, explicit);
    if (!resolved.ok) {
      switch (resolved.reason) {
        case 'outside-project':
          throw new Error(`Configured spec path "${explicit}" escapes project directory "${canonicalRoot}".`);
        case 'symlink-escape':
          throw new Error(`Spec path "${explicit}" resolves via symlink outside project directory.`);
        case 'broken-symlink':
          throw new Error(`Spec path "${explicit}" resolves via broken or escaping symlink.`);
        case 'not-found':
          if (requireActive) throw new Error(`Spec file not found: ${explicit}`);
          return null;
        case 'not-file':
          if (requireActive) throw new Error(`Spec path is not a file: ${explicit}`);
          return null;
        case 'unreadable':
          if (requireActive) throw new Error(`Unable to read spec file: ${explicit}`);
          return null;
        case 'inactive-spec':
          if (requireActive) {
            throw new Error(`Spec file "${explicit}" is not an active modular spec (requires <!-- aif:spec-mode:modular --> and type: spec frontmatter).`);
          }
          return null;
      }
    }
    const rel = specRelByCanonical.get(resolved.canonicalFile) ?? normalizeRelPath(canonicalRoot, resolved.canonicalFile);
    registerSpecEntry(rel, resolved.canonicalFile, resolved.canonicalFile, resolved.content, resolved.frontmatter);

    const externalDir = path.dirname(resolved.canonicalFile);
    if (!indexedDirs.has(externalDir)) {
      indexedDirs.add(externalDir);
      const siblingDiscovered = await discoverSpecFiles(canonicalRoot, externalDir);
      if (siblingDiscovered.escapedFiles.length > 0) {
        const escapedRels = siblingDiscovered.escapedFiles.map(f => normalizeRelPath(canonicalRoot, f));
        escapedSiblingsByDir.set(externalDir, escapedRels);
        logDebug('Detected escaping sibling symlink(s) in external spec directory', {
          externalDir: normalizeRelPath(canonicalRoot, externalDir),
          escapedFiles: escapedRels,
        });
      }
      const siblingSpecs = [
        ...(siblingDiscovered.overviewPath ? [siblingDiscovered.overviewPath] : []),
        ...siblingDiscovered.contextPaths,
      ];
      for (const siblingAbs of siblingSpecs) {
        const siblingCanonical = await fs.realpath(siblingAbs);
        if (specRelByCanonical.has(siblingCanonical)) continue;
        const siblingContent = await readTextFile(siblingCanonical);
        if (siblingContent === null) continue;
        const siblingRel = normalizeRelPath(canonicalRoot, siblingAbs);
        registerSpecEntry(siblingRel, siblingAbs, siblingCanonical, siblingContent, parseSpecFrontmatter(siblingContent));
      }
    }
    return rel;
  };

  const skipped: SpecPinSkippedEntry[] = [];
  if (options.specs && options.specs.length > 0) {
    for (const explicit of options.specs) {
      const rel = await registerExplicitSpecFile(explicit, true);
      if (!rel) continue;
      const selectedEntry = specByRel.get(rel);
      if (selectedEntry?.fm?.status?.toLowerCase() === 'superseded') {
        logDebug('Skipping superseded spec in --specs', { file: rel });
        skipped.push({ file: rel, reason: 'superseded' });
        continue;
      }
      addWithDeps(rel);
    }
  } else if (options.contexts && options.contexts.length > 0) {
    if (model.overview) {
      const overviewPathRel = model.overview.rel;
      const overviewMeta = specByRel.get(overviewPathRel);
      if (overviewMeta?.fm?.status?.toLowerCase() !== 'superseded') {
        addWithDeps(overviewPathRel);
      }
    }
    for (const ctxFilter of options.contexts) {
      const needle = ctxFilter.trim().toLowerCase();
      let matched = false;
      for (const [rel, entry] of specByRel) {
        if (entry.fm?.status?.toLowerCase() === 'superseded') continue;
        const base = path.basename(rel).toLowerCase();
        const slug = stripMdExtension(path.basename(rel)).replace(/^\d+-/, '').toLowerCase();
        const mappedId = contextFileToId.get(base);
        if (
          slug === needle ||
          entry.fm?.id?.toLowerCase() === needle ||
          rel.toLowerCase() === needle ||
          mappedId === needle
        ) {
          addWithDeps(rel);
          matched = true;
        }
      }
      if (!matched) {
        throw new Error(`Context "${ctxFilter}" not found in active specifications.`);
      }
    }
  } else {
    if (existingRefs.length > 0) {
      for (const ref of existingRefs) {
        const norm = ref.specFile.replace(/^\.\//, '');
        let resolvedRel: string | null = specByRel.has(norm) ? norm : null;
        if (!resolvedRel) {
          resolvedRel = await registerExplicitSpecFile(norm, false);
        }
        const entry = resolvedRel ? specByRel.get(resolvedRel) : undefined;
        if (resolvedRel && entry) {
          if (entry.fm?.status?.toLowerCase() === 'superseded') {
            logDebug('Skipping superseded spec during ## Spec Context refresh', { file: norm });
            skipped.push({ file: norm, reason: 'superseded' });
          } else {
            addWithDeps(resolvedRel);
          }
        } else {
          logDebug('Skipping missing or inactive spec during ## Spec Context refresh', { file: norm });
          skipped.push({ file: norm, reason: 'missing-or-inactive' });
        }
      }
      if (selectedRels.size === 0) {
        throw new Error(
          'All specification references in ## Spec Context are missing, inactive, or superseded; pass --specs or --context to re-select.',
        );
      }
      if (skipped.length > 0 && !options.prune) {
        throw new Error(
          `Refusing to drop ${skipped.length} spec reference(s) from ## Spec Context (${skipped.map(s => `${s.file}: ${s.reason}`).join(', ')}). Re-run with --prune to remove them, or restore the referenced specs.`,
        );
      }
      hasScopedSelection = true;
    } else {
      for (const [rel, entry] of specByRel) {
        if (entry.fm?.status?.toLowerCase() !== 'superseded') {
          addWithDeps(rel);
        }
      }
    }
  }

  // An explicit --specs/--context selector replaces the existing reference list. Guard it like the
  // flagless refresh path: never drop previously pinned references without --prune.
  if (hasExplicitSelector && existingRefs.length > 0) {
    const existingRels = new Set<string>();
    for (const ref of existingRefs) {
      const norm = ref.specFile.replace(/^\.\//, '');
      const entry = specByRel.get(norm);
      existingRels.add(entry ? (specRelByCanonical.get(entry.canonicalAbs) ?? norm) : norm);
    }
    const dropped = [...existingRels].filter(rel => !selectedRels.has(rel));
    if (dropped.length > 0) {
      if (!options.prune) {
        throw new Error(
          `Refusing to drop ${dropped.length} spec reference(s) from ## Spec Context (${dropped.join(', ')}). Re-run with --prune to remove them, or include them in the selection.`,
        );
      }
      for (const rel of dropped) {
        if (!skipped.some(s => s.file === rel)) {
          skipped.push({ file: rel, reason: 'unselected' });
        }
      }
    }
  }

  const selectedGraph = new Map<string, string[]>();
  for (const rel of selectedRels) {
    const entry = specByRel.get(rel);
    if (entry?.fm?.id) {
      selectedGraph.set(entry.fm.id, entry.fm.depends_on);
    }
  }
  const cycles = detectDependencyCycles(selectedGraph);
  if (cycles.length > 0) {
    throw new Error(`Specification dependency cycle detected: ${cycles[0].join(' -> ')}.`);
  }

  const orderedRels = [...selectedRels].sort((a, b) => {
    const rank = (rel: string): number => (isOverviewSpecFile(rel) ? 0 : 1);
    return rank(a) - rank(b) || compareCodePoints(a, b);
  });

  const { pinned, warnings } = buildPinnedSpecEntries(orderedRels, specByRel, paths.specPolicy);

  const includeOverviewScope = Boolean(overviewEntry && overviewRel && selectedRels.has(overviewRel));
  const allOverviewScopeRows = overviewEntry
    ? parseScopeTableRows(
        findSection(overviewSections, 'scope-register', /Master Scope Register/i),
        true,
      ).rows
    : [];
  const overviewScopeRows = includeOverviewScope ? allOverviewScopeRows : [];

  // With no pinned overview there are no scope rows to derive In-Scope from; collect the
  // [MVP] IDs declared by the pinned specs so an external-only pin still lists its scope.
  const externalInScopeIds: string[] = [];
  if (!includeOverviewScope) {
    const seenInScope = new Set<string>();
    for (const pinnedEntry of pinned) {
      if (isOverviewSpecFile(pinnedEntry.file)) continue;
      const content = specByRel.get(pinnedEntry.file)?.content;
      if (!content) continue;
      for (const scanned of scanMarkdownLines(content)) {
        if (scanned.inFence) continue;
        const mvpIndex = scanned.outside.indexOf('[MVP]');
        if (mvpIndex < 0) continue;
        const backlogIndex = scanned.outside.search(/\[Backlog/);
        if (backlogIndex >= 0 && backlogIndex < mvpIndex) continue;
        for (const token of extractSpecTokens(scanned.outside)) {
          if (
            seenInScope.has(token) ||
            (!isCapId(token) && !REQ_LIKE_SPEC_ID_RE.test(token))
          ) {
            continue;
          }
          seenInScope.add(token);
          externalInScopeIds.push(token);
        }
      }
    }
  }

  const parsedSectionsByRel = new Map<string, MarkdownSection[]>();
  const getParsedSections = (rel: string, content: string): MarkdownSection[] => {
    let sections = parsedSectionsByRel.get(rel);
    if (!sections) {
      sections = extractSectionsOutsideFences(content);
      parsedSectionsByRel.set(rel, sections);
    }
    return sections;
  };

  let inScopeOverviewRows = overviewScopeRows;
  const pinnedContextEntries = pinned.filter(p => !isOverviewSpecFile(p.file));
  if (hasScopedSelection && pinnedContextEntries.length > 0 && overviewScopeRows.length > 0) {
    const allowedContextNames = new Set<string>();
    const allowedSpecTokens = new Set<string>();

    for (const pinnedEntry of pinnedContextEntries) {
      const base = path.basename(pinnedEntry.file).toLowerCase();
      const slug = stripMdExtension(path.basename(pinnedEntry.file)).replace(/^\d+-/, '').toLowerCase();
      if (slug) allowedContextNames.add(slug);
      const mappedId = contextFileToId.get(base);
      if (mappedId) allowedContextNames.add(mappedId);
      const fmId = specByRel.get(pinnedEntry.file)?.fm?.id?.replace(/^spec-/i, '').toLowerCase();
      if (fmId) {
        allowedContextNames.add(fmId);
        logDebug('[FIX] Registered frontmatter id for scoped overview row filtering', {
          file: pinnedEntry.file,
          fmId,
        });
      }

      const content = specByRel.get(pinnedEntry.file)?.content;
      if (!content) continue;
      for (const id of extractDeclaredSpecIds(content, false)) {
        allowedSpecTokens.add(id);
      }
      const extSection = findSection(getParsedSections(pinnedEntry.file, content), 'extensions', /Layer 3\s*[—–-]\s*Extensions/i);
      for (const row of parseScopeTableRows(extSection, false).rows) {
        if (row.capId) allowedSpecTokens.add(row.capId);
      }
    }

    inScopeOverviewRows = overviewScopeRows.filter(row => {
      if (row.capId && allowedSpecTokens.has(row.capId)) return true;
      if (extractSpecTokens(row.linkedReqs).some(tok => allowedSpecTokens.has(tok))) return true;
      if (row.contextName && allowedContextNames.has(row.contextName.toLowerCase())) return true;
      return false;
    });
  }

  const hadBom = planContent.startsWith('\uFEFF');
  const crlfCount = planContent.split('\r\n').length - 1;
  const lfCount = planContent.split('\n').length - 1 - crlfCount;
  const lineEnding = crlfCount > lfCount ? '\r\n' : '\n';
  const lfPlan = stripBomAndNormalizeLf(planContent);
  const lines = lfPlan.split('\n');
  const scannedLines = scanMarkdownLines(lfPlan);

  const specCtxStartLine = scannedLines.findIndex(
    entry => !entry.inFence && /^ {0,3}##\s+Spec Context(?:\s|$|[:：])/i.test(entry.outside),
  );
  if (specCtxStartLine < 0) {
    // An unclosed HTML comment hides an existing section from the scanner. Appending a second
    // one on every run would silently corrupt the plan, so fail closed instead.
    const hiddenSpecContext = scannedLines.find(
      entry =>
        !entry.inFence &&
        /^ {0,3}##\s+Spec Context(?:\s|$|[:：])/i.test(entry.line) &&
        !/^ {0,3}##\s+Spec Context(?:\s|$|[:：])/i.test(entry.outside),
    );
    if (hiddenSpecContext) {
      logDebug('[FIX] Refusing to pin ## Spec Context hidden by an HTML comment', {
        line: hiddenSpecContext.lineNo,
        startsInHtmlComment: Boolean(hiddenSpecContext.startsInHtmlComment),
      });
      const reason = hiddenSpecContext.startsInHtmlComment
        ? 'inside a multi-line HTML comment block'
        : 'commented out on this line';
      throw new Error(
        `Found "## Spec Context" at line ${hiddenSpecContext.lineNo} only ${reason}; remove or close the comment before pinning.`,
      );
    }
  }
  let specCtxEndLine = -1;
  let existingSpecBody: string | undefined;
  let specContextRewriteNote: string | undefined;
  const preservedSpecContextLines: string[] = [];
  if (specCtxStartLine >= 0) {
    // A level-1 or level-2 heading closes the section; `###` subsections stay inside it.
    specCtxEndLine = scannedLines.findIndex(
      entry => entry.lineNo - 1 > specCtxStartLine && !entry.inFence && /^ {0,3}#{1,2}\s+/.test(entry.outside),
    );
    if (specCtxEndLine < 0) specCtxEndLine = lines.length;
    existingSpecBody = lines.slice(specCtxStartLine + 1, specCtxEndLine).join('\n');

    // Regenerated control lines: blank separators, the `Specs:` label and the scope lines.
    // They are canonical only before the first `###` subsection; later copies are user content.
    const isRegeneratedControlLine = (line: string): boolean => {
      const trimmed = line.trim();
      if (trimmed === '') return true;
      if (/^Specs:\s*$/i.test(trimmed)) return true;
      return isSpecContextControlLine(trimmed);
    };
    // Parsed references are regenerated canonically; keeping their raw line too would duplicate
    // them. Cover both the backticked form and the lenient no-backtick fallback from plan-scan.
    let normalizedPinLines = 0;
    const refRegion = findSpecContextRefRegion(scannedLines, specCtxStartLine);
    const parsedRefFiles = new Set(existingRefs.map(ref => ref.specFile));
    const subsectionStartLine = scannedLines.findIndex(
      (entry, idx) =>
        idx > specCtxStartLine &&
        idx < specCtxEndLine &&
        !entry.inFence &&
        /^ {0,3}#{3,6}\s+/.test(entry.outside),
    );
    for (let i = specCtxStartLine + 1; i < specCtxEndLine; i += 1) {
      const line = lines[i];
      const scanned = scannedLines[i];
      // Fenced content and non-canonical prose (tasks, notes, subsections) must survive a
      // pin refresh: only the canonical pin/scope lines are regenerated.
      if (scanned?.inFence) {
        preservedSpecContextLines.push(line);
        continue;
      }
      // Lines that are entirely HTML comment content are preserved as a unit: dropping the
      // pin-shaped lines inside a commented-out block would corrupt the comment.
      if (scanned && scanned.outside.trim() === '' && line.trim() !== '') {
        preservedSpecContextLines.push(line);
        continue;
      }
      const inSubsection = subsectionStartLine >= 0 && i >= subsectionStartLine;
      if (!inSubsection && isRegeneratedControlLine(line)) continue;
      const inRefRegion = refRegion !== null && i >= refRegion.start && i < refRegion.end;
      // Only lines whose file references were actually parsed are regenerated canonically.
      // Anything else that merely looks like a pin (a pin above the `Specs:` label, a note with
      // `(Version: …)`, a duplicated label's tail) must survive: dropping it lost spec
      // references silently while `--check` still passed.
      // Backticked refs are matched as whole code spans: a spec path may contain spaces or
      // punctuation, and whitespace-splitting made the canonical line look unparsed, so every
      // re-pin appended a duplicate. Bare `.md` tokens outside backticks still count.
      const backtickedFiles = [...line.matchAll(/`([^`]+\.md)`/gi)].map(m => m[1].replaceAll('\\', '/'));
      const bareFiles = [...line.replace(/`[^`]+\.md`/gi, ' ').matchAll(/[^\s`()<>]+\.md/gi)]
        .map(m => m[0].replaceAll('\\', '/'));
      const candidateFiles = [...backtickedFiles, ...bareFiles];
      const allCandidatesParsed =
        candidateFiles.length > 0 && candidateFiles.every(file => parsedRefFiles.has(file));
      if (!inSubsection && isPinLikeSpecContextLine(line) && inRefRegion && allCandidatesParsed) {
        // Only a line that differs from the canonical rendering is a rewrite: an idempotent
        // re-pin must not warn that content was "rewritten".
        const canonicalPin = pinned.find(p => line.trim().startsWith(`- \`${p.file}\``));
        const canonicalRendering = canonicalPin
          ? `- \`${canonicalPin.file}\` (Version: ${sanitizeInline(canonicalPin.version)}, Status: ${sanitizeInline(canonicalPin.status)}, SHA256: ${canonicalPin.sha256}, Norm: ${SPEC_HASH_NORMALIZATION_VERSION})`
          : undefined;
        if (line.trim() !== canonicalRendering) {
          normalizedPinLines += 1;
        } else if (canonicalPin) {
          logDebug('[FIX] Preserved idempotent canonical pin line during refresh', { file: canonicalPin.file });
        }
        continue;
      }
      if (!inSubsection && isPinLikeSpecContextLine(line) && inRefRegion && !allCandidatesParsed) {
        // If the bullet begins with a parsed pin and ends with non-pin prose (e.g. `- see notes.md`),
        // drop only the pinned prefix so the trailing note survives without duplicating the pin.
        const leadingPin = line.match(/^(\s*[-*+]\s+`([^`]+\.md)`(?:\s*\([^)]*\))?)(.*)$/i);
        if (
          leadingPin &&
          parsedRefFiles.has(leadingPin[2].replaceAll('\\', '/')) &&
          !hasChainedSpecContextRef(leadingPin[3])
        ) {
          const trailingNote = leadingPin[3].replace(/^[\s\-–—:]+/, '').trim();
          if (trailingNote) {
            preservedSpecContextLines.push(`- ${trailingNote}`);
          }
          logDebug('[FIX] Stripped already-pinned prefix while preserving trailing note', {
            file: leadingPin[2],
          });
          normalizedPinLines += 1;
          continue;
        }
      }
      if (!inSubsection && isPinLikeSpecContextLine(line)) {
        logDebug('[FIX] Preserving pin-like Spec Context line that was not parsed as a reference', {
          line: line.trim(),
        });
      }
      preservedSpecContextLines.push(line);
    }
    while (preservedSpecContextLines.length > 0 && preservedSpecContextLines[0].trim() === '') {
      preservedSpecContextLines.shift();
    }
    while (
      preservedSpecContextLines.length > 0 &&
      preservedSpecContextLines[preservedSpecContextLines.length - 1].trim() === ''
    ) {
      preservedSpecContextLines.pop();
    }

    // The rewrite warning is gated on the final `updated` flag below: preserved lines that
    // reproduce the file byte-for-byte (idempotent re-pin) are not a rewrite.
    if (preservedSpecContextLines.length > 0 || normalizedPinLines > 0) {
      const preservedNote = preservedSpecContextLines.length > 0
        ? `${preservedSpecContextLines.length} non-canonical line(s) preserved after it: ${preservedSpecContextLines.slice(0, 3).join(' | ')}${preservedSpecContextLines.length > 3 ? ' …' : ''}`
        : '';
      const normalizedNote = normalizedPinLines > 0
        ? `${normalizedPinLines} pin-like line(s) rewritten canonically`
        : '';
      specContextRewriteNote = `Existing ## Spec Context content was rewritten; ${[preservedNote, normalizedNote].filter(Boolean).join('; ')}`;
    }
  }

  const overriddenFilesById = new Map<string, string[]>();
  for (const rel of orderedRels) {
    if (isOverviewSpecFile(rel)) continue;
    for (const id of specByRel.get(rel)?.fm?.overrides ?? []) {
      const files = overriddenFilesById.get(id) ?? [];
      if (!files.includes(rel)) files.push(rel);
      overriddenFilesById.set(id, files);
    }
  }
  // One entry per overridden global, listing every overriding context (not just the first):
  // de-duplicating by ID hid the second file that removes the requirement.
  const overriddenGlobals = [...overriddenFilesById].map(([id, files]) => ({ id, files }));

  const canonicalSpecContextBlock = buildPlanSpecContextBlock({
    pinned,
    existingBody: existingSpecBody,
    overviewScopeRows,
    inScopeOverviewRows,
    preserveExistingScope: !hasExplicitSelector,
    extraInScopeIds: externalInScopeIds,
    overriddenGlobals,
  });
  const specContextBlock = preservedSpecContextLines.length > 0
    ? `${canonicalSpecContextBlock}\n\n${preservedSpecContextLines.join('\n')}`
    : canonicalSpecContextBlock;
  logDebug('Generated ## Spec Context block', {
    hasExplicitSelector,
    hasScopedSelection,
    preserveExistingScope: !hasExplicitSelector,
    hasOverviewRows: overviewScopeRows.length > 0,
    pinnedCount: pinned.length,
  });

  let nextLf: string;
  if (specCtxStartLine >= 0) {
    const beforeLines = lines.slice(0, specCtxStartLine);
    const afterLines = lines.slice(specCtxEndLine);
    const beforeText = beforeLines.length > 0 ? `${beforeLines.join('\n')}\n` : '';
    const afterText = afterLines.join('\n').replace(/^\n+/, '');
    const trailingSep = afterText.length > 0 ? '\n\n' : '\n';
    nextLf = `${beforeText}${specContextBlock}${trailingSep}${afterText}`;
  } else {
    const anchorLine = scannedLines.findIndex(
      entry =>
        !entry.inFence &&
        (/^##\s+(?:\d+\.\s*)?(?:Research Context|Requirements Reconciliation|Architecture and Decisions|Phase Index)(?=\s|$|:)/i.test(
          entry.outside,
        ) ||
          TASK_HEADING_RE.test(entry.outside)),
    );
    if (anchorLine >= 0) {
      const beforeText = lines.slice(0, anchorLine).join('\n').replace(/\n+$/, '');
      const afterText = lines.slice(anchorLine).join('\n');
      nextLf = beforeText
        ? `${beforeText}\n\n${specContextBlock}\n\n${afterText}`
        : `${specContextBlock}\n\n${afterText}`;
    } else {
      const trimmed = lfPlan.replace(/\n+$/, '');
      nextLf = trimmed ? `${trimmed}\n\n${specContextBlock}\n` : `${specContextBlock}\n`;
    }
  }

  const nextLfWithBom = hadBom ? `\uFEFF${nextLf}` : nextLf;
  const nextContent = lineEnding === '\r\n' ? nextLfWithBom.replace(/\n/g, '\r\n') : nextLfWithBom;
  const updated = nextContent !== planContent;
  if (updated && specContextRewriteNote !== undefined) {
    warnings.push({
      code: 'spec-context-rewritten',
      file: normalizeRelPath(canonicalRoot, planAbs),
      message: specContextRewriteNote,
    });
  }
  if (updated && !options.dryRun) {
    const tempPath = path.join(
      path.dirname(planAbs),
      `.${path.basename(planAbs)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    try {
      const existingMode = await fs.stat(planAbs).then(stats => stats.mode & 0o777).catch(() => undefined);
      // Create the temp file with the final mode so a 0600 plan is never briefly world-readable.
      await fs.writeFile(tempPath, nextContent, {
        encoding: 'utf8',
        mode: existingMode !== undefined ? existingMode : 0o666,
        // Exclusive create: a colliding temp name fails instead of overwriting another writer.
        flag: 'wx',
      });
      // rename() replaces the inode; chmod still enforces the exact bits when umask masked them.
      if (existingMode !== undefined) await fs.chmod(tempPath, existingMode);
      // Optimistic concurrency: never overwrite a plan another process changed after we read it.
      // Comparing the stat snapshot as well as the content closes most of the read-to-rename window
      // (rename itself is still atomic, but there is no portable compare-and-swap).
      const currentContent = await readTextFile(planAbs);
      const currentStat = await fs.stat(planAbs).catch(() => undefined);
      if (
        currentContent !== planContent ||
        !currentStat ||
        currentStat.mtimeMs !== planStatAtRead.mtimeMs ||
        currentStat.size !== planStatAtRead.size ||
        currentStat.ino !== planStatAtRead.ino
      ) {
        throw new Error(
          `Plan file "${normalizeRelPath(canonicalRoot, planAbs)}" changed while it was being pinned; re-run the command.`,
        );
      }
      await fs.rename(tempPath, planAbs);
    } catch (err) {
      await fs.remove(tempPath).catch(() => {});
      throw err;
    }
  }

  const planFileRel = normalizeRelPath(canonicalRoot, planAbs);
  if (allOverviewScopeRows.length > 0) {
    const allAcRows = [...specByRel.entries()]
      .filter(([, entry]) => entry.fm?.status?.toLowerCase() !== 'superseded')
      .flatMap(([rel, entry]) => parseAcceptanceCriteriaRows(getParsedSections(rel, entry.content), rel));
    const planTokens = await readPlanAndPhaseTokens(canonicalRoot, planAbs, nextContent);
    for (const leak of findPlanScopeLeaks(allOverviewScopeRows, allAcRows, planTokens)) {
      const leakLocation = findPlanLeakLocation(planFileRel, nextContent, leak.matchedTokens, planTokens.phaseFiles);
      if (!includeOverviewScope) {
        logDebug('Detected spec-scope-leak during pin using overview Master Scope Register without pinned overview', {
          planFile: planFileRel,
          leakFile: leakLocation.file,
          capId: leak.capId,
        });
      }
      warnings.push({
        code: 'spec-scope-leak',
        file: leakLocation.file,
        ...(leakLocation.line !== undefined ? { line: leakLocation.line } : {}),
        message: formatScopeLeakMessage(leak, leakLocation),
      });
    }
  }
  logDebug('Pinned ## Spec Context in plan', {
    planFile: planFileRel,
    dryRun: Boolean(options.dryRun),
    updated,
    pinnedCount: pinned.length,
    warningCount: warnings.length,
  });

  return {
    planFile: planFileRel,
    dryRun: Boolean(options.dryRun),
    updated,
    pinned,
    skipped,
    ...(warnings.length > 0 ? { warnings } : {}),
    specContextBlock,
  };
}

/**
 * Read-only verification of `## Spec Context` pins for one plan or all active plans.
 */
export async function checkPlanSpecPins(
  projectDir: string,
  planTarget?: string,
  options: { allPlans?: boolean; strict?: boolean; specsDirOverride?: string } = {},
): Promise<SpecPinCheckReport> {
  const model = await loadSpecProject(projectDir, options.specsDirOverride, {
    assertReadableCaller: 'checkPlanSpecPins',
  });
  const { canonicalRoot, paths, specsDirRel } = model;
  const knownSpecRels = model.files.map(record => record.rel);

  if (options.allPlans && planTarget) {
    logDebug('[FIX] Rejected mutually exclusive allPlans and planTarget in checkPlanSpecPins', {
      planTarget,
    });
    throw new Error('Cannot combine --all-plans with <planPath>; specify one.');
  }

  const targetPlans: string[] = [];
  if (options.allPlans) {
    targetPlans.push(...await collectActivePlanFiles(canonicalRoot, paths));
    if (targetPlans.length === 0) {
      // A green gate that checked nothing is worse than a red one: CI would trust it.
      throw new Error(
        `--all-plans was requested but no active plans were found under "${paths.plansDir}"; nothing would be checked.`,
      );
    }
  } else if (planTarget) {
    targetPlans.push(await resolvePlanEntrypoint(canonicalRoot, planTarget, paths));
  } else {
    throw new Error('Specify a <planPath> or pass --all-plans with --check.');
  }

  const currentSpecs = new Map<
    string,
    { sha256: string; status?: string; version?: string; id?: string; dependsOn?: string[] }
  >();
  for (const record of model.files) {
    currentSpecs.set(record.rel, {
      sha256: computeSpecHash(record.content),
      status: record.frontmatter?.status,
      version: record.frontmatter?.version,
      id: record.frontmatter?.id,
      dependsOn: record.frontmatter?.depends_on,
    });
  }
  const requiresSpecContext =
    paths.specPolicy === 'required' ||
    Boolean(options.strict);

  const checkedPlans: string[] = [];
  const issues: SpecPinCheckIssue[] = [];
  const planContents = await readTextFilesMap(targetPlans);

  for (const planAbs of targetPlans) {
    const planRel = normalizeRelPath(canonicalRoot, planAbs);
    checkedPlans.push(planRel);
    const planContent = planContents.get(planAbs);
    if (planContent === undefined) {
      issues.push({
        planFile: planRel,
        state: 'invalid',
        message: `Plan file "${planRel}" could not be read; its ## Spec Context pins cannot be verified.`,
      });
      continue;
    }
    const refs = parsePlanSpecContext(planContent, { knownSpecFiles: knownSpecRels });
    const isStandaloneFastOrFix =
      isSameProjectPath(planAbs, paths.planPath) || isSameProjectPath(planAbs, paths.fixPlanPath);

    const specContextSectionLines = findSpecContextSectionLines(planContent);
    const specContextSectionCount = specContextSectionLines.length;
    if (specContextSectionCount > 1) {
      issues.push({
        planFile: planRel,
        line: specContextSectionLines[1],
        state: 'invalid',
        message: `Plan contains ${specContextSectionCount} ## Spec Context sections; only the first is checked. Merge them into one.`,
      });
    }
    if (specContextSectionCount >= 1) {
      // Pin-like lines outside the `Specs:` region are preserved by the writer but never
      // parsed: report them so a stale pin cannot hide there silently.
      const scannedLines = scanMarkdownLines(planContent);
      const headingIndex = specContextSectionLines[0] - 1;
      const refRegion = findSpecContextRefRegion(scannedLines, headingIndex);
      if (refRegion) {
        const nextHeading = scannedLines.findIndex(
          (entry, idx) => idx > headingIndex && !entry.inFence && /^ {0,3}#{1,2}\s+/.test(entry.outside),
        );
        const sectionEnd = nextHeading < 0 ? scannedLines.length : nextHeading;
        for (let i = headingIndex + 1; i < sectionEnd; i += 1) {
          if (i >= refRegion.start && i < refRegion.end) continue;
          const entry = scannedLines[i];
          if (entry.inFence || entry.outside.trim() === '') continue;
          if (!isPinLikeSpecContextLine(entry.outside)) continue;
          issues.push({
            planFile: planRel,
            line: i + 1,
            state: 'unverified-pin',
            message: 'Pin-like line outside the "Specs:" region is preserved but never verified; move it under "Specs:" or delete it.',
          });
        }
      }
    }

    if (refs.length === 0) {
      if (specContextSectionCount === 1) {
        // An existing ## Spec Context section with unparseable entries is broken under every policy,
        // matching checkSpecs instead of silently passing under optional/recommended.
        issues.push({
          planFile: planRel,
          state: 'invalid',
          message: `Plan "${planRel}" has a ## Spec Context section but no parseable pinned spec entries (expected \`- \`<path>.md\` (Version: ..., Status: ..., SHA256: ...)\`).`,
        });
      } else if (!isStandaloneFastOrFix && requiresSpecContext && specContextSectionCount === 0) {
        // required/strict must fail even when the spec suite is absent or empty: spec check
        // reports spec-missing/spec-inactive-dir in that state, so a PASS here would let a
        // CI gate miss the deletion of every specification.
        issues.push({
          planFile: planRel,
          state: 'missing-context',
          message: `Plan "${planRel}" does not contain a ## Spec Context block.`,
        });
      }
      continue;
    }

    const planSpecs = new Map(currentSpecs);
    const { references, resolvedPinnedRels } = await evaluatePlanRefs(canonicalRoot, planContent, refs, {
      lookupCurrent: rel => planSpecs.get(rel),
      storeCurrent: (rel, current) => {
        planSpecs.set(rel, current);
      },
      // Version staleness is always evaluated so non-strict --check can still surface it as an
      // advisory issue; only --strict makes it blocking (see the status computation below).
      strictVersion: true,
      includeDraft: paths.specPolicy === 'required',
    });
    for (const { normalizedRef, line, missing, problems } of references) {
      const lineProp = line !== undefined ? { line } : {};
      if (missing) {
        issues.push({
          planFile: planRel,
          ...lineProp,
          specFile: normalizedRef,
          state: 'missing',
          message: describeMissingPlanRef(normalizedRef, missing.escaped),
        });
        continue;
      }
      const pinBase = { planFile: planRel, ...lineProp, specFile: normalizedRef };
      // Independent checks, matching checkSpecs: a superseded spec can also be drifted,
      // and the else-if chain used to hide every later state behind the first one.
      for (const { state, message } of problems) {
        issues.push({ ...pinBase, state, message });
      }
    }

    for (const dep of findUnpinnedTransitiveDependencies(resolvedPinnedRels, planSpecs)) {
      issues.push({
        planFile: planRel,
        specFile: dep.dependencyFile,
        state: 'dependency-pin-missing',
        message: `Plan pins "${dep.requiredBy}" but not its transitive dependency "${dep.dependency}" (${dep.dependencyFile}); pin the dependency so its changes are detected as drift.`,
      });
    }

    // A `depends_on` entry that resolves to no spec cannot be pinned or verified: the pin
    // closure would silently stay incomplete while this gate reports pass.
    const knownSpecIds = new Set(
      [...planSpecs.values()].map(info => info.id).filter((id): id is string => Boolean(id)),
    );
    for (const rel of resolvedPinnedRels) {
      for (const depId of planSpecs.get(rel)?.dependsOn ?? []) {
        if (knownSpecIds.has(depId)) continue;
        issues.push({
          planFile: planRel,
          specFile: rel,
          state: 'dependency-pin-missing',
          message: `Pinned spec "${rel}" declares depends_on "${depId}", which does not resolve to any spec in ${specsDirRel}; the pin closure cannot be verified.`,
        });
      }
    }
  }

  return {
    // `unverified-pin` is advisory: it never hides a blocking issue but must not fail the gate.
    // `version-stale` is advisory too unless --strict promotes it to a blocking issue.
    status: issues.some(
      issue =>
        issue.state !== 'unverified-pin' &&
        (options.strict === true || issue.state !== 'version-stale'),
    )
      ? 'fail'
      : 'pass',
    specsDir: specsDirRel,
    checkedPlans,
    issues,
  };
}
