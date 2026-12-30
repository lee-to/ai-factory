import path from 'path';
import fs from 'fs-extra';
import { readTextFile } from '../../utils/fs.js';
import { SPEC_FINDING_CODES } from './types.js';
import type {
  DiscoveredSpecFiles,
  MarkdownSection,
  ScopeRow,
  SpecCheckReport,
  SpecContextSummary,
  SpecFinding,
  SpecFrontmatter,
  SpecPaths,
  SpecPlanDriftEntry,
  SpecStatusReport,
} from './types.js';
import { assertDiscoveredSpecsReadable } from './discovery.js';
import {
  collectScopeTokenBuckets,
  countScopeTagsFromRows,
  findMalformedAcceptanceCriteriaRows,
  findPlanGuardrailMismatches,
  findPlanScopeLeaks,
  parseAcceptanceCriteriaRows,
  parseScopeTableRows,
  resolveColumnIndex,
} from './scope.js';
import {
  compareCodePoints,
  countMarkerOccurrences,
  extractInlineHeadingSectionTags,
  extractSectionsOutsideFences,
  findLineNumber,
  findSection,
  parseMarkdownTables,
  scanMarkdownLines,
  stripBomAndNormalizeLf,
  stripInlineCodeSpans,
  visibleSectionLines,
} from './markdown.js';
import {
  computeSpecHash,
  isChangelogHeading,
  isContextsMapHeading,
  isStructuredChangelogLines,
  KNOWN_NON_CHANGELOG_TAGS,
  stripYamlInlineComment,
} from './hashing.js';
import {
  countOpenQuestions,
  extractDeclaredSpecBullets,
  extractDeclaredSpecIds,
  findUnpinnedTransitiveDependencies,
  parseContextFileToIdMap,
} from './declarations.js';
import { resolveSupersedeMarkers } from './supersede.js';
import type { InvalidSupersedeMarker, SupersedeMarkerSite } from './supersede.js';
import {
  detectDependencyCycles,
  isOverviewSpecFile,
  parseSpecFrontmatter,
  SPEC_MODULAR_MARKER,
  VALID_SPEC_STATUSES,
} from './frontmatter.js';
import {
  extractSpecTokens,
  isAcId,
  isAppRequirementId,
  isCapId,
  isExtId,
  REQ_LIKE_SPEC_ID_RE,
  TRACE_REQ_LIKE_SPEC_ID_RE,
} from './ids.js';
import {
  collectActivePlanFiles,
  findPlanLeakLocation,
  findSpecContextSectionLines,
  formatScopeLeakMessage,
  parsePlanSpecContext,
  readPlanAndPhaseTokens,
  readTextFilesMap,
} from './plan-scan.js';
import { isInsideProject, isSameProjectPath, normalizeRelPath, stripMdExtension } from './paths.js';
import { logDebug } from './log.js';
import { loadSpecProject, loadSpecProjectDiscovery } from './project.js';
import {
  describeMissingPlanRef,
  evaluatePlanRefs,
  PLAN_PIN_FINDING_CODES,
  type PlanPinTarget,
  type ResolvedPlanRef,
} from './plan-pin.js';
import {
  extractRoadmapMilestoneDependencies,
  parseRoadmapCompletedMilestones,
  parseRoadmapMilestones,
  resolveRoadmapMilestone,
  type RoadmapMilestoneEntry,
} from './roadmap.js';

const REQUIRED_CONTEXT_SECTION_ANCHORS = [
  'extensions',
  'acceptance-criteria',
  'open-questions',
  'changelog',
] as const;

const VALID_AC_CATEGORIES = new Set([
  'positive',
  'negative',
  'boundary',
  'concurrency',
  'security',
  'extension-contract',
]);

const VALID_VERIFICATION_METHODS = new Set([
  'unit',
  'integration',
  'e2e',
  'qa-manual',
  'qa-agent',
  'security-audit',
  'static',
]);

const PLACEHOLDER_EXTENSION_CONTRACT_RE = /^(?:\[.*\]|[—–-]+|tbd|todo|n\/?a|none|null|unknown|\.{2,}|…|\?+)$/i;

/** Unmeasurable requirement wording banned by the EARS anti-vagueness rules. */
const VAGUE_REQUIREMENT_TERMS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bproperly\b/i, label: 'properly' },
  { pattern: /\bcorrectly\b/i, label: 'correctly' },
  { pattern: /\bsecurely\b/i, label: 'securely' },
  { pattern: /\buser[- ]friendly\b/i, label: 'user-friendly' },
  { pattern: /\bas needed\b/i, label: 'as needed' },
  { pattern: /\betc\.?(?=\s|$)/i, label: 'etc.' },
  { pattern: /\bfast\b/i, label: 'fast' },
  { pattern: /\bquickly\b/i, label: 'quickly' },
  { pattern: /\befficiently\b/i, label: 'efficiently' },
  { pattern: /\breasonable\b/i, label: 'reasonable' },
  { pattern: /\badequately\b/i, label: 'adequately' },
  { pattern: /\brobust\b/i, label: 'robust' },
  { pattern: /\bseamlessly\b/i, label: 'seamlessly' },
  { pattern: /\band so on\b/i, label: 'and so on' },
];

const DECLARED_REQ_LINE_RE = /\bSPEC-(?:[A-Z0-9]+-)+(REQ|INV|NFR|EXT)-(\d+)\b/;

/**
 * Deterministic EARS quality pass: unmeasurable wording and missing obligation keywords on
 * declared REQ/INV/NFR/EXT lines. Table rows (scope registers, ACs, changelogs) are catalogs,
 * not requirement declarations, and template placeholders are not requirements yet.
 */
function validateRequirementQuality(context: {
  content: string;
  rel: string;
  isOverview: boolean;
  findings: SpecFinding[];
}): void {
  const { content, rel, isOverview, findings } = context;
  for (const bullet of extractDeclaredSpecBullets(content, isOverview)) {
    // Marker-retired requirement lines are historical records, not active contracts.
    if (bullet.supersededBy) continue;
    const match = bullet.id.match(DECLARED_REQ_LINE_RE);
    if (!match) continue;
    const line = bullet.line.trim();
    const idIndex = line.indexOf(bullet.id);
    if (idIndex < 0) continue;
    const kind = match[1];
    const specId = bullet.id;
    const remainder = line
      .slice(idIndex + specId.length)
      .replace(/`/g, '')
      .replace(/^\s*\[[^\]]*\]/, '')
      .replace(/^\s*[:\u2014\u2013-]\s*/, '')
      .trim();
    const meaningful = remainder.replace(/\[[^\]]*\]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
    if (!meaningful) continue;
    const vague = VAGUE_REQUIREMENT_TERMS.filter(term => term.pattern.test(remainder));
    if (vague.length > 0) {
      findings.push({
        level: 'warn',
        file: rel,
        line: bullet.lineNo,
        id: specId,
        code: 'spec-vague-wording',
        message: `Requirement ${specId} uses unmeasurable wording (${vague.map(term => `"${term.label}"`).join(', ')}); replace it with an exact observable (status/error code, bound, state transition, event, or persisted field).`,
      });
    }
    if ((kind === 'REQ' || kind === 'INV') && !/\bSHALL\b/i.test(remainder)) {
      logDebug('[FIX] Flagged declared requirement missing EARS SHALL keyword', {
        file: rel,
        line: bullet.lineNo,
        id: specId,
      });
      findings.push({
        level: 'warn',
        file: rel,
        line: bullet.lineNo,
        id: specId,
        code: 'spec-invalid-ears',
        message: `Requirement ${specId} has no EARS obligation keyword (THE SYSTEM SHALL); use one of the five EARS patterns.`,
      });
    }
  }
}

/** Per-spec-file state assembled while walking discovered specs. */
interface SpecCheckFileState {
  sha256: string;
  status?: string;
  id?: string;
  version?: string;
  dependsOn?: string[];
  content: string;
}

/** Parsed acceptance-criteria row used by scope/coverage checks. */
interface AcRow {
  file: string;
  acId: string;
  linkedReqIds: string[];
  category: string;
}

/** Capability definition mirrored from the 00-overview.md Master Scope Register. */
interface OverviewCapEntry {
  statusTag: ScopeRow['statusTag'];
  contextName: string;
  linkedReqs: string;
  extensionContract: string;
  file: string;
}

function normalizeExtensionContract(value: string): string {
  return value.replace(/`/g, '').trim();
}

function supersedeInvalidMarkerMessage(invalid: InvalidSupersedeMarker): string {
  const target = invalid.supersededBy;
  switch (invalid.reason) {
    case 'unknown-target':
      return `Supersede marker on "${invalid.id}" targets unknown spec "${target}".`;
    case 'self-target':
      return `Supersede marker on "${invalid.id}" targets itself.`;
    case 'not-a-requirement':
      return `Supersede marker on "${invalid.id}" targets "${target}", which is not a requirement (REQ/INV/NFR).`;
    case 'target-not-active':
      return `Supersede marker on "${invalid.id}" targets "${target}", which is not an active requirement.`;
    case 'cyclic-supersede':
      return `Supersede marker on "${invalid.id}" targets "${target}", which is part of the same supersede cycle; supersede chains must terminate at a live requirement.`;
  }
}

/** A reserved seam is only real when it names an interface/port, event, column, enum, or hook. */
function isPlaceholderExtensionContract(value: string): boolean {
  const clean = normalizeExtensionContract(value);
  return clean === '' || PLACEHOLDER_EXTENSION_CONTRACT_RE.test(clean);
}

/**
 * Run deterministic read-only specification consistency, coverage, and plan-drift checks.
 */
function containsSpecFilenameToken(text: string, basename: string): boolean {
  const escaped = basename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}(?=$|[^A-Za-z0-9_.-])`).test(text);
}

function containsMilestoneToken(roadmapText: string, milestone: string): boolean {
  const escaped = milestone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const prefixBoundary = /^[A-Za-z0-9_-]/.test(milestone) ? '(?<![A-Za-z0-9_-])' : '';
  const suffixBoundary = /[A-Za-z0-9_-]$/.test(milestone) ? '(?![A-Za-z0-9_-])' : '';
  return new RegExp(`${prefixBoundary}${escaped}${suffixBoundary}`).test(roadmapText);
}

function optionalLineProp(line: number | undefined): { line: number } | Record<string, never> {
  return line !== undefined ? { line } : {};
}

function getSectionTags(section: MarkdownSection): string[] {
  return [...new Set([...(section.tag ? [section.tag] : []), ...(section.tags ?? [])])];
}

function hasConflictingNonChangelogTag(section: MarkdownSection): boolean {
  return getSectionTags(section).some(tag => KNOWN_NON_CHANGELOG_TAGS.has(tag));
}

const HASH_INVISIBLE_INSTRUCTION_RE =
  /https?:\/\/|\b(?:curl|wget)\b|\b(?:bash|sh|powershell)\s+-c\b|\brm\s+-rf\b|\b(?:npm|pnpm|yarn)\s+(?:i|install)\b|\bpip\s+install\b/i;

/**
 * Agent-directed instructions (URLs, shell commands) hiding in text that is excluded from the
 * normalized SHA-256: HTML comments and structured changelog entries. Pin drift cannot see edits
 * there, so surface them as a warning instead of silently trusting the pin.
 */
function findHashInvisibleInstructions(
  content: string,
  changelogSections: MarkdownSection[],
): Array<{ line: number; text: string }> {
  const byLine = new Map<number, string>();
  const record = (line: number, text: string): void => {
    if (!HASH_INVISIBLE_INSTRUCTION_RE.test(text) || byLine.has(line)) return;
    const clean = text
      .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    byLine.set(line, clean);
  };

  for (const entry of scanMarkdownLines(content)) {
    if (entry.inFence) continue;
    // `scanMarkdownLines` strips only real closed HTML comments (respecting multi-line inline code
    // spans and unclosed literal openers). Inspect only comment text, not visible normative prose.
    if (entry.line !== entry.outside) {
      const sanitizedLine = stripInlineCodeSpans(entry.line);
      // Cheap guard: without a literal `-->` the lazy `<!--[\s\S]*?-->` pattern rescans
      // the line once per `<!--` opener (quadratic on malformed input).
      const comments = sanitizedLine.includes('-->')
        ? sanitizedLine.match(/<!--[\s\S]*?-->/g)
        : null;
      if (comments && comments.length > 0) {
        record(entry.lineNo, comments.join(' '));
      } else {
        // Line lies inside a multi-line HTML comment block (or opens/closes one beside backticked text).
        record(entry.lineNo, sanitizedLine);
      }
    }
  }

  for (const section of changelogSections) {
    const headingLine = findLineNumber(content, section.heading);
    if (headingLine === undefined) continue;
    section.bodyLines.forEach((line, index) => record(headingLine + 1 + index, line));
  }

  return [...byLine.entries()]
    .map(([line, text]) => ({ line, text }))
    .sort((a, b) => a.line - b.line);
}

function findMisplacedChangelogMarkerLines(content: string): number[] {
  const scanned = scanMarkdownLines(content);
  const markerRe = /^\s*<!--\s*aif:section:changelog\s*-->\s*$/i;
  const misplaced: number[] = [];

  const conflictsWithChangelogHeading = (headingLine: string): boolean =>
    extractInlineHeadingSectionTags(headingLine).some(tag => KNOWN_NON_CHANGELOG_TAGS.has(tag));

  // Precompute nearest significant line before/after each entry in O(n) to avoid quadratic
  // rescans on adversarial marker sequences.
  const isCommentOnlyEntry = (entry: (typeof scanned)[number]): boolean =>
    entry.outside.trim() === '' && !entry.endsInHtmlComment;
  const prevSignificant = new Array<string>(scanned.length).fill('');
  let lastSig = '';
  for (let i = 0; i < scanned.length; i += 1) {
    prevSignificant[i] = lastSig;
    const entry = scanned[i];
    if (entry.inFence) {
      lastSig = entry.line;
    } else if (!isCommentOnlyEntry(entry)) {
      lastSig = entry.line.trim();
    }
  }
  const nextSignificant = new Array<string>(scanned.length).fill('');
  lastSig = '';
  for (let i = scanned.length - 1; i >= 0; i -= 1) {
    nextSignificant[i] = lastSig;
    const entry = scanned[i];
    if (entry.inFence) {
      lastSig = entry.line;
    } else if (!isCommentOnlyEntry(entry)) {
      lastSig = entry.line.trim();
    }
  }

  for (let i = 0; i < scanned.length; i += 1) {
    const entry = scanned[i];
    if (entry.inFence) continue;
    const markerActive = !entry.startsInHtmlComment && markerRe.test(stripInlineCodeSpans(entry.line));
    if (!markerActive) continue;

    const prevLine = prevSignificant[i];
    const nextLine = nextSignificant[i];

    const attachedAfterH2 =
      /^ {0,3}##\s+/.test(prevLine) && !/^ {0,3}#{3,6}\s+/.test(nextLine) && !conflictsWithChangelogHeading(prevLine);
    const attachedBeforeH2 = /^ {0,3}##\s+/.test(nextLine) && !conflictsWithChangelogHeading(nextLine);
    if (!attachedAfterH2 && !attachedBeforeH2) {
      misplaced.push(entry.lineNo);
    }
  }

  return misplaced;
}

function findFrontmatterFieldLine(content: string, fieldName: string, value?: string): number | undefined {
  const lines = content.replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n').split('\n');
  if (!/^---[ \t]*$/.test(lines[0])) return undefined;
  let endIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---\s*$/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  if (endIdx < 0) return undefined;

  const fieldRe = new RegExp(`^${fieldName}:(.*)$`, 'i');
  const escapedVal = value ? value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : null;
  const valRe = escapedVal ? new RegExp(`(?<![A-Za-z0-9_-])${escapedVal}(?![A-Za-z0-9_-])`) : null;
  let fieldLine: number | undefined;
  let inFieldBlock = false;
  for (let i = 1; i < endIdx; i += 1) {
    const line = stripYamlInlineComment(lines[i]);
    if (!line.trim()) continue;
    if (/^[A-Za-z0-9_.-]+:/.test(line)) {
      if (fieldRe.test(line)) {
        fieldLine = i + 1;
        inFieldBlock = true;
        if (valRe && valRe.test(line)) {
          return i + 1;
        }
      } else {
        inFieldBlock = false;
      }
      continue;
    }
    if (inFieldBlock && valRe && valRe.test(line)) {
      return i + 1;
    }
  }
  return fieldLine;
}

function recordEvaluatedPlanRefs<T extends PlanPinTarget>(
  planRel: string,
  references: Array<ResolvedPlanRef<T>>,
  policyGateLevel: 'fail' | 'warn',
  findings: SpecFinding[],
  plans: SpecPlanDriftEntry[],
): void {
  for (const { ref, normalizedRef, line, current, missing, evaluated, problems } of references) {
    const refLineProp = optionalLineProp(line);
    if (missing || !current || !evaluated) {
      plans.push({
        planFile: planRel,
        specFile: normalizedRef,
        pinnedVersion: ref.pinnedVersion,
        pinnedStatus: ref.pinnedStatus,
        pinnedSha256: ref.pinnedSha256,
        state: 'missing',
      });
      findings.push({
        level: missing?.escaped ? 'fail' : policyGateLevel,
        file: planRel,
        ...refLineProp,
        code: missing?.escaped ? 'spec-path-escape' : 'spec-ref-missing',
        message: describeMissingPlanRef(normalizedRef, missing?.escaped ?? false),
      });
      continue;
    }

    const currentStatus = current.status?.toLowerCase();
    if (!current.version) {
      findings.push({
        level: 'warn',
        file: planRel,
        ...refLineProp,
        code: 'spec-pin-missing-version',
        message: `Pinned spec "${normalizedRef}" has no frontmatter version; the pin cannot detect version-only changes.`,
      });
    }

    for (const { state, message } of problems) {
      // Version-only changes are advisory and reported in the plans entry, not as findings.
      if (state === 'version-stale') continue;
      findings.push({
        level: state === 'drift' ? 'warn' : policyGateLevel,
        file: planRel,
        ...refLineProp,
        code: PLAN_PIN_FINDING_CODES[state],
        message,
      });
    }

    plans.push({
      planFile: planRel,
      specFile: normalizedRef,
      pinnedVersion: ref.pinnedVersion,
      currentVersion: current.version,
      ...(evaluated.isVersionStale ? { versionStale: true } : {}),
      pinnedStatus: ref.pinnedStatus,
      currentStatus,
      pinnedSha256: ref.pinnedSha256,
      currentSha256: current.sha256,
      state: evaluated.state,
    });
  }
}

/**
 * Lightweight plan `## Spec Context` reference scan used when no active spec suite can be
 * assembled (missing or inactive `paths.specs`): references are still resolved and verified
 * against their target spec files (including drift/superseded/draft) instead of being skipped.
 */
async function collectPlanSpecRefFindings(
  canonicalRoot: string,
  paths: SpecPaths,
  policyGateLevel: 'fail' | 'warn',
): Promise<{ findings: SpecFinding[]; plans: SpecPlanDriftEntry[] }> {
  const findings: SpecFinding[] = [];
  const plans: SpecPlanDriftEntry[] = [];
  const brokenPlanSymlinks: string[] = [];
  const planFiles = await collectActivePlanFiles(canonicalRoot, paths, brokenPlanSymlinks);
  for (const broken of brokenPlanSymlinks) {
    findings.push({
      level: 'warn',
      file: normalizeRelPath(canonicalRoot, broken),
      code: 'spec-broken-symlink',
      message: 'Plan symlink target is missing (broken symlink); the file is ignored.',
    });
  }
  const planContents = await readTextFilesMap(planFiles);
  const externalCache = new Map<string, PlanPinTarget>();
  for (const planFileAbs of planFiles) {
    const planRel = normalizeRelPath(canonicalRoot, planFileAbs);
    const planContent = planContents.get(planFileAbs);
    if (planContent === undefined) continue;
    const refs = parsePlanSpecContext(planContent);
    if (refs.length === 0) continue;
    const { references } = await evaluatePlanRefs(canonicalRoot, planContent, refs, {
      lookupCurrent: rel => externalCache.get(rel),
      storeCurrent: (rel, current) => {
        externalCache.set(rel, current);
        logDebug('[FIX] Evaluated external spec pin without active paths.specs suite', {
          planRel,
          specFile: rel,
        });
      },
      strictVersion: false,
      includeDraft: true,
    });
    recordEvaluatedPlanRefs(planRel, references, policyGateLevel, findings, plans);
  }
  return { findings, plans };
}

async function checkSpecsWithContext(
  canonicalRoot: string,
  paths: SpecPaths,
  specsDirExists: boolean,
  discovered: DiscoveredSpecFiles,
): Promise<SpecCheckReport> {
  const specsDirRel = normalizeRelPath(canonicalRoot, paths.specsDir);
  const findings: SpecFinding[] = [];
  const contexts: SpecContextSummary[] = [];

  const requiredPolicy = paths.specPolicy === 'required';

  if (!specsDirExists) {
    findings.push({
      level: requiredPolicy ? 'fail' : 'warn',
      code: 'spec-missing',
      message: `Specification directory "${specsDirRel}" does not exist.`,
    });
    const planRefScan = await collectPlanSpecRefFindings(canonicalRoot, paths, requiredPolicy ? 'fail' : 'warn');
    findings.push(...planRefScan.findings);
    return {
      status: findings.some(finding => finding.level === 'fail') ? 'fail' : 'warn',
      specsDir: specsDirRel,
      contexts,
      findings,
      plans: planRefScan.plans,
    };
  }

  for (const escaped of discovered.escapedFiles) {
    const escapedRel = normalizeRelPath(canonicalRoot, escaped);
    logDebug('Recording escaping spec symlink finding in checkSpecs', { file: escapedRel });
    findings.push({
      level: 'fail',
      file: escapedRel,
      code: 'spec-path-escape',
      message: 'Specification file resolves via symlink outside the project boundary.',
    });
  }

  for (const broken of discovered.brokenSymlinks) {
    const brokenRel = normalizeRelPath(canonicalRoot, broken);
    logDebug('Recording broken spec symlink finding in checkSpecs', { file: brokenRel });
    findings.push({
      level: 'warn',
      file: brokenRel,
      code: 'spec-broken-symlink',
      message: 'Specification symlink target is missing (broken symlink); the file is ignored.',
    });
  }

  for (const unreadable of discovered.unreadableFiles) {
    const unreadableRel = normalizeRelPath(canonicalRoot, unreadable);
    logDebug('Recording unreadable spec file finding in checkSpecs', { file: unreadableRel });
    findings.push({
      level: 'fail',
      file: unreadableRel,
      code: 'spec-unreadable-file',
      message: 'Specification file exists but could not be read; it is excluded from every check.',
    });
  }

  for (const nested of discovered.nestedMarkdownFiles) {
    findings.push({
      level: 'warn',
      file: normalizeRelPath(canonicalRoot, nested),
      code: 'spec-unmarked-file',
      message: 'Markdown file in a subdirectory of paths.specs is ignored; specifications must live directly in paths.specs.',
    });
  }

  for (const unmarked of discovered.unmarkedFiles) {
    const rel = normalizeRelPath(canonicalRoot, unmarked);
    if (isOverviewSpecFile(unmarked)) {
      findings.push({
        level: 'fail',
        file: rel,
        code: 'spec-invalid-overview',
        message: '00-overview.md is missing canonical <!-- aif:spec-mode:modular --> marker or type: spec frontmatter.',
      });
      continue;
    }

    const unmarkedContent = await readTextFile(unmarked);
    const markerCount = unmarkedContent !== null ? countMarkerOccurrences(unmarkedContent, SPEC_MODULAR_MARKER) : 0;
    const unmarkedFm = unmarkedContent !== null ? parseSpecFrontmatter(unmarkedContent) : null;
    const hasFrontmatterBlock =
      unmarkedContent !== null && /^---[ \t]*\n/.test(stripBomAndNormalizeLf(unmarkedContent));
    // A marker plus any frontmatter block means the file is a broken spec, not a legacy plan:
    // either the YAML is invalid or it is valid but does not qualify as `type: spec`.
    const isDuplicateModularMarker = markerCount > 1 && unmarkedFm?.type?.toLowerCase() === 'spec';
    const looksLikeBrokenSpec = markerCount > 0 && (unmarkedFm !== null || hasFrontmatterBlock);
    if (looksLikeBrokenSpec) {
      findings.push({
        level: 'fail',
        file: rel,
        code: 'spec-invalid-frontmatter',
        message: isDuplicateModularMarker
          ? `Duplicate <!-- aif:spec-mode:modular --> marker found (${markerCount}); keep exactly one outside fenced code blocks.`
          : 'Spec mode marker found but YAML frontmatter is invalid or missing type: spec; the file cannot be treated as an active specification.',
      });
    } else {
      findings.push({
        level: 'warn',
        file: rel,
        code: 'spec-unmarked-file',
        message: 'Unmarked markdown file inside paths.specs (legacy plan or incomplete spec header).',
      });
    }
  }

  const hasMalformedOverview = discovered.unmarkedFiles.some(f => isOverviewSpecFile(f));
  if (!discovered.overviewPath) {
    if (discovered.contextPaths.length === 0 && !hasMalformedOverview && discovered.escapedFiles.length === 0) {
      findings.push({
        level: requiredPolicy ? 'fail' : 'warn',
        code: 'spec-inactive-dir',
        message: `No active modular specifications found in "${specsDirRel}" (${discovered.unmarkedFiles.length} unmarked markdown file(s) ignored).`,
      });
      const planRefScan = await collectPlanSpecRefFindings(canonicalRoot, paths, requiredPolicy ? 'fail' : 'warn');
      findings.push(...planRefScan.findings);
      return {
        status: findings.some(finding => finding.level === 'fail') ? 'fail' : 'warn',
        specsDir: specsDirRel,
        contexts,
        findings,
        plans: planRefScan.plans,
      };
    }
    if (!hasMalformedOverview) {
      findings.push({
        level: 'fail',
        code: 'spec-overview-missing',
        message: `Active 00-overview.md not found in "${specsDirRel}".`,
      });
    }
  }
  if (discovered.duplicateOverviewPaths && discovered.duplicateOverviewPaths.length > 0) {
    for (const dupAbs of discovered.duplicateOverviewPaths) {
      findings.push({
        level: 'fail',
        code: 'spec-duplicate-artifact-id',
        file: normalizeRelPath(canonicalRoot, dupAbs),
        message: `Duplicate active overview specification found alongside "${discovered.overviewPath ? normalizeRelPath(canonicalRoot, discovered.overviewPath) : '00-overview.md'}". Keep only one active overview file.`,
      });
    }
  }

  const {
    fileHashes,
    fileHashRelByCanonical,
    parsedSectionsByRel,
    idOwners,
    specIdOwners,
    frontmatterGraph,
    frontmatterByRel,
    overviewCaps,
    referencedExtIds,
    allAcRows,
    overviewStatus,
    overviewVersion,
    overviewContent,
    contextsMapStatuses,
    knownContextNames,
    overviewContextFileToId,
  } = await collectSpecFileStates({ canonicalRoot, paths, discovered, contexts, findings });

  // AC IDs carry their owning context; an AC declared under a different context (or a non-APP
  // AC in the overview) is a structural mistake that ID matching alone cannot see.
  validateAcceptanceCriteriaOwnership({
    allAcRows,
    overviewRel: discovered.overviewPath ? normalizeRelPath(canonicalRoot, discovered.overviewPath) : undefined,
    overviewContextFileToId,
    fileHashes,
    findings,
  });

  for (const entry of contextsMapStatuses) {
    const metaRel = fileHashes.has(entry.file)
      ? entry.file
      : fileHashRelByCanonical.get(entry.file);
    const meta = metaRel ? fileHashes.get(metaRel) : undefined;
    const fileStatus = meta?.status?.toLowerCase();
    if (!meta || !fileStatus || fileStatus === entry.status) continue;
    findings.push({
      level: 'warn',
      file: metaRel ?? entry.file,
      ...optionalLineProp(findFrontmatterFieldLine(meta.content, 'status')),
      code: 'spec-context-status-mismatch',
      message: `Bounded Contexts Map status "${entry.status}" disagrees with frontmatter status "${fileStatus}" in ${metaRel ?? entry.file}.`,
    });
  }

  validateFrontmatterGraph({
    idOwners,
    specIdOwners,
    frontmatterGraph,
    frontmatterByRel,
    fileHashes,
    specsDirRel,
    findings,
  });

  const declaredIds = new Set(specIdOwners.keys());
  // Declaration-site granularity for the `[Superseded by SPEC-...]` marker (SPEC-UPDATE-AND-AUDIT
  // §1.4): an ID whose every declaration in active files carries the marker is historical even
  // though its file stays active. Table-declared IDs cannot carry the marker and stay live.
  const overviewRel = discovered.overviewPath ? normalizeRelPath(canonicalRoot, discovered.overviewPath) : undefined;
  const liveDeclaredIds = new Set<string>();
  const supersedeMarkers: SupersedeMarkerSite[] = [];
  for (const [rel, meta] of fileHashes) {
    if (meta.status?.toLowerCase() === 'superseded') continue;
    const bullets = extractDeclaredSpecBullets(meta.content, rel === overviewRel);
    const bulletIds = new Set(bullets.map(bullet => bullet.id));
    for (const bullet of bullets) {
      if (bullet.supersededBy) {
        supersedeMarkers.push({
          id: bullet.id,
          supersededBy: bullet.supersededBy,
          file: rel,
          lineNo: bullet.lineNo,
        });
      } else {
        liveDeclaredIds.add(bullet.id);
      }
    }
    for (const id of specIdOwners.keys()) {
      if (!bulletIds.has(id) && (specIdOwners.get(id) ?? []).includes(rel)) {
        liveDeclaredIds.add(id);
      }
    }
  }
  const hasActiveOwnerIds = new Set<string>();
  for (const [specId, owners] of specIdOwners) {
    if (owners.some(ownerRel => fileHashes.get(ownerRel)?.status?.toLowerCase() !== 'superseded')) {
      hasActiveOwnerIds.add(specId);
    }
  }
  // A marker retires its ID only when every declaration-site marker is valid
  // (SPEC-UPDATE-AND-AUDIT §1.4); invalid markers are findings and leave the ID live.
  const supersedeResolution = resolveSupersedeMarkers({
    declaredIds,
    hasActiveOwner: hasActiveOwnerIds,
    markers: supersedeMarkers,
    liveDeclaredIds,
    isRequirementTarget: id => REQ_LIKE_SPEC_ID_RE.test(id),
  });
  for (const invalid of supersedeResolution.invalidMarkers) {
    findings.push({
      level: 'fail',
      file: invalid.file,
      line: invalid.lineNo,
      id: invalid.id,
      code: 'spec-invalid-supersedes',
      message: supersedeInvalidMarkerMessage(invalid),
    });
  }
  // Active CAP/AC links may only resolve to non-superseded declarations; keep historical IDs
  // separate so a reference into a superseded context is diagnosed instead of silently accepted.
  const activeDeclaredIds = new Set<string>();
  const historicalDeclaredIds = new Set<string>();
  for (const specId of declaredIds) {
    if (hasActiveOwnerIds.has(specId) && !supersedeResolution.markerRetiredIds.has(specId)) {
      activeDeclaredIds.add(specId);
    } else {
      historicalDeclaredIds.add(specId);
    }
  }

  // `overrides` on a context states that it departs from a global APP requirement. The target
  // must be an APP-context requirement and should resolve to a live declaration; an override
  // declared on the overview itself is meaningless because APP rules live there.
  validateContextOverrides({
    frontmatterByRel,
    fileHashes,
    activeDeclaredIds,
    historicalDeclaredIds,
    overviewRel: discovered.overviewPath ? normalizeRelPath(canonicalRoot, discovered.overviewPath) : undefined,
    findings,
  });

  const overviewScopeRows = await checkOverviewScopeRegister({
    canonicalRoot,
    paths,
    discovered,
    overviewContent,
    overviewStatus,
    declaredIds,
    activeDeclaredIds,
    historicalDeclaredIds,
    findings,
    parsedSectionsByRel,
    overviewCaps,
    specIdOwners,
    knownContextNames,
    referencedExtIds,
    allAcRows,
  });

  const hasActiveOverview = Boolean(
    overviewContent && discovered.overviewPath && overviewStatus?.toLowerCase() !== 'superseded',
  );
  // Active non-superseded <NN>-*.md contexts inside paths.specs must carry all four canonical anchors.
  for (const ctxAbsPath of discovered.contextPaths) {
    const rel = normalizeRelPath(canonicalRoot, ctxAbsPath);
    const meta = fileHashes.get(rel);
    if (!meta || meta.status?.toLowerCase() === 'superseded') continue;
    const sections = parsedSectionsByRel.get(rel) ?? extractSectionsOutsideFences(meta.content);
    for (const anchor of REQUIRED_CONTEXT_SECTION_ANCHORS) {
      const hasAnchor = sections.some(sec => sec.tag === anchor || sec.tags?.includes(anchor));
      if (!hasAnchor) {
        logDebug('Missing required context section anchor', { file: rel, anchor });
        findings.push({
          level: 'fail',
          file: rel,
          code: 'spec-section-missing',
          message: `${path.basename(ctxAbsPath)} is missing required section anchor <!-- aif:section:${anchor} -->.`,
        });
      }
    }
  }
  if (hasActiveOverview) {
    const roadmapText = await readTextFile(paths.roadmapPath);
    if (roadmapText) {
      checkContextMilestoneOrder({
        roadmapText,
        overviewScopeRows,
        frontmatterByRel,
        fileHashes,
        contextFileToId: overviewContextFileToId,
        findings,
      });
    }
  }
  // Validate context Layer 3 CAP references against 00-overview.md Master Scope Register.
  const contextCapOwners = checkContextLayerExtensions({
    canonicalRoot,
    contextPaths: discovered.contextPaths,
    fileHashes,
    parsedSectionsByRel,
    overviewCaps,
    hasActiveOverview,
    contextFileToId: overviewContextFileToId,
    referencedExtIds,
    findings,
  });
  for (const [capId, owners] of contextCapOwners) {
    if (owners.length > 1) {
      findings.push({
        level: 'fail',
        file: owners[0],
        ...optionalLineProp(findLineNumber(fileHashes.get(owners[0])?.content ?? '', capId)),
        id: capId,
        code: 'spec-duplicate-cap-owner',
        message: `Capability "${capId}" is claimed in Layer 3 of multiple active contexts: ${owners.join(', ')}.`,
      });
    }
  }

  checkAcceptanceCriteriaCoverage({
    overviewScopeRows,
    allAcRows,
    specIdOwners,
    fileHashes,
    referencedExtIds,
    activeDeclaredIds,
    historicalDeclaredIds,
    findings,
  });
  // Check active plans for missing Spec Context (under required), missing refs, unpinned/invalid metadata, drift, superseded, and draft status.
  const plans = await checkPlanSpecIntegrity({
    canonicalRoot,
    paths,
    specsDirRel,
    requiredPolicy,
    findings,
    fileHashes,
    overviewStatus,
    overviewPath: discovered.overviewPath,
    overviewScopeRows,
    allAcRows,
    declaredIds,
  });
  findings.sort(
    (a, b) =>
      compareCodePoints(a.file ?? '', b.file ?? '') ||
      (a.line ?? 0) - (b.line ?? 0) ||
      compareCodePoints(a.code, b.code) ||
      compareCodePoints(a.message, b.message),
  );

  const hasFail = findings.some(f => f.level === 'fail');
  const hasWarn = findings.some(f => f.level === 'warn');

  return {
    status: hasFail ? 'fail' : hasWarn ? 'warn' : 'pass',
    specsDir: specsDirRel,
    overviewStatus,
    overviewVersion,
    contexts,
    findings,
    plans,
  };
}

/** Validate the Spec Changelog contract; returns the recognized changelog sections. */
function validateChangelogSections(context: {
  content: string;
  rel: string;
  id?: string;
  isOverview: boolean;
  sections: MarkdownSection[];
  normalizedStatus?: string;
  findings: SpecFinding[];
}): MarkdownSection[] {
  const { content, rel, id, isOverview, sections, normalizedStatus, findings } = context;
  const changelogSections = normalizedStatus !== 'superseded'
    ? sections.filter(sec => sec.tag === 'changelog' || sec.tags?.includes('changelog') || isChangelogHeading(sec.heading))
    : [];
  if (changelogSections.length > 1) {
    const extraHeading = changelogSections[1].heading;
    findings.push({
      level: 'fail',
      file: rel,
      ...optionalLineProp(findLineNumber(content, extraHeading)),
      id,
      code: 'spec-changelog-unexpected-content',
      message: `Multiple Spec Changelog sections found (${changelogSections.length}); keep a single changelog section.`,
    });
  }
  for (const changelogSection of changelogSections) {
    if (hasConflictingNonChangelogTag(changelogSection)) {
      const changelogLine =
        findLineNumber(content, changelogSection.heading) ??
        findLineNumber(content, /^\s*<!--\s*aif:section:changelog\s*-->\s*$/i);
      findings.push({
        level: 'fail',
        file: rel,
        ...optionalLineProp(changelogLine),
        id,
        code: 'spec-changelog-unexpected-content',
        message: `Spec Changelog marker cannot be attached to normative section "${changelogSection.heading.replace(/^##\s+/, '').trim()}".`,
      });
      continue;
    }
    const changelogBody = changelogSection.bodyLines.join('\n');
    const declaredInChangelog = extractDeclaredSpecIds(changelogBody, isOverview);
    // Delegate structural syntax checks to `isStructuredChangelogLines` (single source of truth
    // shared with hashing) so `+` bullets and multi-line HTML comments agree across both.
    const hasUnexpectedChangelogContent =
      declaredInChangelog.length > 0 ||
      !isStructuredChangelogLines(changelogSection.bodyLines);
    if (hasUnexpectedChangelogContent) {
      const changelogLine =
        findLineNumber(content, changelogSection.heading) ??
        findLineNumber(content, /^\s*<!--\s*aif:section:changelog\s*-->\s*$/i);
      logDebug('[FIX] Resolved spec-changelog-unexpected-content line', {
        file: rel,
        heading: changelogSection.heading,
        line: changelogLine,
      });
      findings.push({
        level: 'fail',
        file: rel,
        ...optionalLineProp(changelogLine),
        id,
        code: 'spec-changelog-unexpected-content',
        message: 'Spec Changelog contains subsections, SPEC declarations, or non-changelog prose excluded from SHA-256 drift checks.',
      });
    }
  }
  if (normalizedStatus !== 'superseded') {
    for (const markerLine of findMisplacedChangelogMarkerLines(content)) {
      findings.push({
        level: 'fail',
        file: rel,
        line: markerLine,
        id,
        code: 'spec-changelog-unexpected-content',
        message: 'Misplaced <!-- aif:section:changelog --> marker outside a ## Changelog heading; place it immediately before or after a ## Changelog heading.',
      });
    }
  }
  return changelogSections;
}

/** Warn when hash-invisible text carries agent-directed instructions that pin drift cannot detect. */
function validateHashInvisibleInstructions(context: {
  content: string;
  rel: string;
  id?: string;
  changelogSections: MarkdownSection[];
  findings: SpecFinding[];
}): void {
  const { content, rel, id, changelogSections, findings } = context;
  for (const hit of findHashInvisibleInstructions(content, changelogSections)) {
    findings.push({
      level: 'warn',
      file: rel,
      line: hit.line,
      id,
      code: 'spec-comment-instruction',
      message: `Hash-invisible text contains an agent-directed instruction (URL or shell command): "${hit.text}". Pin drift will not detect later edits; move it to normative text or remove it.`,
    });
  }
}

/**
 * Parse AC rows into `allAcRows` and validate their metadata. The overview is included: the
 * APP context owns its own ACs, so global requirements are verified like any other context's.
 */
function collectAcceptanceCriteria(context: {
  content: string;
  rel: string;
  id?: string;
  sections: MarkdownSection[];
  normalizedStatus?: string;
  findings: SpecFinding[];
  allAcRows: AcRow[];
}): void {
  const { content, rel, id, sections, normalizedStatus, findings, allAcRows } = context;
  if (normalizedStatus === 'superseded') {
    logDebug('Skipping superseded spec ACs in checkSpecs', { file: rel });
    return;
  }
  for (const ac of parseAcceptanceCriteriaRows(sections, rel)) {
    allAcRows.push({ file: rel, ...ac });
    const missingCategory = ac.category === '';
    const missingMethod = ac.verificationMethod === '';
    const invalidCategory = !missingCategory && !VALID_AC_CATEGORIES.has(ac.category.toLowerCase());
    const invalidMethod = !missingMethod && !VALID_VERIFICATION_METHODS.has(ac.verificationMethod.toLowerCase());
    const acLineProp = optionalLineProp(findLineNumber(content, ac.acId));
    if (missingCategory || missingMethod) {
      findings.push({
        level: 'fail',
        file: rel,
        ...acLineProp,
        id: ac.acId,
        code: 'spec-invalid-ac-metadata',
        message:
          missingCategory && missingMethod
            ? `Acceptance criterion ${ac.acId} is missing required Category and Verification Method.`
            : missingCategory
              ? `Acceptance criterion ${ac.acId} is missing required Category (expected Positive, Negative, Boundary, Concurrency, Security, or Extension-Contract).`
              : `Acceptance criterion ${ac.acId} is missing required Verification Method (expected unit, integration, e2e, qa-manual, qa-agent, security-audit, or static).`,
      });
    }
    if (invalidCategory || invalidMethod) {
      findings.push({
        level: 'warn',
        file: rel,
        ...acLineProp,
        id: ac.acId,
        code: 'spec-invalid-ac-metadata',
        message: invalidCategory
          ? `Acceptance criterion ${ac.acId} has unknown Category "${ac.category}" (expected Positive, Negative, Boundary, Concurrency, Security, or Extension-Contract).`
          : `Acceptance criterion ${ac.acId} has unknown Verification Method "${ac.verificationMethod}".`,
      });
    }
  }
  for (const malformedAc of findMalformedAcceptanceCriteriaRows(sections)) {
    findings.push({
      level: 'fail',
      file: rel,
      ...optionalLineProp(malformedAc.acId ? findLineNumber(content, malformedAc.acId) : undefined),
      id,
      code: 'spec-malformed-table',
      message:
        malformedAc.reason === 'missing-header'
          ? 'Acceptance Criteria table is missing the AC ID or Linked Req(s) column; its rows are ignored by traceability checks.'
          : malformedAc.reason === 'missing-id'
            ? 'Acceptance Criteria row has no AC ID (expected SPEC-<CTX>-AC-NNN); the row is ignored by traceability checks.'
            : malformedAc.reason === 'invalid-id'
              ? `Acceptance Criteria row has invalid AC ID "${malformedAc.acId}" (expected SPEC-<CTX>-AC-NNN); the row is ignored by traceability checks.`
              : `Acceptance Criteria row ${malformedAc.acId} is missing its Linked Req(s) column; the row is ignored by traceability checks.`,
    });
  }
}

/** Validate one spec file's frontmatter metadata and register it in the shared indexes. */
function validateFrontmatterMetadata(context: {
  content: string;
  rel: string;
  canonicalRel: string;
  fm: SpecFrontmatter | null;
  normalizedStatus?: string;
  findings: SpecFinding[];
  fileHashes: Map<string, SpecCheckFileState>;
  fileHashRelByCanonical: Map<string, string>;
  idOwners: Map<string, string[]>;
  frontmatterGraph: Map<string, SpecFrontmatter>;
}): void {
  const {
    content,
    rel,
    canonicalRel,
    fm,
    normalizedStatus,
    findings,
    fileHashes,
    fileHashRelByCanonical,
    idOwners,
    frontmatterGraph,
  } = context;
  fileHashes.set(rel, {
    sha256: computeSpecHash(content),
    status: normalizedStatus,
    id: fm?.id,
    version: fm?.version,
    dependsOn: fm?.depends_on,
    content,
  });
  fileHashRelByCanonical.set(canonicalRel, rel);

  if (fm?.id) {
    idOwners.set(fm.id, [...(idOwners.get(fm.id) ?? []), rel]);
    frontmatterGraph.set(fm.id, fm);
  } else {
    findings.push({ level: 'fail', file: rel, code: 'spec-missing-id', message: 'Missing frontmatter id.' });
  }

  if (!normalizedStatus || !VALID_SPEC_STATUSES.has(normalizedStatus)) {
    findings.push({
      level: 'fail',
      file: rel,
      id: fm?.id,
      code: 'spec-invalid-status',
      message: fm?.status
        ? `Invalid frontmatter status "${fm.status}" (expected one of: draft, accepted, superseded).`
        : 'Missing frontmatter status (expected one of: draft, accepted, superseded).',
    });
  }

  if (fm && fm.owners.length === 0) {
    findings.push({
      level: 'warn',
      file: rel,
      ...optionalLineProp(
        findFrontmatterFieldLine(content, 'owners') ?? findFrontmatterFieldLine(content, 'owner'),
      ),
      id: fm.id,
      code: 'spec-missing-owner',
      message: 'Frontmatter owners is empty; add at least one owning team or role.',
    });
  }
  if (fm?.version && !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(fm.version)) {
    findings.push({
      level: 'warn',
      file: rel,
      ...optionalLineProp(findFrontmatterFieldLine(content, 'version', fm.version)),
      id: fm.id,
      code: 'spec-invalid-metadata',
      message: `Frontmatter version "${fm.version}" is not semver (expected MAJOR.MINOR.PATCH).`,
    });
  }
  if (fm?.updated && !/^\d{4}-\d{2}-\d{2}$/.test(fm.updated)) {
    findings.push({
      level: 'warn',
      file: rel,
      ...optionalLineProp(findFrontmatterFieldLine(content, 'updated', fm.updated)),
      id: fm.id,
      code: 'spec-invalid-metadata',
      message: `Frontmatter updated "${fm.updated}" is not YYYY-MM-DD.`,
    });
  }
}

interface SpecFileCollectionContext {
  canonicalRoot: string;
  paths: SpecPaths;
  discovered: DiscoveredSpecFiles;
  contexts: SpecContextSummary[];
  findings: SpecFinding[];
}

interface SpecFileCollectionState {
  fileHashes: Map<string, SpecCheckFileState>;
  fileHashRelByCanonical: Map<string, string>;
  parsedSectionsByRel: Map<string, MarkdownSection[]>;
  idOwners: Map<string, string[]>;
  specIdOwners: Map<string, string[]>;
  frontmatterGraph: Map<string, SpecFrontmatter>;
  frontmatterByRel: Map<string, SpecFrontmatter | null>;
  overviewCaps: Map<string, OverviewCapEntry>;
  referencedExtIds: Set<string>;
  allAcRows: AcRow[];
  overviewStatus?: string;
  overviewVersion?: string;
  overviewContent: string;
  contextsMapStatuses: Array<{ file: string; status: string }>;
  knownContextNames: Set<string>;
  overviewContextFileToId: Map<string, string>;
}

/**
 * Parse every discovered spec file once and assemble the shared state later stages consume:
 * file hashes, sections, ID owners, the frontmatter graph, Contexts Map metadata, AC rows and
 * the overview scalars. Findings and context summaries are appended to the caller's arrays.
 */
async function collectSpecFileStates(context: SpecFileCollectionContext): Promise<SpecFileCollectionState> {
  const { canonicalRoot, paths, discovered, contexts, findings } = context;
  const rawSpecPaths = [...(discovered.overviewPath ? [discovered.overviewPath] : []), ...discovered.contextPaths];
  const canonicalBySpecPath = new Map<string, string>();
  const preferredByCanonical = new Map<string, string>();
  for (const absPath of rawSpecPaths) {
    const canonicalAbs = await fs.realpath(absPath).catch(() => absPath);
    canonicalBySpecPath.set(absPath, canonicalAbs);
    const existing = preferredByCanonical.get(canonicalAbs);
    // Prefer the overview slot or the direct (non-symlink) path so an in-project symlink
    // alias in paths.specs deduplicates to the canonical spec instead of reporting duplicate IDs.
    if (!existing || (existing !== discovered.overviewPath && absPath === canonicalAbs)) {
      preferredByCanonical.set(canonicalAbs, absPath);
    }
  }
  const allSpecPaths = rawSpecPaths.filter(
    absPath => preferredByCanonical.get(canonicalBySpecPath.get(absPath) ?? absPath) === absPath,
  );
  const activeSpecCanonicalPaths = new Set<string>(preferredByCanonical.keys());
  const fileHashes = new Map<string, SpecCheckFileState>();
  // Contexts Map links resolve to canonical paths while `fileHashes` is keyed by discovered
  // (possibly symlinked) paths; keep a canonical -> discovered key map so status checks still run.
  const fileHashRelByCanonical = new Map<string, string>();
  const parsedSectionsByRel = new Map<string, MarkdownSection[]>();
  const idOwners = new Map<string, string[]>();
  const specIdOwners = new Map<string, string[]>();
  const frontmatterGraph = new Map<string, SpecFrontmatter>();
  const frontmatterByRel = new Map<string, SpecFrontmatter | null>();
  const overviewCaps = new Map<string, OverviewCapEntry>();
  const referencedExtIds = new Set<string>();
  const allAcRows: AcRow[] = [];

  let overviewStatus: string | undefined;
  let overviewVersion: string | undefined;
  let overviewContent = '';
  let overviewContextsMapText = '';
  let overviewHasContextsMapSection = false;
  const contextsMapStatuses: Array<{ file: string; status: string }> = [];
  const knownContextNames = new Set<string>();
  let overviewContextFileToId = new Map<string, string>();

  for (const absPath of allSpecPaths) {
    const rel = normalizeRelPath(canonicalRoot, absPath);
    const content = discovered.contentsByPath.get(absPath) ?? await readTextFile(absPath);
    if (content === null) continue;

    const isOverview = absPath === discovered.overviewPath;
    const fm = parseSpecFrontmatter(content);
    frontmatterByRel.set(rel, fm);
    const normalizedStatus = fm?.status?.toLowerCase();
    const canonicalRel = normalizeRelPath(canonicalRoot, canonicalBySpecPath.get(absPath) ?? absPath);
    validateFrontmatterMetadata({
      content,
      rel,
      canonicalRel,
      fm,
      normalizedStatus,
      findings,
      fileHashes,
      fileHashRelByCanonical,
      idOwners,
      frontmatterGraph,
    });

    for (const specId of extractDeclaredSpecIds(content, isOverview)) {
      specIdOwners.set(specId, [...(specIdOwners.get(specId) ?? []), rel]);
    }

    const sections = extractSectionsOutsideFences(content);
    parsedSectionsByRel.set(rel, sections);
    const changelogSections = validateChangelogSections({
      content,
      rel,
      id: fm?.id,
      isOverview,
      sections,
      normalizedStatus,
      findings,
    });
    validateHashInvisibleInstructions({ content, rel, id: fm?.id, changelogSections, findings });
    if (normalizedStatus !== 'superseded') {
      validateRequirementQuality({ content, rel, isOverview, findings });
    }

    if (isOverview) {
      overviewStatus = normalizedStatus;
      overviewVersion = fm?.version;
      overviewContent = content;
      const contextsMapSec =
        sections.find(sec => sec.tag === 'contexts-map' || sec.tags?.includes('contexts-map')) ??
        sections.find(sec => isContextsMapHeading(sec.heading));
      // Use only visible (non-commented) lines so an HTML-commented link cannot hide spec-unindexed-context.
      overviewContextsMapText = contextsMapSec ? visibleSectionLines(contextsMapSec.bodyLines).join('\n') : '';
      overviewHasContextsMapSection = Boolean(contextsMapSec);
      overviewContextFileToId = parseContextFileToIdMap(sections);
      if (contextsMapSec) {
        const mapTables = parseMarkdownTables(visibleSectionLines(contextsMapSec.bodyLines));
        const mapTable =
          mapTables.find(t => t.headers.some(h => /^Spec\s*File$/i.test(h))) ?? mapTables[0];
        if (mapTable) {
          const fileCol = resolveColumnIndex(mapTable.headers, /^Spec\s*File$/i, 2, 3);
          const statusCol = resolveColumnIndex(mapTable.headers, /^Status$/i, 5, 6);
          const contextIdCol = resolveColumnIndex(mapTable.headers, /^Context\s*ID$/i, 1, 3);
          for (const cells of mapTable.rows) {
            const contextId =
              contextIdCol >= 0 && cells.length > contextIdCol
                ? cells[contextIdCol].replace(/`/g, '').trim().toLowerCase()
                : '';
            const rowContextName = contextId && contextId !== '-' ? contextId : undefined;
            if (rowContextName === 'app') {
              findings.push({
                level: 'fail',
                file: rel,
                ...optionalLineProp(findLineNumber(content, cells[contextIdCol].replace(/`/g, '').trim())),
                code: 'spec-reserved-context',
                message: '"APP" is the whole-application context and is reserved: it cannot be declared as a bounded context in the Bounded Contexts Map.',
              });
            }
            if (fileCol < 0 || cells.length <= fileCol) {
              // No file column: the declared context ID is all we can trust.
              if (rowContextName) knownContextNames.add(rowContextName);
              continue;
            }
            const linkMatch =
              cells[fileCol].match(/\(([^)#]+\.md)(?:#[^)]*)?\)/) ??
              cells[fileCol].match(/<([^>#]+\.md)(?:#[^>]*)?>/) ??
              cells[fileCol].match(/([^\s`()<>]+\.md)/);
            if (!linkMatch) {
              if (rowContextName) knownContextNames.add(rowContextName);
              continue;
            }
            const targetRel = linkMatch[1].replaceAll('\\', '/');
            const targetAbs = path.resolve(paths.specsDir, targetRel);
            const canonicalTarget = await fs.realpath(targetAbs).catch(() => null);
            const fileRel = normalizeRelPath(canonicalRoot, canonicalTarget ?? targetAbs);
            if (!canonicalTarget || !isInsideProject(canonicalRoot, canonicalTarget)) {
              findings.push({
                level: 'fail',
                file: rel,
                ...optionalLineProp(findLineNumber(content, path.basename(targetRel))),
                code: 'spec-broken-link',
                message: `Bounded Contexts Map references missing spec file "${targetRel}".`,
              });
              continue;
            }
            // The link must point at a discovered active spec, not any readable markdown file.
            if (!activeSpecCanonicalPaths.has(canonicalTarget)) {
              findings.push({
                level: 'fail',
                file: rel,
                ...optionalLineProp(findLineNumber(content, path.basename(targetRel))),
                code: 'spec-broken-link',
                message: `Bounded Contexts Map references "${targetRel}", which is not an active modular specification (requires <!-- aif:spec-mode:modular --> and type: spec frontmatter).`,
              });
              continue;
            }
            if (rowContextName) knownContextNames.add(rowContextName);
            const fileBase = stripMdExtension(path.basename(targetRel)).toLowerCase();
            knownContextNames.add(fileBase);
            knownContextNames.add(fileBase.replace(/^\d+-/, ''));
            if (statusCol >= 0 && cells.length > statusCol) {
              const mapStatus = cells[statusCol].replace(/`/g, '').trim().toLowerCase();
              if (mapStatus && mapStatus !== '-') {
                contextsMapStatuses.push({ file: fileRel, status: mapStatus });
              }
            }
          }
        }
      }
      if (normalizedStatus === 'accepted') {
        const overviewOpenQuestions = countOpenQuestions(sections);
        if (overviewOpenQuestions > 0) {
          const openQSection = findSection(sections, 'open-questions', /^##\s+(?:\d+\.\s*)?Open Questions\b/i);
          const openQLine = openQSection
            ? findLineNumber(content, openQSection.heading) ??
              findLineNumber(content, /^\s*<!--\s*aif:section:open-questions\s*-->\s*$/i)
            : undefined;
          findings.push({
            level: 'fail',
            file: rel,
            ...(openQLine !== undefined ? { line: openQLine } : {}),
            id: fm?.id,
            code: 'spec-accepted-open-questions',
            message: `Overview is status: accepted but still has ${overviewOpenQuestions} unresolved open question(s).`,
          });
        }
      }
    } else {
      const slug = stripMdExtension(path.basename(absPath)).replace(/^\d+-/, '');
      const extSection = findSection(sections, 'extensions', /Layer 3\s*[—–-]\s*Extensions/i);
      const parsedScope = parseScopeTableRows(extSection, false);
      // An empty Layer 3 section is legitimate (no extension points); only flag content that is not a table.
      const extSectionHasBody = Boolean(
        extSection?.bodyLines.some(line => line.trim() !== '' && !/^\s*<!--.*-->\s*$/.test(line)),
      );
      if (extSection && extSectionHasBody && !parsedScope.hasTable) {
        const tableLine =
          findLineNumber(content, extSection.heading) ?? findLineNumber(content, /^\s*<!--\s*aif:section:extensions\s*-->\s*$/i);
        findings.push({
          level: 'fail',
          file: rel,
          ...(tableLine !== undefined ? { line: tableLine } : {}),
          id: fm?.id,
          code: 'spec-malformed-table',
          message: 'Layer 3 Extensions section contains no parseable Markdown table.',
        });
      } else if (parsedScope.malformedHeader) {
        const tableLine = extSection
          ? findLineNumber(content, extSection.heading) ?? findLineNumber(content, /^\s*<!--\s*aif:section:extensions\s*-->\s*$/i)
          : undefined;
        findings.push({
          level: 'fail',
          file: rel,
          ...(tableLine !== undefined ? { line: tableLine } : {}),
          id: fm?.id,
          code: 'spec-malformed-table',
          message: 'Layer 3 scope table is missing expected Cap ID / Status / Linked Reqs columns.',
        });
      }
      for (const row of parsedScope.rows) {
        if (row.malformed) {
          const invalidCap = !row.capId || !isCapId(row.capId);
          findings.push({
            level: 'fail',
            file: rel,
            ...optionalLineProp(row.capId ? findLineNumber(content, row.capId) : undefined),
            id: row.capId ?? fm?.id,
            code: 'spec-malformed-table',
            message: invalidCap
              ? `Layer 3 row has invalid or missing Cap ID "${row.capId ?? ''}" (expected SPEC-<CTX>-CAP-NNN).`
              : `Layer 3 row ${row.capId ?? '(unknown)'} has invalid or missing scope Status tag.`,
          });
        }
      }
      const counts = countScopeTagsFromRows(parsedScope.rows);
      const openQuestionsCount = countOpenQuestions(sections);
      const status = normalizedStatus && VALID_SPEC_STATUSES.has(normalizedStatus) ? normalizedStatus : 'invalid';

      if (normalizedStatus === 'superseded') {
        logDebug('Skipping superseded context ACs in checkSpecs', { file: rel });
      }

      contexts.push({
        file: rel,
        slug,
        id: fm?.id,
        status,
        version: fm?.version,
        mvpCount: counts.mvp,
        extensionPointCount: counts.ext,
        backlogCount: counts.backlog,
        outOfScopeCount: counts.outOfScope,
        openQuestionsCount,
      });

      if (normalizedStatus === 'accepted' && openQuestionsCount > 0) {
        const openQSection = findSection(sections, 'open-questions', /^##\s+(?:\d+\.\s*)?Open Questions\b/i);
        const openQLine = openQSection
          ? findLineNumber(content, openQSection.heading) ??
            findLineNumber(content, /^\s*<!--\s*aif:section:open-questions\s*-->\s*$/i)
          : undefined;
        findings.push({
          level: 'fail',
          file: rel,
          ...(openQLine !== undefined ? { line: openQLine } : {}),
          id: fm?.id,
          code: 'spec-accepted-open-questions',
          message: `Context is status: accepted but still has ${openQuestionsCount} unresolved open question(s).`,
        });
      }

      if (
        normalizedStatus !== 'superseded' &&
        overviewContent &&
        overviewStatus?.toLowerCase() !== 'superseded' &&
        !containsSpecFilenameToken(
          overviewHasContextsMapSection ? overviewContextsMapText : overviewContent,
          path.basename(absPath),
        )
      ) {
        const headerLine =
          findLineNumber(content, /^<!--\s*aif:spec-mode:modular\s*-->$/i) ??
          findLineNumber(content, /^#\s+/);
        findings.push({
          level: 'warn',
          file: rel,
          ...(headerLine !== undefined ? { line: headerLine } : {}),
          id: fm?.id,
          code: 'spec-unindexed-context',
          message: overviewHasContextsMapSection
            ? `Context file "${path.basename(absPath)}" is not linked from 00-overview.md Bounded Contexts Map.`
            : `Context file "${path.basename(absPath)}" is not linked from 00-overview.md.`,
        });
      }
    }

    collectAcceptanceCriteria({ content, rel, id: fm?.id, sections, normalizedStatus, findings, allAcRows });
  }
  return {
    fileHashes,
    fileHashRelByCanonical,
    parsedSectionsByRel,
    idOwners,
    specIdOwners,
    frontmatterGraph,
    frontmatterByRel,
    overviewCaps,
    referencedExtIds,
    allAcRows,
    overviewStatus,
    overviewVersion,
    overviewContent,
    contextsMapStatuses,
    knownContextNames,
    overviewContextFileToId,
  };
}


interface OverviewScopeRegisterContext {
  canonicalRoot: string;
  paths: SpecPaths;
  discovered: DiscoveredSpecFiles;
  overviewContent: string;
  overviewStatus?: string;
  declaredIds: Set<string>;
  activeDeclaredIds: Set<string>;
  historicalDeclaredIds: Set<string>;
  findings: SpecFinding[];
  parsedSectionsByRel: Map<string, MarkdownSection[]>;
  overviewCaps: Map<string, OverviewCapEntry>;
  specIdOwners: Map<string, string[]>;
  knownContextNames: Set<string>;
  referencedExtIds: Set<string>;
  allAcRows: AcRow[];
}

/**
 * Validate the Master Scope Register: linked IDs, context names, [MVP]/extension guardrails and
 * Target Milestones against ROADMAP.md. Returns the parsed overview scope rows (empty when the
 * overview is missing or superseded).
 */
async function checkOverviewScopeRegister(context: OverviewScopeRegisterContext): Promise<ScopeRow[]> {
  const {
    canonicalRoot,
    paths,
    discovered,
    overviewContent,
    overviewStatus,
    declaredIds,
    activeDeclaredIds,
    historicalDeclaredIds,
    findings,
    parsedSectionsByRel,
    overviewCaps,
    specIdOwners,
    knownContextNames,
    referencedExtIds,
    allAcRows,
  } = context;
  let overviewScopeRows: ScopeRow[] = [];

  // Validate Master Scope Register links and Target Milestones against ROADMAP.md.
  if (overviewContent && discovered.overviewPath && overviewStatus?.toLowerCase() !== 'superseded') {
    const overviewRel = normalizeRelPath(canonicalRoot, discovered.overviewPath);
    const roadmapText = await readTextFile(paths.roadmapPath);
    const roadmapMilestones: RoadmapMilestoneEntry[] = roadmapText ? parseRoadmapMilestones(roadmapText) : [];
    const completedMilestones: RoadmapMilestoneEntry[] = roadmapText ? parseRoadmapCompletedMilestones(roadmapText) : [];
    const allKnownMilestones = [...roadmapMilestones, ...completedMilestones];
    if (completedMilestones.length > 0) {
      logDebug('Loaded completed milestones from ## Completed table', { count: completedMilestones.length });
    }
    if (roadmapText) {
      const roadmapSpecTokens = [...new Set(extractSpecTokens(roadmapText))];
      const unknownRoadmapSpecTokens = roadmapSpecTokens.filter(token => !declaredIds.has(token));
      if (unknownRoadmapSpecTokens.length > 0) {
        findings.push({
          level: 'warn',
          file: normalizeRelPath(canonicalRoot, paths.roadmapPath),
          ...optionalLineProp(findLineNumber(roadmapText, unknownRoadmapSpecTokens[0])),
          code: 'spec-unknown-link',
          message: `ROADMAP.md references undeclared SPEC ID(s): ${unknownRoadmapSpecTokens.join(', ')}.`,
        });
      }
    }
    const overviewSections = parsedSectionsByRel.get(overviewRel) ?? extractSectionsOutsideFences(overviewContent);
    const scopeSection = findSection(overviewSections, 'scope-register', /Master Scope Register/i);

    if (!scopeSection) {
      findings.push({
        level: 'fail',
        file: overviewRel,
        code: 'spec-section-missing',
        message: '00-overview.md is missing Master Scope Register section (or <!-- aif:section:scope-register --> anchor).',
      });
    } else {
      const parsedOverviewScope = parseScopeTableRows(scopeSection, true);
      overviewScopeRows = parsedOverviewScope.rows;
      if (!parsedOverviewScope.hasTable) {
        const scopeLine =
          findLineNumber(overviewContent, scopeSection.heading) ??
          findLineNumber(overviewContent, /^\s*<!--\s*aif:section:scope-register\s*-->\s*$/i);
        findings.push({
          level: 'fail',
          file: overviewRel,
          ...(scopeLine !== undefined ? { line: scopeLine } : {}),
          code: 'spec-malformed-table',
          message: 'Master Scope Register section contains no parseable Markdown table.',
        });
      } else if (parsedOverviewScope.malformedHeader) {
        const scopeLine =
          findLineNumber(overviewContent, scopeSection.heading) ??
          findLineNumber(overviewContent, /^\s*<!--\s*aif:section:scope-register\s*-->\s*$/i);
        findings.push({
          level: 'fail',
          file: overviewRel,
          ...(scopeLine !== undefined ? { line: scopeLine } : {}),
          code: 'spec-malformed-table',
          message: 'Master Scope Register table is missing expected Cap ID / Status / Linked Reqs / Target Milestone columns.',
        });
      }

      for (const row of parsedOverviewScope.rows) {
        if (row.capId && isCapId(row.capId)) {
          if (overviewCaps.has(row.capId)) {
            if ((specIdOwners.get(row.capId)?.length ?? 0) <= 1) {
              findings.push({
                level: 'fail',
                file: overviewRel,
                ...optionalLineProp(findLineNumber(overviewContent, row.capId)),
                id: row.capId,
                code: 'spec-duplicate-id',
                message: `Duplicate capability ID "${row.capId}" in 00-overview.md Master Scope Register.`,
              });
            }
          } else {
            overviewCaps.set(row.capId, {
              statusTag: row.statusTag,
              contextName: row.contextName,
              linkedReqs: row.linkedReqs,
              extensionContract: row.extensionContract,
              file: overviewRel,
            });
          }
        }
        if (row.malformed) {
          const invalidCap = !row.capId || !isCapId(row.capId);
          findings.push({
            level: 'fail',
            file: overviewRel,
            ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
            id: row.capId,
            code: 'spec-malformed-table',
            message: invalidCap
              ? `Master Scope Register row has invalid or missing Cap ID "${row.capId ?? ''}" (expected SPEC-<CTX>-CAP-NNN).`
              : `Master Scope Register row ${row.capId ?? '(unknown)'} has invalid or missing Status tag.`,
          });
          continue;
        }

        // APP is the whole-application context and is always valid even though it is not a
        // bounded context in the map (global capabilities use SPEC-APP-CAP-NNN).
        const rowContextLower = row.contextName.toLowerCase();
        if (knownContextNames.size > 0 && row.contextName && rowContextLower !== 'app' && !knownContextNames.has(rowContextLower)) {
          findings.push({
            level: 'warn',
            file: overviewRel,
            ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
            id: row.capId,
            code: 'spec-unknown-link',
            message: `Master Scope Register row ${row.capId ?? '(unknown)'} references unknown context "${row.contextName}".`,
          });
        }

        const linkedTokens = extractSpecTokens(row.linkedReqs);
        for (const tok of linkedTokens) {
          if (isExtId(tok)) referencedExtIds.add(tok);
        }
        const missingLinks = linkedTokens.filter(token => !activeDeclaredIds.has(token));
        const supersededLinks = missingLinks.filter(token => historicalDeclaredIds.has(token));
        const unknownLinks = missingLinks.filter(token => !historicalDeclaredIds.has(token));
        if (unknownLinks.length > 0) {
          findings.push({
            level: 'fail',
            file: overviewRel,
            ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
            id: row.capId,
            code: 'spec-broken-link',
            message: `Capability ${row.capId ?? '(unknown)'} references undeclared SPEC ID(s): ${unknownLinks.join(', ')}.`,
          });
        }
        if (supersededLinks.length > 0) {
          findings.push({
            level: 'fail',
            file: overviewRel,
            ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
            id: row.capId,
            code: 'spec-superseded-link',
            message: `Capability ${row.capId ?? '(unknown)'} references superseded SPEC ID(s): ${supersededLinks.join(', ')}. Link an active requirement instead.`,
          });
        }

        if (row.statusTag === 'mvp') {
          const rowReqTokens = linkedTokens.filter(
            token => activeDeclaredIds.has(token) && REQ_LIKE_SPEC_ID_RE.test(token),
          );
          const rowAcTokens = linkedTokens.filter(
            token => activeDeclaredIds.has(token) && isAcId(token),
          );
          // A linked AC only counts when it verifies one of the row's requirements: an AC for
          // a different requirement made the capability look covered while nothing verified
          // its REQ. ACs whose metadata is unavailable (e.g. declared in the overview) are
          // kept, since the mismatch cannot be proven.
          const acVerifiesRowReq = (acId: string): boolean => {
            const ac = allAcRows.find(rowAc => rowAc.acId === acId);
            return !ac || ac.linkedReqIds.some(reqId => rowReqTokens.includes(reqId));
          };
          const hasDeclaredReq = rowReqTokens.length > 0;
          const hasDeclaredAc = rowAcTokens.some(acVerifiesRowReq);
          const mismatchedAcs = rowAcTokens.filter(acId => !acVerifiesRowReq(acId));
          if (mismatchedAcs.length > 0) {
            logDebug('[FIX] [MVP] capability links ACs that verify none of its requirements', {
              capId: row.capId,
              mismatchedAcs,
              rowReqTokens,
            });
          }
          if (!hasDeclaredReq || !hasDeclaredAc) {
            findings.push({
              level: 'fail',
              file: overviewRel,
              ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
              id: row.capId,
              code: 'spec-mvp-missing-links',
              message: !hasDeclaredReq
                ? `[MVP] capability ${row.capId ?? '(unknown)'} must link an existing REQ/INV/NFR in Linked Reqs.`
                : rowAcTokens.length > 0
                  ? `[MVP] capability ${row.capId ?? '(unknown)'} links acceptance criterion(s) ${mismatchedAcs.join(', ')} that verify none of its requirements (${rowReqTokens.join(', ')}); link an AC that verifies one of them.`
                  : `[MVP] capability ${row.capId ?? '(unknown)'} must link an existing AC in Linked Reqs.`,
            });
          }

          const cleanMilestone = row.targetMilestone.replace(/`/g, '').trim();
          if (!cleanMilestone) {
            findings.push({
              level: 'warn',
              file: overviewRel,
              ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
              id: row.capId,
              code: 'spec-roadmap-mismatch',
              message: `[MVP] capability ${row.capId ?? '(unknown)'} has no Target Milestone.`,
            });
          } else if (roadmapText && !/^(TBD|Backlog|Excluded|\[.*\])$/i.test(cleanMilestone)) {
            const foundInRoadmap = allKnownMilestones.length > 0
              ? resolveRoadmapMilestone(allKnownMilestones, cleanMilestone) !== undefined
              : containsMilestoneToken(roadmapText, cleanMilestone);
            if (!foundInRoadmap) {
              findings.push({
                level: 'warn',
                file: overviewRel,
                ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
                id: row.capId,
                code: 'spec-roadmap-mismatch',
                message: `Target Milestone "${cleanMilestone}" for ${row.capId ?? '(unknown)'} was not found in ROADMAP.md.`,
              });
            }
          }
        } else if (row.statusTag === 'ext') {
          if (isPlaceholderExtensionContract(row.extensionContract)) {
            const contract = normalizeExtensionContract(row.extensionContract);
            findings.push({
              level: 'fail',
              file: overviewRel,
              ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
              id: row.capId,
              code: 'spec-ext-missing-contract',
              message: `[Backlog + extension point] capability ${row.capId ?? '(unknown)'} must name a concrete Extension Contract (interface/port, event, DB column, enum value, or config hook); found ${contract ? `"${contract}"` : 'an empty value'}.`,
            });
          }
          const extTokens = linkedTokens.filter(
            token => activeDeclaredIds.has(token) && isExtId(token),
          );
          if (extTokens.length === 0) {
            findings.push({
              level: 'fail',
              file: overviewRel,
              ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
              id: row.capId,
              code: 'spec-ext-missing-links',
              message: `[Backlog + extension point] capability ${row.capId ?? '(unknown)'} must reference an existing SPEC-*-EXT-* contract in Linked Reqs.`,
            });
          } else {
            const hasExtAc = extTokens.some(extId =>
              allAcRows.some(
                ac => ac.linkedReqIds.includes(extId) && ac.category.toLowerCase() === 'extension-contract',
              ),
            );
            if (!hasExtAc) {
              findings.push({
                level: 'fail',
                file: overviewRel,
                ...optionalLineProp(row.capId ? findLineNumber(overviewContent, row.capId) : undefined),
                id: row.capId,
                code: 'spec-ext-missing-ac',
                message: `[Backlog + extension point] ${row.capId ?? '(unknown)'} lacks an Extension-Contract AC referencing ${extTokens.join(', ')}.`,
              });
            }
          }
        }
      }
    }
    if (roadmapText) {
      checkRoadmapAlignment(canonicalRoot, paths.roadmapPath, roadmapText, overviewScopeRows, findings, roadmapMilestones, completedMilestones);
    }
  }
  return overviewScopeRows;
}


interface FrontmatterGraphContext {
  idOwners: Map<string, string[]>;
  specIdOwners: Map<string, string[]>;
  frontmatterGraph: Map<string, SpecFrontmatter>;
  frontmatterByRel: Map<string, SpecFrontmatter | null>;
  fileHashes: Map<string, SpecCheckFileState>;
  specsDirRel: string;
  findings: SpecFinding[];
}

/**
 * Cross-file frontmatter validation: duplicate artifact/SPEC IDs, depends_on/affects targets
 * (unknown, superseded, self, repeated), supersedes integrity and dependency cycles.
 */
function validateFrontmatterGraph(context: FrontmatterGraphContext): void {
  const { idOwners, specIdOwners, frontmatterGraph, frontmatterByRel, fileHashes, specsDirRel, findings } = context;
  for (const [id, owners] of idOwners) {
    if (owners.length > 1) {
      const firstContent = fileHashes.get(owners[0])?.content ?? '';
      const line = firstContent ? findFrontmatterFieldLine(firstContent, 'id', id) : undefined;
      findings.push({
        level: 'fail',
        file: owners[0],
        ...(line !== undefined ? { line } : {}),
        id,
        code: 'spec-duplicate-artifact-id',
        message: `Duplicate frontmatter id "${id}" in ${owners.join(', ')}.`,
      });
    }
  }

  for (const [specId, owners] of specIdOwners) {
    if (owners.length > 1) {
      const firstContent = fileHashes.get(owners[0])?.content ?? '';
      const line = firstContent ? findLineNumber(firstContent, specId) : undefined;
      findings.push({
        level: 'fail',
        file: owners[0],
        ...(line !== undefined ? { line } : {}),
        id: specId,
        code: 'spec-duplicate-id',
        message: `Duplicate SPEC ID "${specId}" declared in ${owners.join(', ')}.`,
      });
    }
  }

  const dependencyAdjacency = new Map<string, string[]>();
  // The documented direction is `supersedes` on the replacement artifact; existing projects
  // may also declare it on the retired one. Accept either as long as the link is recorded.
  const supersedesTargets = new Set<string>();
  for (const fm of frontmatterByRel.values()) {
    if (!fm) continue;
    for (const target of fm.supersedes) supersedesTargets.add(target);
  }
  for (const [ownerFile, fm] of frontmatterByRel) {
    if (!fm?.id) continue;
    const id = fm.id;
    dependencyAdjacency.set(id, [...new Set([...(dependencyAdjacency.get(id) ?? []), ...fm.depends_on])]);
    const ownerContent = fileHashes.get(ownerFile)?.content ?? '';
    const ownerFileProp = { file: ownerFile };

    for (const dep of fm.depends_on) {
      const target = frontmatterGraph.get(dep);
      if (!target) {
        const line = ownerContent ? findFrontmatterFieldLine(ownerContent, 'depends_on', dep) : undefined;
        findings.push({
          level: 'fail',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-unknown-dependency',
          message: `depends_on references unknown spec artifact "${dep}".`,
        });
      } else if (fm.status?.toLowerCase() !== 'superseded' && target.status?.toLowerCase() === 'superseded') {
        const line = ownerContent ? findFrontmatterFieldLine(ownerContent, 'depends_on', dep) : undefined;
        findings.push({
          level: 'fail',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-depends-on-superseded',
          message: `Active spec "${id}" depends_on superseded spec "${dep}".`,
        });
      }
    }

    const seenAffects = new Set<string>();
    for (const ref of fm.affects) {
      const target = frontmatterGraph.get(ref);
      const line = ownerContent ? findFrontmatterFieldLine(ownerContent, 'affects', ref) : undefined;
      if (ref === id) {
        findings.push({
          level: 'fail',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-invalid-affects',
          message: `affects on "${id}" references itself.`,
        });
        continue;
      }
      if (seenAffects.has(ref)) {
        findings.push({
          level: 'warn',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-invalid-affects',
          message: `affects on "${id}" lists "${ref}" more than once.`,
        });
        continue;
      }
      seenAffects.add(ref);
      if (!target) {
        findings.push({
          level: 'warn',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-unknown-link',
          message: `Frontmatter link "${ref}" on "${id}" does not match any spec artifact in ${specsDirRel}.`,
        });
      } else if (fm.status?.toLowerCase() !== 'superseded' && target.status?.toLowerCase() === 'superseded') {
        findings.push({
          level: 'warn',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-affects-superseded',
          message: `Active spec "${id}" affects superseded spec "${ref}".`,
        });
      }
    }

    if (fm.status?.toLowerCase() === 'superseded') {
      if (fm.supersedes.length === 0 && !supersedesTargets.has(id)) {
        const line = ownerContent
          ? (findFrontmatterFieldLine(ownerContent, 'supersedes') ?? findFrontmatterFieldLine(ownerContent, 'status'))
          : undefined;
        findings.push({
          level: 'fail',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-invalid-supersedes',
          message: `Spec "${id}" has status: superseded but neither it nor any replacement declares a supersedes target.`,
        });
      }
    }

    // Validate supersedes targets on both retired specs and active replacements (documented direction).
    for (const targetId of fm.supersedes) {
      const target = frontmatterGraph.get(targetId);
      if (targetId === id || !target) {
        const line = ownerContent ? findFrontmatterFieldLine(ownerContent, 'supersedes', targetId) : undefined;
        findings.push({
          level: 'fail',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-invalid-supersedes',
          message: `Spec "${id}" supersedes invalid/unknown target "${targetId}".`,
        });
      } else if (fm.status?.toLowerCase() !== 'superseded' && target.status?.toLowerCase() !== 'superseded') {
        const line = ownerContent ? findFrontmatterFieldLine(ownerContent, 'supersedes', targetId) : undefined;
        findings.push({
          level: 'fail',
          ...ownerFileProp,
          ...(line !== undefined ? { line } : {}),
          id,
          code: 'spec-invalid-supersedes',
          message: `Spec "${id}" supersedes "${targetId}", which does not have status: superseded.`,
        });
      }
    }
  }

  for (const cycle of detectDependencyCycles(dependencyAdjacency)) {
    const cycleStart = cycle[0];
    const cycleFile = cycleStart ? idOwners.get(cycleStart)?.[0] : undefined;
    const cycleContent = cycleFile ? (fileHashes.get(cycleFile)?.content ?? '') : '';
    const cycleLine = cycleContent && cycle[1]
      ? findFrontmatterFieldLine(cycleContent, 'depends_on', cycle[1])
      : undefined;
    findings.push({
      level: 'fail',
      ...(cycleFile ? { file: cycleFile } : {}),
      ...(cycleLine !== undefined ? { line: cycleLine } : {}),
      ...(cycleStart ? { id: cycleStart } : {}),
      code: 'spec-dependency-cycle',
      message: `Specification dependency cycle detected: ${cycle.join(' -> ')}.`,
    });
  }
}


interface AcOwnershipContext {
  allAcRows: AcRow[];
  overviewRel?: string;
  overviewContextFileToId: Map<string, string>;
  fileHashes: Map<string, SpecCheckFileState>;
  findings: SpecFinding[];
}

/**
 * AC IDs carry their owning context; an AC declared under a different context (or a non-APP
 * AC in the overview) is a structural mistake that ID matching alone cannot see.
 */
function validateAcceptanceCriteriaOwnership(context: AcOwnershipContext): void {
  const { allAcRows, overviewRel, overviewContextFileToId, fileHashes, findings } = context;
  for (const ac of allAcRows) {
    const fileContextId = ac.file === overviewRel
      ? 'app'
      : (overviewContextFileToId.get(path.basename(ac.file).toLowerCase()) ??
          stripMdExtension(path.basename(ac.file)).replace(/^\d+-/, '')).toLowerCase();
    const acContextId = ac.acId.replace(/^SPEC-/, '').replace(/-AC-\d+$/, '').toLowerCase();
    if (acContextId === fileContextId) continue;
    const acContent = fileHashes.get(ac.file)?.content ?? '';
    findings.push({
      level: 'warn',
      file: ac.file,
      ...optionalLineProp(findLineNumber(acContent, ac.acId)),
      id: ac.acId,
      code: 'spec-ac-context-mismatch',
      message: `Acceptance criterion ${ac.acId} belongs to context "${acContextId.toUpperCase()}" but is declared in a "${fileContextId.toUpperCase()}" spec file.`,
    });
  }
}

interface ContextOverrideCheckContext {
  frontmatterByRel: Map<string, SpecFrontmatter | null>;
  fileHashes: Map<string, SpecCheckFileState>;
  activeDeclaredIds: Set<string>;
  historicalDeclaredIds: Set<string>;
  overviewRel?: string;
  findings: SpecFinding[];
}

/**
 * `overrides` on a context states that it departs from a global APP requirement. The target
 * must be an APP-context requirement and should resolve to a live declaration; an override
 * declared on the overview itself is meaningless because APP rules live there.
 */
function validateContextOverrides(context: ContextOverrideCheckContext): void {
  const { frontmatterByRel, fileHashes, activeDeclaredIds, historicalDeclaredIds, overviewRel, findings } = context;
  for (const [ownerFile, fm] of frontmatterByRel) {
    if (!fm || fm.overrides.length === 0) continue;
    const id = fm.id;
    const idLabel = id ?? ownerFile;
    const ownerContent = fileHashes.get(ownerFile)?.content ?? '';
    const ownerFileProp = { file: ownerFile };
    if (ownerFile === overviewRel) {
      findings.push({
        level: 'warn',
        ...ownerFileProp,
        ...optionalLineProp(findFrontmatterFieldLine(ownerContent, 'overrides', fm.overrides[0])),
        id,
        code: 'spec-invalid-override',
        message: `overrides on "${idLabel}" is declared in 00-overview.md; overrides belong on the context that departs from the global rule.`,
      });
    }
    const seenOverrides = new Set<string>();
    for (const ref of fm.overrides) {
      const line = findFrontmatterFieldLine(ownerContent, 'overrides', ref);
      if (!isAppRequirementId(ref)) {
        findings.push({
          level: 'fail',
          ...ownerFileProp,
          ...optionalLineProp(line),
          id,
          code: 'spec-invalid-override',
          message: `overrides on "${idLabel}" references "${ref}", but only global APP requirements (SPEC-APP-<KIND>-NNN) can be overridden.`,
        });
        continue;
      }
      if (seenOverrides.has(ref)) {
        findings.push({
          level: 'warn',
          ...ownerFileProp,
          ...optionalLineProp(line),
          id,
          code: 'spec-invalid-override',
          message: `overrides on "${idLabel}" lists "${ref}" more than once.`,
        });
        continue;
      }
      seenOverrides.add(ref);
      if (!activeDeclaredIds.has(ref)) {
        findings.push({
          level: 'warn',
          ...ownerFileProp,
          ...optionalLineProp(line),
          id,
          code: 'spec-invalid-override',
          message: historicalDeclaredIds.has(ref)
            ? `overrides on "${idLabel}" references superseded global requirement "${ref}".`
            : `overrides on "${idLabel}" references undeclared global requirement "${ref}".`,
        });
      }
    }
  }
}

/**
 * Validate ROADMAP.md milestone ordering and capability placement against the
 * 00-overview.md Master Scope Register. Findings are appended to `findings`.
 */
function checkRoadmapAlignment(
  canonicalRoot: string,
  roadmapPath: string,
  roadmapText: string,
  overviewScopeRows: ScopeRow[],
  findings: SpecFinding[],
  parsedMilestones?: RoadmapMilestoneEntry[],
  parsedCompletedMilestones?: RoadmapMilestoneEntry[],
): void {
  const milestoneEntries = parsedMilestones ?? parseRoadmapMilestones(roadmapText);
  const completedEntries = parsedCompletedMilestones ?? parseRoadmapCompletedMilestones(roadmapText);
  const resolvableEntries = [...milestoneEntries, ...completedEntries];

  if (milestoneEntries.length === 0) {
    logDebug('No milestone entries found for dependency-order check', { roadmap: roadmapPath });
    // A roadmap with checkboxes but no parsable milestone silently disables every
    // order/placement check; surface the format mismatch instead.
    if (/^\s*[-*+]\s*\[[ xX]\]\s+\S/m.test(roadmapText)) {
      findings.push({
        level: 'warn',
        file: normalizeRelPath(canonicalRoot, roadmapPath),
        code: 'spec-roadmap-mismatch',
        message: 'ROADMAP.md has checkbox entries but none match the milestone format (`- [ ] **Milestone Name** ...`); milestone order and scope checks were skipped.',
      });
    }
    return;
  }

  const roadmapRel = normalizeRelPath(canonicalRoot, roadmapPath);

  // An explicit `depends on <Milestone>` note must not point at a later active milestone.
  for (const entry of milestoneEntries) {
    if (entry.done) continue;
    const depNames = extractRoadmapMilestoneDependencies(entry.rawLine, milestoneEntries);
    for (const depName of depNames) {
      const dependency = resolveRoadmapMilestone(resolvableEntries, depName);
      if (!dependency) {
        findings.push({
          level: 'warn',
          file: roadmapRel,
          line: entry.line,
          code: 'spec-roadmap-mismatch',
          message: `Milestone "${entry.name}" depends on an unknown milestone "${depName}".`,
        });
        continue;
      }
      if (dependency.name === entry.name) {
        findings.push({
          level: 'warn',
          file: roadmapRel,
          line: entry.line,
          code: 'spec-milestone-dependency-order',
          message: `Milestone "${entry.name}" depends on itself; remove the self-dependency.`,
        });
        continue;
      }
      if (!dependency.done && dependency.order > entry.order) {
        findings.push({
          level: 'warn',
          file: roadmapRel,
          line: entry.line,
          code: 'spec-milestone-dependency-order',
          message: `Milestone "${entry.name}" depends on "${dependency.name}", but "${dependency.name}" is listed later in ROADMAP.md. Reorder them, or confirm the dependency is intentionally delivered in parallel.`,
        });
      }
    }
  }

  // When milestones carry `(Specs: ...)`, a capability must sit under the milestone its Target Milestone names,
  // and an unpromoted [Backlog]/[Out of Scope] capability must not enter an active milestone.
  const scopeRowByCap = new Map<string, ScopeRow>();
  for (const row of overviewScopeRows) {
    if (row.capId && !scopeRowByCap.has(row.capId)) scopeRowByCap.set(row.capId, row);
  }
  const milestoneForCap = new Map<string, string>();
  for (const entry of milestoneEntries) {
    const specsMatch = entry.rawLine.match(/\(Specs\s*:([^)]*)\)/i);
    if (!specsMatch) continue;
    for (const token of extractSpecTokens(specsMatch[1])) {
      if (!isCapId(token)) continue;
      const previousMilestone = milestoneForCap.get(token);
      if (previousMilestone && previousMilestone !== entry.name) {
        findings.push({
          level: 'warn',
          file: roadmapRel,
          line: entry.line,
          id: token,
          code: 'spec-roadmap-mismatch',
          message: `Capability "${token}" is listed under multiple milestones ("${previousMilestone}" and "${entry.name}"). Keep a single owning milestone.`,
        });
      }
      milestoneForCap.set(token, entry.name);

      const scopeRow = scopeRowByCap.get(token);
      if (
        !entry.done &&
        scopeRow &&
        (scopeRow.statusTag === 'backlog' || scopeRow.statusTag === 'out_of_scope')
      ) {
        const tag = scopeRow.statusTag === 'backlog' ? '[Backlog]' : '[Out of Scope]';
        findings.push({
          level: 'warn',
          file: roadmapRel,
          line: entry.line,
          id: token,
          code: 'spec-roadmap-mismatch',
          message: `Capability "${token}" is ${tag} in the Master Scope Register but is listed under active milestone "${entry.name}". Move it to a Backlog/Deferred milestone or promote it in the specification first.`,
        });
      }
    }
  }
  if (milestoneForCap.size > 0) {
    for (const row of overviewScopeRows) {
      if (!row.capId) continue;
      const listedMilestone = milestoneForCap.get(row.capId);
      const targetMilestone = row.targetMilestone.replace(/`/g, '').trim();
      if (!targetMilestone || /^(TBD|Backlog|Excluded|\[.*\])$/i.test(targetMilestone)) continue;
      const resolvedTarget = resolveRoadmapMilestone(milestoneEntries, targetMilestone);
      if (!listedMilestone) {
        if (row.statusTag === 'mvp' && resolvedTarget) {
          findings.push({
            level: 'warn',
            file: roadmapRel,
            line: resolvedTarget.line,
            id: row.capId,
            code: 'spec-roadmap-mismatch',
            message: `Capability "${row.capId}" has Target Milestone "${targetMilestone}" in 00-overview.md but is not listed under any milestone's (Specs: ...) in ROADMAP.md.`,
          });
        }
        continue;
      }
      const expectedName = resolvedTarget ? resolvedTarget.name : targetMilestone;
      if (listedMilestone.toLowerCase() !== expectedName.toLowerCase()) {
        findings.push({
          level: 'warn',
          file: roadmapRel,
          ...optionalLineProp(findLineNumber(roadmapText, row.capId)),
          id: row.capId,
          code: 'spec-roadmap-mismatch',
          message: `Capability "${row.capId}" is listed under milestone "${listedMilestone}" in ROADMAP.md but its Target Milestone is "${targetMilestone}".`,
        });
      }
    }
  }
}

interface ContextMilestoneOrderContext {
  roadmapText: string;
  overviewScopeRows: ScopeRow[];
  frontmatterByRel: Map<string, SpecFrontmatter | null>;
  fileHashes: Map<string, SpecCheckFileState>;
  contextFileToId: Map<string, string>;
  findings: SpecFinding[];
}

/**
 * Deterministic milestone-ordering check for declared context dependencies: a context scheduled
 * in an earlier milestone than a context it `depends_on` would invert the delivery order.
 * Domino effects without a frontmatter dependency stay a manual audit item.
 */
function checkContextMilestoneOrder(context: ContextMilestoneOrderContext): void {
  const { roadmapText, overviewScopeRows, frontmatterByRel, fileHashes, contextFileToId, findings } = context;
  const milestones = parseRoadmapMilestones(roadmapText);
  const completedMilestones = parseRoadmapCompletedMilestones(roadmapText);
  const allMilestones = [...milestones, ...completedMilestones];
  if (milestones.length === 0 && completedMilestones.length === 0) return;

  const contextAliases = new Map<string, Set<string>>();
  const contextIdToRel = new Map<string, string>();
  for (const [rel, fm] of frontmatterByRel) {
    if (!fm?.id || isOverviewSpecFile(rel)) continue;
    if (fm.status?.toLowerCase() === 'superseded') {
      logDebug('[FIX] Skipping superseded context in checkContextMilestoneOrder index', { file: rel, id: fm.id });
      continue;
    }
    const aliases = new Set<string>([
      fm.id.replace(/^spec-/i, '').toLowerCase(),
      stripMdExtension(path.basename(rel)).replace(/^\d+-/, '').toLowerCase(),
    ]);
    const mapped = contextFileToId.get(path.basename(rel).toLowerCase());
    if (mapped) aliases.add(mapped.toLowerCase());
    contextAliases.set(rel, aliases);
    contextIdToRel.set(fm.id, rel);
  }

  const milestoneForRel = (rel: string): RoadmapMilestoneEntry | undefined => {
    const aliases = contextAliases.get(rel);
    if (!aliases) return undefined;
    let earliest: RoadmapMilestoneEntry | undefined;
    for (const row of overviewScopeRows) {
      if (row.statusTag !== 'mvp' || !aliases.has(row.contextName.toLowerCase())) continue;
      const target = row.targetMilestone.replace(/`/g, '').trim();
      if (!target || /^(TBD|Backlog|Excluded|\[.*\])$/i.test(target)) continue;
      const resolved = resolveRoadmapMilestone(allMilestones, target);
      if (!resolved) continue;
      if (!earliest || resolved.order < earliest.order) earliest = resolved;
    }
    return earliest;
  };

  for (const [rel, fm] of frontmatterByRel) {
    if (!fm?.id || isOverviewSpecFile(rel) || fm.status?.toLowerCase() === 'superseded') continue;
    const ownMilestone = milestoneForRel(rel);
    if (!ownMilestone || ownMilestone.done) continue;
    const content = fileHashes.get(rel)?.content ?? '';
    for (const depId of fm.depends_on) {
      const depRel = contextIdToRel.get(depId);
      if (!depRel) continue;
      const depMilestone = milestoneForRel(depRel);
      if (!depMilestone || depMilestone.done || depMilestone.order <= ownMilestone.order) continue;
      findings.push({
        level: 'warn',
        file: rel,
        ...optionalLineProp(findFrontmatterFieldLine(content, 'depends_on', depId)),
        id: fm.id,
        code: 'spec-milestone-dependency-order',
        message: `Context "${fm.id}" is scheduled in milestone "${ownMilestone.name}" but depends_on "${depId}", whose milestone "${depMilestone.name}" is listed later in ROADMAP.md. Reorder milestones or confirm parallel delivery.`,
      });
    }
  }
}

interface ContextLayerExtensionsContext {
  canonicalRoot: string;
  contextPaths: string[];
  fileHashes: Map<string, SpecCheckFileState>;
  parsedSectionsByRel: Map<string, MarkdownSection[]>;
  overviewCaps: Map<string, OverviewCapEntry>;
  hasActiveOverview: boolean;
  contextFileToId: Map<string, string>;
  referencedExtIds: Set<string>;
  findings: SpecFinding[];
}

/**
 * Validate context Layer 3 CAP references against the 00-overview.md Master Scope Register.
 * Returns capability ownership across active context files.
 */
function checkContextLayerExtensions(context: ContextLayerExtensionsContext): Map<string, string[]> {
  const {
    canonicalRoot,
    contextPaths,
    fileHashes,
    parsedSectionsByRel,
    overviewCaps,
    hasActiveOverview,
    contextFileToId,
    referencedExtIds,
    findings,
  } = context;
  const contextCapOwners = new Map<string, string[]>();
  const contextCapRowSeen = new Map<string, number>();
  for (const absPath of contextPaths) {
    const rel = normalizeRelPath(canonicalRoot, absPath);
    const meta = fileHashes.get(rel);
    if (!meta || meta.status?.toLowerCase() === 'superseded') continue;
    const content = meta.content;
    const sections = parsedSectionsByRel.get(rel) ?? extractSectionsOutsideFences(content);
    const extSection = findSection(sections, 'extensions', /Layer 3\s*[—–-]\s*Extensions/i);
    const parsedCtxScope = parseScopeTableRows(extSection, false);
    for (const row of parsedCtxScope.rows) {
      for (const tok of extractSpecTokens(row.linkedReqs)) {
        if (isExtId(tok)) referencedExtIds.add(tok);
      }
      if (row.statusTag === 'ext' && isPlaceholderExtensionContract(row.extensionContract)) {
        const contract = normalizeExtensionContract(row.extensionContract);
        findings.push({
          level: 'fail',
          file: rel,
          ...optionalLineProp(row.capId ? findLineNumber(content, row.capId) : undefined),
          id: row.capId,
          code: 'spec-ext-missing-contract',
          message: `Layer 3 [Backlog + extension point] row ${row.capId ?? '(unknown)'} must name a concrete Extension Contract (interface/port, event, DB column, enum value, or config hook); found ${contract ? `"${contract}"` : 'an empty value'}.`,
        });
      }
      if (!row.capId || !isCapId(row.capId)) continue;
      const owners = contextCapOwners.get(row.capId) ?? [];
      if (!owners.includes(rel)) {
        contextCapOwners.set(row.capId, [...owners, rel]);
      }
      const rowKey = `${rel}\0${row.capId}`;
      const rowSeenCount = (contextCapRowSeen.get(rowKey) ?? 0) + 1;
      contextCapRowSeen.set(rowKey, rowSeenCount);
      if (rowSeenCount === 2) {
        findings.push({
          level: 'fail',
          file: rel,
          ...optionalLineProp(findLineNumber(content, row.capId)),
          id: row.capId,
          code: 'spec-duplicate-id',
          message: `Duplicate capability row "${row.capId}" in Layer 3 of "${rel}".`,
        });
      }
      const overviewCap = overviewCaps.get(row.capId);
      if (hasActiveOverview && !overviewCap) {
        findings.push({
          level: 'fail',
          file: rel,
          ...optionalLineProp(findLineNumber(content, row.capId)),
          id: row.capId,
          code: 'spec-unknown-cap',
          message: `Context references capability "${row.capId}" not listed in 00-overview.md Master Scope Register.`,
        });
      } else if (overviewCap && row.statusTag && overviewCap.statusTag && overviewCap.statusTag !== row.statusTag) {
        findings.push({
          level: 'fail',
          file: rel,
          ...optionalLineProp(findLineNumber(content, row.capId)),
          id: row.capId,
          code: 'spec-cap-status-mismatch',
          message: `Capability "${row.capId}" status disagrees with 00-overview.md Master Scope Register.`,
        });
      }
      // 00-overview.md is the single source of truth; Layer 3 must mirror its definition.
      if (overviewCap && rowSeenCount === 1) {
        const rowLineProp = optionalLineProp(findLineNumber(content, row.capId));
        const overviewLinked = new Set(extractSpecTokens(overviewCap.linkedReqs));
        const contextLinked = new Set(extractSpecTokens(row.linkedReqs));
        const onlyOverview = [...overviewLinked].filter(tok => !contextLinked.has(tok)).sort(compareCodePoints);
        const onlyContext = [...contextLinked].filter(tok => !overviewLinked.has(tok)).sort(compareCodePoints);
        if (onlyOverview.length > 0 || onlyContext.length > 0) {
          const details = [
            onlyOverview.length > 0 ? `missing in Layer 3: ${onlyOverview.join(', ')}` : '',
            onlyContext.length > 0 ? `extra in Layer 3: ${onlyContext.join(', ')}` : '',
          ].filter(Boolean).join('; ');
          findings.push({
            level: 'fail',
            file: rel,
            ...rowLineProp,
            id: row.capId,
            code: 'spec-cap-definition-mismatch',
            message: `Capability "${row.capId}" Linked Reqs disagree with 00-overview.md Master Scope Register (${details}).`,
          });
        }
        if (overviewCap.statusTag === 'ext' || row.statusTag === 'ext') {
          const overviewContract = normalizeExtensionContract(overviewCap.extensionContract);
          const contextContract = normalizeExtensionContract(row.extensionContract);
          if (overviewContract !== contextContract) {
            findings.push({
              level: 'fail',
              file: rel,
              ...rowLineProp,
              id: row.capId,
              code: 'spec-cap-definition-mismatch',
              message: `Capability "${row.capId}" Extension Contract "${contextContract || '—'}" disagrees with Master Scope Register "${overviewContract || '—'}".`,
            });
          }
        }
        if (overviewCap.contextName) {
          const expectedContextNames = new Set<string>();
          if (meta.id) expectedContextNames.add(meta.id.replace(/^SPEC-/i, '').toLowerCase());
          expectedContextNames.add(stripMdExtension(path.basename(rel)).replace(/^\d+-/, '').toLowerCase());
          const mappedContextId = contextFileToId.get(path.basename(rel).toLowerCase());
          if (mappedContextId) expectedContextNames.add(mappedContextId.toLowerCase());
          if (!expectedContextNames.has(overviewCap.contextName.toLowerCase())) {
            findings.push({
              level: 'fail',
              file: rel,
              ...rowLineProp,
              id: row.capId,
              code: 'spec-cap-definition-mismatch',
              message: `Capability "${row.capId}" is attributed to context "${overviewCap.contextName}" in 00-overview.md but defined in "${rel}" (expected ${[...expectedContextNames].join(' or ')}).`,
            });
          }
        }
      }
    }
  }
  return contextCapOwners;
}

interface AcceptanceCriteriaCoverageContext {
  overviewScopeRows: ScopeRow[];
  allAcRows: AcRow[];
  specIdOwners: Map<string, string[]>;
  fileHashes: Map<string, SpecCheckFileState>;
  referencedExtIds: Set<string>;
  activeDeclaredIds: Set<string>;
  historicalDeclaredIds: Set<string>;
  findings: SpecFinding[];
}

/**
 * Require an AC per active requirement, a capability per extension contract, and
 * resolvable requirement links on every AC.
 */
function checkAcceptanceCriteriaCoverage(context: AcceptanceCriteriaCoverageContext): void {
  const {
    overviewScopeRows,
    allAcRows,
    specIdOwners,
    fileHashes,
    referencedExtIds,
    activeDeclaredIds,
    historicalDeclaredIds,
    findings,
  } = context;

  // Every active requirement should be covered by at least one acceptance criterion.
  const scopeBuckets = collectScopeTokenBuckets(overviewScopeRows, allAcRows);
  const reqIdsWithAcs = new Set(allAcRows.flatMap(ac => ac.linkedReqIds));
  for (const [specId, owners] of specIdOwners) {
    if (!REQ_LIKE_SPEC_ID_RE.test(specId) || reqIdsWithAcs.has(specId)) continue;
    // Deferred/excluded requirements are intentionally unimplemented until promoted.
    if (!scopeBuckets.active.has(specId) && (scopeBuckets.backlog.has(specId) || scopeBuckets.outOfScope.has(specId))) {
      continue;
    }
    // Marker-retired (`[Superseded by ...]`) and file-superseded declarations are historical.
    if (!activeDeclaredIds.has(specId)) continue;
    const activeOwner = owners.find(ownerRel => fileHashes.get(ownerRel)?.status?.toLowerCase() !== 'superseded');
    if (!activeOwner) continue;
    const ownerContent = fileHashes.get(activeOwner)?.content ?? '';
    findings.push({
      level: 'warn',
      file: activeOwner,
      ...optionalLineProp(findLineNumber(ownerContent, specId)),
      id: specId,
      code: 'spec-orphan-requirement',
      message: `Requirement "${specId}" has no acceptance criterion referencing it.`,
    });
  }

  // Extension contracts exist only as seams for a capability; an unreferenced one is dead scope.
  for (const [specId, owners] of specIdOwners) {
    if (!isExtId(specId) || referencedExtIds.has(specId)) continue;
    if (!activeDeclaredIds.has(specId)) continue;
    const activeOwner = owners.find(ownerRel => fileHashes.get(ownerRel)?.status?.toLowerCase() !== 'superseded');
    if (!activeOwner) continue;
    const ownerContent = fileHashes.get(activeOwner)?.content ?? '';
    findings.push({
      level: 'warn',
      file: activeOwner,
      ...optionalLineProp(findLineNumber(ownerContent, specId)),
      id: specId,
      code: 'spec-orphan-extension',
      message: `Extension contract "${specId}" is not referenced by any capability row.`,
    });
  }

  // Validate that every AC links at least one active REQ/INV/NFR/EXT ID and that all links resolve.
  for (const ac of allAcRows) {
    const acLine = findLineNumber(fileHashes.get(ac.file)?.content ?? '', ac.acId);
    const lineProp = acLine !== undefined ? { line: acLine } : {};
    const requirementLinks = ac.linkedReqIds.filter(reqId => TRACE_REQ_LIKE_SPEC_ID_RE.test(reqId));
    if (requirementLinks.length === 0) {
      findings.push({
        level: 'fail',
        file: ac.file,
        ...lineProp,
        id: ac.acId,
        code: 'spec-ac-missing-links',
        message: `Acceptance criterion ${ac.acId} does not link any requirement (REQ/INV/NFR/EXT); every AC must verify at least one requirement.`,
      });
    }
    for (const reqId of ac.linkedReqIds.filter(id => !activeDeclaredIds.has(id))) {
      const superseded = historicalDeclaredIds.has(reqId);
      findings.push({
        level: 'fail',
        file: ac.file,
        ...lineProp,
        id: ac.acId,
        code: superseded ? 'spec-superseded-link' : 'spec-broken-link',
        message: superseded
          ? `Acceptance criterion ${ac.acId} references superseded requirement "${reqId}"; link an active requirement instead.`
          : `Acceptance criterion ${ac.acId} references undeclared requirement(s): ${reqId}.`,
      });
    }
  }
}

interface PlanSpecIntegrityContext {
  canonicalRoot: string;
  paths: SpecPaths;
  specsDirRel: string;
  requiredPolicy: boolean;
  findings: SpecFinding[];
  fileHashes: Map<string, SpecCheckFileState>;
  overviewStatus?: string;
  overviewPath?: string;
  overviewScopeRows: ScopeRow[];
  allAcRows: AcRow[];
  declaredIds: Set<string>;
}

/**
 * Check active plans for missing Spec Context (under required), missing refs,
 * unpinned/invalid metadata, drift, superseded and draft status.
 */
async function checkPlanSpecIntegrity(
  context: PlanSpecIntegrityContext,
): Promise<SpecPlanDriftEntry[]> {
  const {
    canonicalRoot,
    paths,
    specsDirRel,
    requiredPolicy,
    findings,
    fileHashes,
    overviewStatus,
    overviewPath,
    overviewScopeRows,
    allAcRows,
    declaredIds,
  } = context;
  const plans: SpecPlanDriftEntry[] = [];
  const brokenPlanSymlinks: string[] = [];
  const planFiles = await collectActivePlanFiles(canonicalRoot, paths, brokenPlanSymlinks);
  for (const broken of brokenPlanSymlinks) {
    findings.push({
      level: 'warn',
      file: normalizeRelPath(canonicalRoot, broken),
      code: 'spec-broken-symlink',
      message: 'Plan symlink target is missing (broken symlink); the file is ignored.',
    });
  }
  const policyGateLevel: 'fail' | 'warn' = requiredPolicy ? 'fail' : 'warn';
  const hasActiveNonSupersededSpecs = [...fileHashes.values()].some(
    v => v.status?.toLowerCase() !== 'superseded',
  );
  const overviewIsSuperseded = overviewStatus?.toLowerCase() === 'superseded';
  const hasActiveSpecSuite = Boolean(overviewPath) && !overviewIsSuperseded && hasActiveNonSupersededSpecs;
  if (overviewIsSuperseded) {
    const activeContextCount = [...fileHashes.entries()].filter(
      ([rel, v]) =>
        !isOverviewSpecFile(rel) && v.status?.toLowerCase() !== 'superseded',
    ).length;
    findings.push({
      level: policyGateLevel,
      code: 'spec-inactive-dir',
      message: activeContextCount > 0
        ? `00-overview.md is superseded in "${specsDirRel}", leaving no active specification registry (${activeContextCount} non-superseded context file(s) remain).`
        : `No active non-superseded specifications remain in "${specsDirRel}".`,
    });
  }
  const planContents = await readTextFilesMap(planFiles);
  const hasDeferredScopeRows = overviewScopeRows.some(
    row => row.statusTag === 'backlog' || row.statusTag === 'out_of_scope',
  );
  const baseKnownSpecFiles = [...fileHashes.keys()];
  const phaseContentCache = new Map<string, string>();
  for (const planFileAbs of planFiles) {
    const planRel = normalizeRelPath(canonicalRoot, planFileAbs);
    const planContent = planContents.get(planFileAbs);
    if (planContent === undefined) {
      findings.push({
        level: 'fail',
        file: planRel,
        code: 'spec-context-invalid',
        message: `Plan file "${planRel}" could not be read; its ## Spec Context pins cannot be verified.`,
      });
      continue;
    }
    const refs = parsePlanSpecContext(planContent, { knownSpecFiles: baseKnownSpecFiles });
    const isStandaloneFastOrFix =
      isSameProjectPath(planFileAbs, paths.planPath) || isSameProjectPath(planFileAbs, paths.fixPlanPath);

    const specContextSectionLines = findSpecContextSectionLines(planContent);
    const specContextSectionCount = specContextSectionLines.length;
    if (specContextSectionCount > 1) {
      findings.push({
        level: 'fail',
        file: planRel,
        line: specContextSectionLines[1],
        code: 'spec-context-invalid',
        message: `Plan contains ${specContextSectionCount} ## Spec Context sections; only the first is checked. Merge them into one.`,
      });
    }

    const needsPlanTokens = hasDeferredScopeRows || refs.length > 0;
    const planTokens = needsPlanTokens
      ? await readPlanAndPhaseTokens(canonicalRoot, planFileAbs, planContent, phaseContentCache)
      : undefined;

    if (hasDeferredScopeRows && planTokens) {
      const scopeLeaks = findPlanScopeLeaks(overviewScopeRows, allAcRows, planTokens);
      for (const leak of scopeLeaks) {
        const leakLocation = findPlanLeakLocation(planRel, planContent, leak.matchedTokens, planTokens.phaseFiles);
        findings.push({
          level: 'fail',
          file: leakLocation.file,
          ...(leakLocation.line !== undefined ? { line: leakLocation.line } : {}),
          id: leak.capId,
          code: 'spec-scope-leak',
          message: formatScopeLeakMessage(leak, leakLocation),
        });
      }
    }

    if (planTokens) {
      const pinnedTokens = new Set([...planTokens.inScopeTokens, ...planTokens.reservedExtTokens]);
      for (const tok of pinnedTokens) {
        if (!declaredIds.has(tok)) {
          findings.push({
            level: 'warn',
            file: planRel,
            code: 'spec-context-invalid',
            message: `## Spec Context references undeclared SPEC ID "${tok}".`,
          });
        }
      }
      if (overviewScopeRows.length > 0) {
        for (const mismatch of findPlanGuardrailMismatches(overviewScopeRows, allAcRows, planTokens)) {
          findings.push({
            level: 'warn',
            file: planRel,
            code: 'spec-context-invalid',
            message: mismatch.kind === 'deferred'
              ? `Plan defers "${mismatch.token}" (${mismatch.reason}) but it is not a [Backlog] item in 00-overview.md.`
              : `Plan excludes "${mismatch.token}" (${mismatch.reason}) but it is not [Out of Scope] in 00-overview.md.`,
          });
        }
      }
    }

    if (!isStandaloneFastOrFix && refs.length === 0 && hasActiveSpecSuite) {
      // A present section with unparseable entries is a different problem from a missing
      // section: report it under every policy. A missing section follows the configured policy.
      if (specContextSectionCount === 1) {
        findings.push({
          level: requiredPolicy ? 'fail' : 'warn',
          file: planRel,
          code: 'spec-context-invalid',
          message: `Plan "${planRel}" has a ## Spec Context section but no parseable pinned spec entries (expected \`- \`<path>.md\` (Version: ..., Status: ..., SHA256: ...)\`).`,
        });
      } else if (specContextSectionCount === 0 && (requiredPolicy || paths.specPolicy === 'recommended')) {
        findings.push({
          level: requiredPolicy ? 'fail' : 'warn',
          file: planRel,
          code: 'spec-context-missing',
          message: `Plan "${planRel}" is missing ## Spec Context (${requiredPolicy ? 'required' : 'recommended'} by workflow.spec_policy: ${paths.specPolicy}).`,
        });
      }
      continue;
    }

    const planFileHashes = new Map(fileHashes);
    const externalPinnedRels = new Set<string>();
    const { references, resolvedPinnedRels } = await evaluatePlanRefs(canonicalRoot, planContent, refs, {
      lookupCurrent: rel => planFileHashes.get(rel),
      storeCurrent: (rel, current) => {
        planFileHashes.set(rel, current);
        externalPinnedRels.add(rel);
        logDebug('Resolved external active spec reference in checkSpecs', { planRel, specFile: rel });
      },
      strictVersion: false,
      includeDraft: true,
    });
    recordEvaluatedPlanRefs(planRel, references, policyGateLevel, findings, plans);

    // An unresolved depends_on id cannot be pinned or verified. `pin --check` already fails
    // it; the audit used to stay silent for externally resolved pinned specs because they are
    // not part of the discovered frontmatter graph.
    const knownSpecIds = new Set(
      [...planFileHashes.values()].map(info => info.id).filter((id): id is string => Boolean(id)),
    );
    for (const rel of externalPinnedRels) {
      for (const depId of planFileHashes.get(rel)?.dependsOn ?? []) {
        if (knownSpecIds.has(depId)) continue;
        findings.push({
          level: policyGateLevel,
          file: planRel,
          code: 'spec-context-invalid',
          message: `Pinned spec "${rel}" declares depends_on "${depId}", which does not resolve to any spec in ${specsDirRel}; the pin closure cannot be verified.`,
        });
      }
    }

    for (const dep of findUnpinnedTransitiveDependencies(resolvedPinnedRels, planFileHashes)) {
      findings.push({
        level: policyGateLevel,
        file: planRel,
        code: 'spec-context-invalid',
        message: `Plan pins "${dep.requiredBy}" but not its transitive dependency "${dep.dependency}" (${dep.dependencyFile}); pin the dependency so its changes are detected as drift.`,
      });
      plans.push({
        planFile: planRel,
        specFile: dep.dependencyFile,
        state: 'unpinned',
      });
    }
  }
  return plans;
}

/**
 * Run deterministic read-only specification consistency, coverage, and plan-drift checks.
 */
export interface SpecCheckGateResult {
  strict: boolean;
  failOn: string[];
  exitCode: 0 | 1;
  failCount: number;
  warnCount: number;
  failOnCodes: Set<string>;
}

/**
 * Evaluate `--strict` and `--fail-on` promotion rules for a `SpecCheckReport` in core
 * so CLI and programmatic callers share identical validation and exit-code behavior.
 */
export function evaluateSpecCheckGate(
  report: Pick<SpecCheckReport, 'findings'>,
  options: { strict?: boolean; failOn?: string[] } = {},
): SpecCheckGateResult {
  const failOnCodes = new Set((options.failOn ?? []).map(code => code.trim().toLowerCase()).filter(Boolean));
  const knownFindingCodes = new Set<string>(SPEC_FINDING_CODES);
  for (const code of failOnCodes) {
    if (!knownFindingCodes.has(code)) {
      throw new Error(
        `Unknown --fail-on finding code "${code}" (see the Finding Codes section of docs/specs.md for the full list).`,
      );
    }
  }
  const failCount = report.findings.filter(f => f.level === 'fail').length;
  const warnCount = report.findings.filter(f => f.level === 'warn').length;
  const failOnHit = report.findings.some(f => failOnCodes.has(f.code.toLowerCase()));
  const strict = Boolean(options.strict);
  const shouldFail = strict ? failCount + warnCount > 0 : failCount > 0 || failOnHit;
  return {
    strict,
    failOn: [...failOnCodes].sort(),
    exitCode: shouldFail ? 1 : 0,
    failCount,
    warnCount,
    failOnCodes,
  };
}

export async function checkSpecs(projectDir: string, specsDirOverride?: string): Promise<SpecCheckReport> {
  // Check consumes only the discovery inventory: skip building the parsed project indexes.
  const { canonicalRoot, paths, specsDirExists, discovered } = await loadSpecProjectDiscovery(
    projectDir,
    specsDirOverride,
  );
  return checkSpecsWithContext(canonicalRoot, paths, specsDirExists, discovered);
}

/**
 * Produce a read-only scope & plan-drift summary for `paths.specs`.
 * Unlike `checkSpecs`, which reports escaping symlinks as `spec-path-escape` findings,
 * this summary throws because trustworthy counts cannot be produced from an escaped tree
 * or from spec files that cannot be read.
 */
export async function getSpecStatus(projectDir: string, specsDirOverride?: string): Promise<SpecStatusReport> {
  const model = await loadSpecProject(projectDir, specsDirOverride);
  const { canonicalRoot, paths, specsDirExists, discovered } = model;
  assertDiscoveredSpecsReadable(canonicalRoot, discovered, 'getSpecStatus');
  const check = await checkSpecsWithContext(canonicalRoot, paths, specsDirExists, discovered);

  return {
    specsDir: check.specsDir,
    active: Boolean(model.activeOverview),
    overviewId: model.overview?.frontmatter?.id,
    overviewVersion: check.overviewVersion,
    overviewStatus: check.overviewStatus,
    overviewUpdated: model.overview?.frontmatter?.updated,
    contexts: check.contexts,
    plans: check.plans,
  };
}
