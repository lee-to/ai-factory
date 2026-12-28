import path from 'path';
import fs from 'fs-extra';
import * as semver from 'semver';
import type { ParsedPlanSpecRef, SpecPaths } from './types.js';
import { readTextFile } from '../../utils/fs.js';
import { logDebug } from './log.js';
import { SPEC_HASH_NORMALIZATION_VERSION } from './hashing.js';
import {
  compareCodePoints,
  countMarkerOccurrences,
  extractInlineHeadingSectionTags,
  scanMarkdownLines,
  SECTION_MARKER_RE,
  stripInlineCodeSpans,
} from './markdown.js';
import { SHA256_HEX_RE, extractSpecTokens } from './ids.js';
import { isInsideProject, isSameProjectPath, normalizeRelPath } from './paths.js';
import { matchSpecContextScopeSource, type SpecContextScopeSource } from './plan-context.js';

export const TASK_HEADING_RE =
  /^ {0,3}##\s+(?:\d+\.\s*)?(?:Tasks?|Fix Checklist)(?=\s|$|:)/i;

const PHASE_INDEX_HEADING_RE =
  /^ {0,3}##\s+(?:\d+\.\s*)?(?:Phase Index)(?=\s|$|:)/i;

const PHASE_TASK_HEADING_NUM_RE =
  /^ {0,3}##\s+(?:Task)\s+(\d+)\b/i;

const CHECKBOX_TASK_NUM_RE =
  /^\s*[-*+]\s+\[([ xX])\]\s+(?:Task)\s+(\d+)\b/i;

/**
 * Locate the 1-based line numbers of `## Spec Context` headings outside fenced code blocks and HTML comments.
 * More than one section is ambiguous: readers parse only the first, so a stale commented-out duplicate
 * must not count.
 */
export function findSpecContextSectionLines(planContent: string): number[] {
  return scanMarkdownLines(planContent)
    .filter(entry => !entry.inFence && /^ {0,3}##\s+Spec Context(?:\s|$|[:：])/i.test(entry.outside))
    .map(entry => entry.lineNo);
}

/**
 * Bullet region that follows a `Specs:` line inside `## Spec Context`. Only entries in this
 * region are spec references; preserved notes after the scope lines are not. Returns null when
 * the section has no `Specs:` line so hand-written sections keep the lenient full-section scan.
 */
export function findSpecContextRefRegion(
  scanned: Array<{ inFence: boolean; outside: string }>,
  headingIndex: number,
): { start: number; end: number } | null {
  if (headingIndex < 0) return null;
  let specsIndex = -1;
  for (let i = headingIndex + 1; i < scanned.length; i += 1) {
    const entry = scanned[i];
    if (!entry.inFence && /^ {0,3}#{1,2}\s+/.test(entry.outside)) return null;
    if (!entry.inFence && /^Specs:\s*$/i.test(entry.outside.trim())) {
      specsIndex = i;
      break;
    }
  }
  if (specsIndex < 0) return null;

  let end = scanned.length;
  for (let i = specsIndex + 1; i < scanned.length; i += 1) {
    const entry = scanned[i];
    if (entry.inFence) continue;
    const line = entry.outside;
    if (/^ {0,3}#{1,2}\s+/.test(line)) {
      end = i;
      break;
    }
    if (line.trim() === '' || /^\s*[-*+]\s+/.test(line)) continue;
    end = i;
    break;
  }
  return { start: specsIndex + 1, end };
}

/**
 * Shared connector pattern separating multiple pinned spec references on one bullet line
 * (e.g. ``- `a.md` (...) + `b.md` (...)``). Shared by `parsePlanSpecContext` and `pinPlanSpecContext`
 * so the parser and writer never disagree on which references belong to `Specs:`.
 */
export const SPEC_CONTEXT_REF_CONNECTOR_RE = /^\s*(?:[,;+]\s+(?:and\s+)?|and\s+)/i;

/** True when `trailing` begins with a connector followed by another backticked `.md` reference. */
export function hasChainedSpecContextRef(trailing: string): boolean {
  const connector = trailing.match(SPEC_CONTEXT_REF_CONNECTOR_RE);
  if (!connector) return false;
  return /^`[^`]+\.md`/i.test(trailing.slice(connector[0].length));
}

/**
 * Parse pinned `## Spec Context` references from a plan markdown file (ignoring fenced code blocks and HTML comments).
 */
export function parsePlanSpecContext(
  planContent: string,
  options: { knownSpecFiles?: Iterable<string> } = {},
): ParsedPlanSpecRef[] {
  const knownSpecFiles = new Set(
    [...(options.knownSpecFiles ?? [])].map(file => file.replaceAll('\\', '/').replace(/^\.\//, '')),
  );
  const scanned = scanMarkdownLines(planContent);
  const headingIndex = scanned.findIndex(
    entry => !entry.inFence && /^ {0,3}##\s+Spec Context(?:\s|$|[:：])/i.test(entry.outside),
  );
  if (headingIndex < 0) return [];

  const refRegion = findSpecContextRefRegion(scanned, headingIndex);
  const scanStart = refRegion ? refRegion.start : headingIndex + 1;
  const scanEnd = refRegion ? refRegion.end : scanned.length;

  const refs: ParsedPlanSpecRef[] = [];
  for (let i = scanStart; i < scanEnd; i += 1) {
    const entry = scanned[i];
    // H1 closes ## Spec Context just like ## does, matching pinPlanSpecContext.
    if (!entry.inFence && /^ {0,3}#{1,2}\s+/.test(entry.outside)) break;
    if (entry.inFence) continue;
    const line = entry.outside;
    const bulletPrefix = line.match(/^\s*[-*+]\s+/);
    if (!bulletPrefix) continue;
    const rest = line.slice(bulletPrefix[0].length);

    const pushRef = (rawFile: string, meta: string): void => {
      const specFile = rawFile.replaceAll('\\', '/');
      // Without a `Specs:` region, entries carrying pin metadata are references, and so are
      // paths that resolve to existing spec files (an unpinned ref must still be checked).
      // A bare `- \`docs/note.md\`` bullet is a note, not a pin.
      if (
        refRegion === null &&
        !/(?:Version|Status|SHA256|Norm):/i.test(meta) &&
        !knownSpecFiles.has(specFile.replace(/^\.\//, ''))
      ) {
        return;
      }
      const versionMatch = meta.match(/Version:\s*([^,\s)]+)/i);
      const statusMatch = meta.match(/Status:\s*([A-Za-z0-9_-]+)/i);
      const shaTokenMatch = meta.match(/SHA256:\s*([^,\s)]+)/i);
      const normMatch = meta.match(/Norm:\s*([^,\s)]+)/i);
      const rawSha256 = shaTokenMatch?.[1]?.trim();
      const pinnedSha256 = rawSha256 && SHA256_HEX_RE.test(rawSha256) ? rawSha256.toLowerCase() : undefined;
      refs.push({
        specFile,
        pinnedVersion: versionMatch?.[1]?.trim(),
        pinnedStatus: statusMatch?.[1]?.toLowerCase(),
        pinnedSha256,
        rawSha256,
        normalizationVersion: normMatch?.[1]?.trim(),
        hasMetadataBlock: Boolean(meta),
      });
    };

    // One bullet may pin several specs: `- \`a.md\` (...) and \`b.md\` (...)`.
    // Only connector-joined refs continue the list, so a note mentioning a second `.md` file
    // is not silently promoted to a pin.
    let cursor = 0;
    let parsedOnLine = false;
    while (cursor <= rest.length) {
      const slice = rest.slice(cursor);
      const connector = parsedOnLine ? slice.match(SPEC_CONTEXT_REF_CONNECTOR_RE) : null;
      if (parsedOnLine && !connector) break;
      const offset = connector ? connector[0].length : 0;
      const match = slice.slice(offset).match(/^`([^`]+\.md)`(?:\s*\(([^)]*)\))?/i);
      if (!match) break;
      cursor += offset + match[0].length;
      parsedOnLine = true;
      pushRef(match[1], match[2] ?? '');
    }
    if (parsedOnLine) continue;

    // Lenient fallback for hand-written entries without backticks (`- path/to/spec.md (Version: …)`).
    const lenient = rest.match(/^([^\s`]+\.md)\s*(?:\(([^)]*)\))?\s*$/i);
    if (lenient) pushRef(lenient[1], lenient[2] ?? '');
  }
  return refs;
}

const NEGATIVE_GUARDRAIL_LINE_RE =
  /^\s*(?:[-*+]\s*(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?(?:Deferred\s*\(Backlog\)|Excluded\s*\(Out of Scope\)|Out of Scope|Deferred|Excluded):/i;
const ACTIVE_NEGATIVE_TRIGGER_RE =
  /(?:\b(?:do|does|did|must|should|shall|will|would|can|could|may|might)\s+not\s+(?:implement|add|create|ship|include|introduce|touch)\b|won't\s+(?:implement|add|ship)\b|can't\s+(?:implement|add)\b|cannot\s+(?:implement|add)\b|never\s+(?:implement|add|ship)\b|don't\s+(?:implement|add)\b|doesn't\s+(?:implement|add)\b|didn't\s+(?:implement|add)\b|\b(?:but|except)\s+not\b|\bwithout\b|\bskip(?:ping)?\b)/iu;
// Passive prohibitions put the subject before the trigger ("SPEC-X must not be implemented"),
// so the clause holding the trigger must not count as positive scope.
const PASSIVE_NEGATIVE_TRIGGER_RE =
  /(?:\b(?:must|should|shall|will|would|can|could|may|might)\s+not\s+(?:be\s+|get\s+)?(?:implemented|added|created|shipped|included|introduced|touched)\b|won't\s+be\s+(?:implemented|added|created|shipped|included|introduced|touched)\b|can't\s+be\s+(?:implemented|added|created|shipped|included|introduced|touched)\b|cannot\s+be\s+(?:implemented|added|created|shipped|included|introduced|touched)\b|never\s+(?:be\s+)?(?:implemented|added|created|shipped|included|introduced|touched)\b)/iu;
const CLAUSE_BOUNDARY_RE =
  /(?:[.!?;](?=\s|$)|[,;]?\s*\b(?:but|however|yet|although|whereas|instead)\b\s*)/gi;
const CLAUSE_SPLIT_RE =
  /([.!?;](?=\s|$)|,?\s*\b(?:but|however|yet|although|whereas|instead)\b\s*|,?\s*\b(?:and)\b\s*)/gi;
const MODAL_OBLIGATION_RE = /\b(?:must|shall|should|will|would|can|could|may|might)\b/i;

function firstAtOrAfter(sorted: number[], target: number): number | undefined {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return sorted[lo];
}

/**
 * Split a line into independently-classifiable clauses. Contrastive boundaries always split;
 * `and` splits only when the following clause carries its own modal obligation, so
 * "Do not implement X and Y" keeps Y inside the negation while
 * "X must not be implemented and Y must be implemented" yields a positive second clause.
 */
function splitIntoClauses(line: string): string[] {
  // Collapse whitespace runs before splitting: the separator regex backtracks over `\s*`, which
  // is quadratic on crafted runs (a 1 MB line of spaces hangs the whole spec command). After
  // collapsing, every run is one character and the same regex is linear. Clauses only feed
  // classification and token extraction, so the lost spacing carries no meaning.
  line = line.replace(/\s+/g, ' ');
  // Do not treat the `.` in a leading numbered list marker (`1. ...`) as a sentence boundary,
  // otherwise `"1. Do not implement X"` splits into `["1", "Do not implement X"]`.
  const leadingNumMarkerEnd = line.match(/^\s*\d+\.(?=\s|$)/)?.[0].length ?? 0;
  const clauses: string[] = [];
  let last = 0;
  CLAUSE_SPLIT_RE.lastIndex = 0;
  // Precompute sentence boundaries and modal positions once. The per-separator tail check
  // used to rescan the rest of the line, which is quadratic on crafted ` and ` runs.
  const sentenceBoundaries: number[] = [];
  for (let i = leadingNumMarkerEnd; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '.' || ch === '!' || ch === '?' || ch === ';') sentenceBoundaries.push(i);
  }
  const modalPositions: number[] = [];
  const modalScanRe = new RegExp(MODAL_OBLIGATION_RE.source, 'gi');
  for (const modalMatch of line.matchAll(modalScanRe)) {
    if (modalMatch.index !== undefined) modalPositions.push(modalMatch.index);
  }
  let match: RegExpExecArray | null;
  while ((match = CLAUSE_SPLIT_RE.exec(line)) !== null) {
    if (match.index < leadingNumMarkerEnd) continue;
    const separator = match[1];
    if (/^(?:,?\s*)(?:and)\s*$/i.test(separator)) {
      const tailStart = match.index + separator.length;
      const tailEnd = firstAtOrAfter(sentenceBoundaries, tailStart) ?? line.length;
      const nextModal = firstAtOrAfter(modalPositions, tailStart);
      if (nextModal === undefined || nextModal >= tailEnd) continue;
    }
    clauses.push(line.slice(last, match.index));
    last = match.index + separator.length;
  }
  clauses.push(line.slice(last));
  return clauses.filter(clause => clause.trim() !== '');
}

function classifyClause(clause: string): { isNegative: boolean; positivePrefix: string } {
  if (NEGATIVE_GUARDRAIL_LINE_RE.test(clause)) {
    return { isNegative: true, positivePrefix: '' };
  }
  const normalizedClause = clause.replace(/\u2019/g, "'");
  const activeMatch = normalizedClause.match(ACTIVE_NEGATIVE_TRIGGER_RE);
  const passiveMatch = normalizedClause.match(PASSIVE_NEGATIVE_TRIGGER_RE);
  const activeIndex = activeMatch?.index ?? -1;
  const passiveIndex = passiveMatch?.index ?? -1;
  if (activeIndex < 0 && passiveIndex < 0) {
    return { isNegative: false, positivePrefix: clause };
  }
  const triggerIndex = passiveIndex >= 0 && (activeIndex < 0 || passiveIndex <= activeIndex)
    ? passiveIndex
    : activeIndex;
  const prefix = clause.slice(0, triggerIndex);
  // Active imperatives negate what follows ("Implement X, but do not implement Y" keeps X);
  // passive prohibitions negate their own clause, so keep only earlier clauses.
  if (triggerIndex !== passiveIndex) {
    return { isNegative: true, positivePrefix: prefix };
  }
  let boundaryEnd = -1;
  for (const boundary of prefix.matchAll(CLAUSE_BOUNDARY_RE)) {
    boundaryEnd = boundary.index + boundary[0].length;
  }
  if (boundaryEnd < 0) {
    // "Implement X while caching must not be implemented": the passive prohibition governs
    // its own subject clause, so keep what precedes the coordinating word instead of dropping
    // the whole prefix (the positive mention would otherwise vanish).
    const coordination = [...prefix.matchAll(/\b(?:while|and|so|but|whereas)\b/gi)].pop();
    if (coordination?.index !== undefined) boundaryEnd = coordination.index;
  }
  return { isNegative: true, positivePrefix: boundaryEnd >= 0 ? prefix.slice(0, boundaryEnd) : '' };
}

function splitPositivePrefixBeforeNegative(line: string): { isNegative: boolean; positivePrefix: string } {
  let isNegative = false;
  const positive: string[] = [];
  for (const clause of splitIntoClauses(line)) {
    const classified = classifyClause(clause);
    if (classified.isNegative) isNegative = true;
    if (classified.positivePrefix.trim()) positive.push(classified.positivePrefix.trim());
  }
  return { isNegative, positivePrefix: positive.join(' ') };
}

function isSkippedChecklistH2(headingLine: string): boolean {
  return /^ {0,3}##\s+(?:\d+\.\s*)?(?:Spec Context|Research Context|Requirements Reconciliation|Out of Scope|Deferred|Excluded|Definition of Done|Phase Risks|Risks)(?=$|[\s:：])/i.test(
    headingLine.trim(),
  );
}

function isNegativeSpecSubheading(line: string): boolean {
  return /^ {0,3}#{3,6}\s+(?:Out of Scope|Deferred|Excluded)(?=$|[\s:：])/i.test(line.trim());
}

interface PositivePlanLineMatch {
  lineNo: number;
  line: string;
  source: SpecContextScopeSource | 'task' | 'out-of-section-note';
  taskState: 'done' | 'pending' | null;
  tokens: string[];
}

/** Visual indentation width, expanding tabs to 4-column stops like CommonMark. */
function measureIndent(line: string): number {
  let columns = 0;
  for (const ch of line) {
    if (ch === ' ') {
      columns += 1;
    } else if (ch === '\t') {
      columns += 4 - (columns % 4);
    } else {
      break;
    }
  }
  return columns;
}

function measureColumns(text: string): number {
  let columns = 0;
  for (const ch of text) {
    if (ch === '\t') {
      columns += 4 - (columns % 4);
    } else {
      columns += 1;
    }
  }
  return columns;
}

interface PlanScanState {
  seenH2: boolean;
  inSpecContext: boolean;
  inTaskSection: boolean;
  inSkippedH2: boolean;
  currentH2HasTag: boolean;
  currentH2HasBodyContent: boolean;
  inNegativeSubheading: boolean;
  negativeBulletIndent: number | null;
  phaseTaskState: 'done' | 'pending' | null;
  currentTaskState: 'done' | 'pending' | null;
  outOfSectionCheckboxIndent: number | null;
  specContextSource: SpecContextScopeSource | null;
  pendingTaskTag: boolean;
}

function createInitialPlanScanState(): PlanScanState {
  return {
    seenH2: false,
    inSpecContext: false,
    inTaskSection: false,
    inSkippedH2: false,
    currentH2HasTag: false,
    currentH2HasBodyContent: false,
    inNegativeSubheading: false,
    negativeBulletIndent: null,
    phaseTaskState: null,
    currentTaskState: null,
    outOfSectionCheckboxIndent: null,
    specContextSource: null,
    pendingTaskTag: false,
  };
}

function applyPlanH2Heading(
  state: PlanScanState,
  line: string,
  trimmed: string,
  lineNo: number,
  onMatch: (match: PositivePlanLineMatch) => boolean | void,
  taskStateByNumber?: Map<number, 'done' | 'pending'>,
  inlineHeadingTags: string[] = extractInlineHeadingSectionTags(trimmed),
): boolean {
  state.seenH2 = true;
  state.negativeBulletIndent = null;
  state.inNegativeSubheading = false;
  const phaseTaskMatch = trimmed.match(PHASE_TASK_HEADING_NUM_RE);
  state.phaseTaskState = phaseTaskMatch
    ? (taskStateByNumber?.get(Number(phaseTaskMatch[1])) ?? null)
    : null;
  state.currentTaskState = state.phaseTaskState;
  state.outOfSectionCheckboxIndent = null;
  state.specContextSource = null;
  state.inSpecContext = /^ {0,3}##\s+Spec Context(?:\s|$|[:：])/i.test(trimmed);
  state.inSkippedH2 = !state.inSpecContext && isSkippedChecklistH2(trimmed);
  const inlineTasksTag = inlineHeadingTags.includes('tasks');
  state.currentH2HasTag = Boolean(state.pendingTaskTag || inlineHeadingTags.length > 0);
  state.currentH2HasBodyContent = false;
  state.inTaskSection =
    !state.inSpecContext &&
    !state.inSkippedH2 &&
    (state.pendingTaskTag || inlineTasksTag || TASK_HEADING_RE.test(trimmed));
  state.pendingTaskTag = false;
  if (state.inTaskSection) {
    const { positivePrefix } = splitPositivePrefixBeforeNegative(line);
    const tokens = extractSpecTokens(positivePrefix);
    if (tokens.length > 0) {
      logDebug('Scanning task H2 heading for positive spec tokens', { heading: trimmed });
      if (onMatch({ lineNo, line, source: 'task', taskState: state.currentTaskState, tokens })) {
        return true;
      }
    }
  }
  return false;
}

function scanPositivePlanBodyLine(
  state: PlanScanState,
  activeLine: string,
  activeTrimmed: string,
  lineNo: number,
  onMatch: (match: PositivePlanLineMatch) => boolean | void,
): boolean {
  if (state.inSpecContext) {
    const source = matchSpecContextScopeSource(activeTrimmed);
    if (source) {
      state.specContextSource = source;
      const tokens = extractSpecTokens(activeLine);
      if (tokens.length > 0 && onMatch({ lineNo, line: activeLine, source, taskState: null, tokens })) {
        return true;
      }
      return false;
    }
    // Multi-line scope lists (`In-Scope Requirements:` followed by bullets) continue the last
    // label; without this a `[Backlog]` reference on its own bullet bypasses the leak gate.
    if (state.specContextSource) {
      if (/^ {0,3}#{1,6}\s+/.test(activeTrimmed)) {
        state.specContextSource = null;
        return false;
      }
      if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(activeLine)) {
        const tokens = extractSpecTokens(activeLine);
        if (tokens.length > 0 && onMatch({ lineNo, line: activeLine, source: state.specContextSource, taskState: null, tokens })) {
          return true;
        }
        return false;
      }
      if (activeTrimmed !== '') state.specContextSource = null;
    }
    return false;
  }

  if (/^ {0,3}#{3,6}\s+/.test(activeTrimmed)) {
    state.negativeBulletIndent = null;
    state.currentTaskState = state.phaseTaskState;
    state.outOfSectionCheckboxIndent = null;
    state.inNegativeSubheading = isNegativeSpecSubheading(activeTrimmed);
    if (!state.inSkippedH2 && !state.inNegativeSubheading && state.inTaskSection) {
      const { positivePrefix } = splitPositivePrefixBeforeNegative(activeLine);
      const tokens = extractSpecTokens(positivePrefix);
      if (tokens.length > 0 && onMatch({ lineNo, line: activeLine, source: 'task', taskState: state.currentTaskState, tokens })) {
        return true;
      }
    }
    return false;
  }

  if (state.inSkippedH2 || state.inNegativeSubheading) {
    return false;
  }

  const indent = measureIndent(activeLine);
  if (state.negativeBulletIndent !== null) {
    if (indent > state.negativeBulletIndent) {
      return false;
    }
    state.negativeBulletIndent = null;
  }

  const checkboxMatch = activeLine.match(/^\s*[-*+]\s+\[([ xX])\]/);
  const { isNegative, positivePrefix } = splitPositivePrefixBeforeNegative(activeLine);
  if (isNegative) {
    // Only suppress children and skip task-state updates when no positive content remains after
    // stripping the list/checkbox prefix; mixed lines like `- [x] Flow (do not implement X)` still
    // govern their indented sub-bullets.
    const positiveContent = positivePrefix
      .replace(/^\s*(?:[-*+]|\d+[.)])(?:\s+\[[ xX]\])?(?:\s+|$)/, '')
      .trim();
    if (!positiveContent) {
      if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(activeLine)) {
        state.negativeBulletIndent = indent;
      }
      if (!state.inTaskSection && (state.outOfSectionCheckboxIndent === null || indent <= state.outOfSectionCheckboxIndent)) {
        state.outOfSectionCheckboxIndent = null;
      }
      logDebug('[FIX] Suppressing pure negative plan bullet and indented children', { lineNo, indent });
      return false;
    }
    logDebug('[FIX] Keeping positive content and children for mixed negative plan bullet', {
      lineNo,
      indent,
      positiveContent,
    });
  }

  if (checkboxMatch) {
    if (state.inTaskSection) {
      state.currentTaskState = checkboxMatch[1].toLowerCase() === 'x' ? 'done' : 'pending';
      state.outOfSectionCheckboxIndent = null;
    } else {
      // A checkbox outside Tasks is an ordinary mention: it must not flip task done/pending
      // state, and it must not count as implementation evidence for spec tokens.
      state.outOfSectionCheckboxIndent = indent;
      return false;
    }
    const tokens = extractSpecTokens(positivePrefix);
    return tokens.length > 0 && Boolean(onMatch({ lineNo, line: activeLine, source: 'task', taskState: state.currentTaskState, tokens }));
  } else if (state.outOfSectionCheckboxIndent !== null && indent > state.outOfSectionCheckboxIndent) {
    // Indented sub-bullet/continuation under an out-of-section checklist item is scanned only
    // for scope leaks (`out-of-section-note`), never as `task` coverage in `traceSpecs`.
    const tokens = extractSpecTokens(positivePrefix);
    if (tokens.length > 0) {
      logDebug('[FIX] Emitting out-of-section-note tokens for leak detection only (excluded from task coverage)', {
        lineNo,
        tokens,
      });
      return Boolean(onMatch({ lineNo, line: activeLine, source: 'out-of-section-note', taskState: null, tokens }));
    }
    return false;
  } else {
    state.outOfSectionCheckboxIndent = null;
    if (!state.inTaskSection) {
      return false;
    }
    if (indent === 0) {
      // Reset task checkbox state on any unindented non-checkbox line (including plain prose).
      if (state.currentTaskState !== state.phaseTaskState) {
        logDebug('[FIX] Resetting checkbox task state on indent-0 non-checkbox line', { line: activeTrimmed });
      }
      state.currentTaskState = state.phaseTaskState;
    }
    const tokens = extractSpecTokens(positivePrefix);
    return tokens.length > 0 && Boolean(onMatch({ lineNo, line: activeLine, source: 'task', taskState: state.currentTaskState, tokens }));
  }
}

/**
 * Single shared markdown state machine over plan/phase content outside fenced code blocks,
 * skipping `Deferred (Backlog)` / `Excluded (Out of Scope)` guardrails, skipped H2 sections,
 * negative subheadings, and negative mentions (`Do not implement ...`, etc.).
 */
function scanPositivePlanContent(
  content: string,
  onMatch: (match: PositivePlanLineMatch) => boolean | void,
  taskStateByNumber?: Map<number, 'done' | 'pending'>,
): void {
  const scanned = scanMarkdownLines(content);
  const state = createInitialPlanScanState();
  // CommonMark indented code blocks are examples, not plan content. `listContentIndent`
  // tracks the active list item's content column so only 4 spaces beyond it start a block.
  let listContentIndent = 0;
  let inIndentedCode = false;
  let previousLineBlank = true;
  let previousInFence = false;

  for (const entry of scanned) {
    if (entry.inFence) {
      state.pendingTaskTag = false;
      inIndentedCode = false;
      previousLineBlank = true;
      previousInFence = true;
      if (state.seenH2 && !state.inSpecContext) {
        state.currentH2HasBodyContent = true;
      }
      continue;
    }
    if (previousInFence) {
      previousInFence = false;
    }
    const lineNo = entry.lineNo;
    const line = entry.line;
    const trimmed = line.trim();
    const indent = measureIndent(line);

    if (trimmed === '') {
      previousLineBlank = true;
      continue;
    }
    if (inIndentedCode) {
      if (indent >= listContentIndent + 4) {
        previousLineBlank = false;
        continue;
      }
      inIndentedCode = false;
    } else if (previousLineBlank && indent >= listContentIndent + 4) {
      inIndentedCode = true;
      previousLineBlank = false;
      continue;
    }
    previousLineBlank = false;
    const listMarker = line.match(/^\s*(?:[-*+]|\d+[.)])\s+/);
    if (listMarker) {
      // Content column, not marker indentation: a "- " item's content starts at column 2,
      // so its indented code block starts at 6, not 4.
      listContentIndent = measureColumns(listMarker[0]);
    } else if (indent === 0) {
      listContentIndent = 0;
    }

    const wasInHtmlComment = Boolean(entry.startsInHtmlComment);
    const markerMatch = !wasInHtmlComment ? stripInlineCodeSpans(line).match(SECTION_MARKER_RE) : null;

    if (markerMatch) {
      const tag = markerMatch[1].toLowerCase();
      if (
        state.seenH2 &&
        !state.currentH2HasTag &&
        !state.currentH2HasBodyContent &&
        !state.inSpecContext &&
        !state.inSkippedH2
      ) {
        state.currentH2HasTag = true;
        state.pendingTaskTag = false;
        if (tag === 'tasks') {
          state.inTaskSection = true;
        }
      } else {
        state.pendingTaskTag = tag === 'tasks';
      }
      continue;
    }

    const activeLine = entry.outside;
    const activeTrimmed = activeLine.trim();

    if (/^#\s+/.test(activeTrimmed)) {
      // An H1 (e.g. `# Appendix`) closes any preceding `##` section such as `## Spec Context`.
      state.seenH2 = false;
      state.inSpecContext = false;
      state.inTaskSection = false;
      state.inSkippedH2 = false;
      state.currentH2HasTag = false;
      state.currentH2HasBodyContent = false;
      state.inNegativeSubheading = false;
      state.negativeBulletIndent = null;
      state.phaseTaskState = null;
      state.currentTaskState = null;
      state.outOfSectionCheckboxIndent = null;
      state.pendingTaskTag = false;
      continue;
    }

    if (/^##\s+/.test(activeTrimmed)) {
      const inlineHeadingTags = extractInlineHeadingSectionTags(line, wasInHtmlComment);
      if (applyPlanH2Heading(state, activeLine, activeTrimmed, lineNo, onMatch, taskStateByNumber, inlineHeadingTags)) {
        return;
      }
      continue;
    }

    if (trimmed !== '') {
      state.pendingTaskTag = false;
      if (activeTrimmed !== '') {
        state.currentH2HasBodyContent = true;
      }
    }

    if (activeTrimmed === '') {
      continue;
    }

    if (scanPositivePlanBodyLine(state, activeLine, activeTrimmed, lineNo, onMatch)) {
      return;
    }
  }
}

/**
 * Extract positive `SPEC-*` tokens and checklist completion state from a plan and its ultra phase files,
 * excluding `Deferred (Backlog)`, `Excluded (Out of Scope)`, and negative mentions.
 */
export interface PlanTokenRecord {
  planRel: string;
  inScopeTokens: Set<string>;
  reservedExtTokens: Set<string>;
  deferredTokens: Set<string>;
  excludedTokens: Set<string>;
  taskAndPhaseTokens: Set<string>;
  outOfSectionNoteTokens: Set<string>;
  doneTokens: Set<string>;
  pendingTokens: Set<string>;
  phaseFiles: Array<{ fileRel: string; content: string }>;
}

export async function readPlanAndPhaseTokens(
  canonicalRoot: string,
  planFileAbs: string,
  planContentOverride?: string,
  phaseContentCache?: Map<string, string>,
): Promise<PlanTokenRecord> {
  const content = planContentOverride ?? await readTextFile(planFileAbs);
  if (content === null) {
    throw new Error(`Unable to read plan file "${planFileAbs}".`);
  }
  const planRel = normalizeRelPath(canonicalRoot, planFileAbs);
  const inScopeTokens = new Set<string>();
  const reservedExtTokens = new Set<string>();
  const deferredTokens = new Set<string>();
  const excludedTokens = new Set<string>();
  const taskAndPhaseTokens = new Set<string>();
  const outOfSectionNoteTokens = new Set<string>();
  const doneTokens = new Set<string>();
  const pendingTokens = new Set<string>();
  const phaseFiles: Array<{ fileRel: string; content: string }> = [];

  const collectFromContent = (
    fileContent: string,
    includeSpecContext: boolean,
    taskStateByNumber?: Map<number, 'done' | 'pending'>,
  ): void => {
    scanPositivePlanContent(fileContent, match => {
      if (match.source === 'in-scope') {
        if (includeSpecContext) {
          for (const tok of match.tokens) inScopeTokens.add(tok);
        }
        return;
      }
      if (match.source === 'ext-reserved') {
        if (includeSpecContext) {
          for (const tok of match.tokens) reservedExtTokens.add(tok);
        }
        return;
      }
      if (match.source === 'deferred') {
        if (includeSpecContext) {
          for (const tok of match.tokens) deferredTokens.add(tok);
        }
        return;
      }
      if (match.source === 'excluded') {
        if (includeSpecContext) {
          for (const tok of match.tokens) excludedTokens.add(tok);
        }
        return;
      }
      if (match.source === 'out-of-section-note') {
        for (const tok of match.tokens) outOfSectionNoteTokens.add(tok);
        return;
      }
      for (const tok of match.tokens) {
        taskAndPhaseTokens.add(tok);
        if (match.taskState === 'done') {
          doneTokens.add(tok);
        } else if (match.taskState === 'pending') {
          pendingTokens.add(tok);
        }
      }
    }, taskStateByNumber);
  };

  collectFromContent(content, true);
  logDebug('Scanned plan task sections with unified positive scanner', {
    planRel,
    taskTokens: taskAndPhaseTokens.size,
  });

  // For ultra bundles (`.../index.md`), also scan direct child phase markdown files inside the bundle directory.
  if (path.basename(planFileAbs).toLowerCase() === 'index.md') {
    const bundleDir = path.dirname(planFileAbs);
    const canonicalBundleDir = await fs.realpath(bundleDir);
    const indexScanned = scanMarkdownLines(content);
    const taskStateByNumber = new Map<number, 'done' | 'pending'>();
    for (const entry of indexScanned) {
      if (entry.inFence) continue;
      const taskCheckboxMatch = entry.outside.match(CHECKBOX_TASK_NUM_RE);
      if (taskCheckboxMatch) {
        const num = Number(taskCheckboxMatch[2]);
        const nextState = taskCheckboxMatch[1].toLowerCase() === 'x' ? 'done' : 'pending';
        // Preserve pending if a numbered task somehow appears both pending and done.
        if (taskStateByNumber.get(num) !== 'pending') {
          taskStateByNumber.set(num, nextState);
        }
      }
    }
    // Only the Phase Index registry is authoritative: HTML-commented entries must not pull a
    // phase back into coverage, and links elsewhere in index.md are prose, not a phase list.
    let phaseIndexBody = '';
    let inPhaseIndex = false;
    let phaseIndexHasBody = false;
    let pendingPhaseIndexTag = false;
    let lastNonEmptyOutside = '';
    for (const entry of indexScanned) {
      if (entry.inFence) continue;
      const trimmed = entry.line.trim();
      const outsideTrimmed = entry.outside.trim();
      const markerMatch = !entry.startsInHtmlComment ? stripInlineCodeSpans(entry.line).match(SECTION_MARKER_RE) : null;
      if (/^ {0,3}##\s+/.test(outsideTrimmed)) {
        const inlineTags = extractInlineHeadingSectionTags(entry.line, entry.startsInHtmlComment);
        inPhaseIndex =
          pendingPhaseIndexTag ||
          inlineTags.includes('phase-index') ||
          PHASE_INDEX_HEADING_RE.test(outsideTrimmed);
        phaseIndexHasBody = false;
        pendingPhaseIndexTag = false;
        lastNonEmptyOutside = outsideTrimmed;
        continue;
      }
      if (/^ {0,3}#\s+/.test(outsideTrimmed)) {
        inPhaseIndex = false;
        phaseIndexHasBody = false;
        pendingPhaseIndexTag = false;
        lastNonEmptyOutside = outsideTrimmed;
        continue;
      }
      if (markerMatch && markerMatch[1].toLowerCase() === 'phase-index') {
        if (!inPhaseIndex && !phaseIndexHasBody) {
          // Support post-heading `<!-- aif:section:phase-index -->` immediately after `## Phases`.
          // Only activates the preceding heading when no body content appeared yet; otherwise
          // acts as a pre-heading tag for the next `##` heading.
          if (/^ {0,3}##\s+/.test(lastNonEmptyOutside)) {
            inPhaseIndex = true;
            pendingPhaseIndexTag = false;
            continue;
          }
        }
        pendingPhaseIndexTag = true;
        continue;
      }
      if (trimmed !== '' && outsideTrimmed !== '') {
        pendingPhaseIndexTag = false;
        phaseIndexHasBody = true;
      }
      if (inPhaseIndex) {
        phaseIndexBody += `${entry.outside}\n`;
      }
      if (outsideTrimmed !== '') {
        lastNonEmptyOutside = outsideTrimmed;
      }
    }
    const linkSource = phaseIndexBody;
    if (!linkSource.trim()) {
      logDebug('Ultra plan index has no Phase Index section; skipping phase files', { planRel });
    }
    const linkMatches = [...linkSource.matchAll(/\]\(([^)#]+\.md)(?:#[^)]*)?\)/gi)];
    const seen = new Set<string>();
    for (const m of linkMatches) {
      let decodedHref = m[1];
      try {
        decodedHref = decodeURIComponent(m[1]);
      } catch {
        // Keep raw href when percent-encoding is malformed.
      }
      const targetAbs = path.resolve(bundleDir, decodedHref);
      if (!isSameProjectPath(path.dirname(targetAbs), bundleDir) || path.basename(targetAbs).toLowerCase() === 'index.md') {
        continue;
      }
      if (!await fs.pathExists(targetAbs)) {
        logDebug('[FIX] Skipping missing phase file linked from Phase Index', { planRel, href: m[1] });
        continue;
      }
      let canonicalTarget: string;
      try {
        canonicalTarget = await fs.realpath(targetAbs);
      } catch {
        continue;
      }
      if (
        !isInsideProject(canonicalRoot, canonicalTarget) ||
        !isInsideProject(canonicalBundleDir, canonicalTarget) ||
        path.dirname(canonicalTarget) !== canonicalBundleDir ||
        seen.has(canonicalTarget)
      ) {
        continue;
      }
      seen.add(canonicalTarget);
      const cachedPhaseText = phaseContentCache?.get(canonicalTarget);
      const phaseText = cachedPhaseText ?? await readTextFile(canonicalTarget);
      if (!phaseText) continue;
      if (phaseContentCache && cachedPhaseText === undefined) {
        phaseContentCache.set(canonicalTarget, phaseText);
      }
      phaseFiles.push({
        fileRel: normalizeRelPath(canonicalRoot, canonicalTarget),
        content: phaseText,
      });
      collectFromContent(phaseText, false, taskStateByNumber);
    }
  }

  return {
    planRel,
    inScopeTokens,
    reservedExtTokens,
    deferredTokens,
    excludedTokens,
    taskAndPhaseTokens,
    outOfSectionNoteTokens,
    doneTokens,
    pendingTokens,
    phaseFiles,
  };
}

export interface PlanScopeLeak {
  capId: string;
  statusTag: 'backlog' | 'out_of_scope';
  matchedTokens: string[];
}

export function findPlanLeakLineInContent(
  planContent: string,
  matchedTokens: string[],
): number | undefined {
  const tokenSet = new Set(matchedTokens);
  if (tokenSet.size === 0) return undefined;

  let matchedLine: number | undefined;
  scanPositivePlanContent(planContent, match => {
    if (
      (match.source === 'in-scope' || match.source === 'task' || match.source === 'out-of-section-note') &&
      match.tokens.some(t => tokenSet.has(t))
    ) {
      matchedLine = match.lineNo;
      return true;
    }
    return false;
  });
  return matchedLine;
}

/**
 * Locate the primary file and 1-based line number of a positive scope-leak reference across
 * a plan entrypoint and any scanned ultra phase files, plus any additional matching phase files.
 */
export function findPlanLeakLocation(
  planRel: string,
  planContent: string,
  matchedTokens: string[],
  phaseFiles: Array<{ fileRel: string; content: string }> = [],
): { file: string; line?: number; additionalFiles: string[] } {
  const matches: Array<{ file: string; line: number }> = [];
  const entrypointLine = findPlanLeakLineInContent(planContent, matchedTokens);
  if (entrypointLine !== undefined) {
    matches.push({ file: planRel, line: entrypointLine });
  }
  for (const phase of phaseFiles) {
    const phaseLine = findPlanLeakLineInContent(phase.content, matchedTokens);
    if (phaseLine !== undefined) {
      matches.push({ file: phase.fileRel, line: phaseLine });
    }
  }
  if (matches.length > 0) {
    const [primary, ...rest] = matches;
    if (primary.file !== planRel) {
      logDebug('Resolved spec-scope-leak location in ultra phase file', {
        planRel,
        phaseFile: primary.file,
        line: primary.line,
        additionalFiles: rest.map(m => m.file),
      });
    }
    return {
      file: primary.file,
      line: primary.line,
      additionalFiles: rest.map(m => m.file),
    };
  }
  return { file: planRel, additionalFiles: [] };
}

/**
 * Format a deterministic `spec-scope-leak` finding/warning message, noting additional phase files when multiple match.
 */
export function formatScopeLeakMessage(
  leak: PlanScopeLeak,
  leakLocation: { additionalFiles?: string[] },
): string {
  const scopeLabel = leak.statusTag === 'backlog' ? '[Backlog]' : '[Out of Scope]';
  const extra =
    leakLocation.additionalFiles && leakLocation.additionalFiles.length > 0
      ? ` (also referenced in ${leakLocation.additionalFiles.join(', ')})`
      : '';
  return `Plan references ${scopeLabel} item ${leak.capId} (${leak.matchedTokens.join(', ')}) without promotion${extra}.`;
}

export async function collectActivePlanFiles(
  canonicalRoot: string,
  paths: SpecPaths,
  brokenSymlinks?: string[],
): Promise<string[]> {
  const planFiles = new Set<string>();
  if (await fs.pathExists(paths.planPath)) {
    planFiles.add(paths.planPath);
  }
  if (await fs.pathExists(paths.fixPlanPath)) {
    planFiles.add(paths.fixPlanPath);
  }
  if (await fs.pathExists(paths.plansDir)) {
    const entries = await fs.readdir(paths.plansDir, { withFileTypes: true });
    for (const entry of entries) {
      if ((entry.isFile() || entry.isSymbolicLink()) && /\.md$/i.test(entry.name)) {
        const candidatePath = path.join(paths.plansDir, entry.name);
        let canonicalPlan: string;
        try {
          canonicalPlan = await fs.realpath(candidatePath);
        } catch {
          const linkStat = await fs.lstat(candidatePath).catch(() => null);
          if (linkStat?.isSymbolicLink()) {
            const rel = normalizeRelPath(canonicalRoot, candidatePath);
            logDebug('[FIX] Broken plan symlink skipped during plan discovery', { file: rel });
            brokenSymlinks?.push(candidatePath);
            continue;
          }
          continue;
        }
        if (!isInsideProject(canonicalRoot, canonicalPlan)) {
          logDebug('Skipping escaping plan symlink in plansDir', { file: entry.name });
          continue;
        }
        const stat = await fs.stat(canonicalPlan).catch(() => null);
        if (!stat?.isFile()) continue;
        // Apply the same canonical entrypoint shapes as spec pin: configured plan/fix plan,
        // a direct child plan, or a valid ultra bundle index. Raw filename membership alone
        // would let a plans-dir alias smuggle a phase file (or arbitrary markdown) into discovery.
        const isConfiguredEntrypoint = isSameProjectPath(canonicalPlan, paths.planPath) || isSameProjectPath(canonicalPlan, paths.fixPlanPath);
        const isDirectChild = isSameProjectPath(path.dirname(canonicalPlan), paths.plansDir);
        if (!isConfiguredEntrypoint && !isDirectChild) {
          const isBundleIndex =
            path.basename(canonicalPlan).toLowerCase() === 'index.md' &&
            isSameProjectPath(path.dirname(path.dirname(canonicalPlan)), paths.plansDir);
          const indexContent = isBundleIndex ? await readTextFile(canonicalPlan) : null;
          if (!indexContent || countMarkerOccurrences(indexContent, '<!-- aif:plan-mode:ultra -->') !== 1) {
            logDebug('Skipping plan alias outside canonical plan shapes in plansDir', {
              file: entry.name,
              canonicalPlan,
            });
            continue;
          }
        }
        planFiles.add(canonicalPlan);
      } else if (entry.isDirectory() || entry.isSymbolicLink()) {
        const candidateDir = path.join(paths.plansDir, entry.name);
        let canonicalDir: string;
        try {
          canonicalDir = await fs.realpath(candidateDir);
        } catch {
          continue;
        }
        if (!isInsideProject(canonicalRoot, canonicalDir)) {
          logDebug('Skipping escaping plan directory symlink in plansDir', { dir: entry.name });
          continue;
        }
        // Directory aliases may point anywhere inside the project: the bundle-shape check below
        // (index.md as a direct child with exactly one ultra marker) is what decides whether the
        // target is a plan bundle, so `plans/x -> docs/` cannot smuggle a non-bundle directory in.
        const dirStat = await fs.stat(canonicalDir).catch(() => null);
        if (!dirStat?.isDirectory()) continue;

        const indexPath = path.join(canonicalDir, 'index.md');
        if (await fs.pathExists(indexPath)) {
          let canonicalIndex: string;
          try {
            canonicalIndex = await fs.realpath(indexPath);
          } catch {
            continue;
          }
          if (
            !isInsideProject(canonicalRoot, canonicalIndex) ||
            path.dirname(canonicalIndex) !== canonicalDir
          ) {
            continue;
          }
          const indexContent = await readTextFile(canonicalIndex);
          if (indexContent && countMarkerOccurrences(indexContent, '<!-- aif:plan-mode:ultra -->') === 1) {
            planFiles.add(canonicalIndex);
          }
        }
      }
    }
  }
  return [...planFiles].sort(compareCodePoints);
}

/**
 * Read multiple files in parallel and return a map of path -> text content for readable files.
 */
export async function readTextFilesMap(filePaths: string[]): Promise<Map<string, string>> {
  const entries = await Promise.all(
    filePaths.map(async filePath => [filePath, await readTextFile(filePath)] as const),
  );
  const result = new Map<string, string>();
  for (const [filePath, content] of entries) {
    if (content !== null) {
      result.set(filePath, content);
    }
  }
  return result;
}

export interface EvaluatedPlanSpecPin {
  hasValidPinFormat: boolean;
  isUnverifiedOrUnpinned: boolean;
  isMalformedMetadata: boolean;
  isSuperseded: boolean;
  isDraft: boolean;
  isDrifted: boolean;
  isVersionStale: boolean;
  state: 'ok' | 'drift' | 'draft' | 'superseded' | 'unpinned' | 'invalid';
}

/**
 * Shared pin-metadata and drift state machine used by both `checkSpecs` and `checkPlanSpecPins`.
 */
function versionsEqual(pinned: string, current: string): boolean {
  // Pad short numeric forms (`1.2` -> `1.2.0`) so the same release written with missing
  // trailing components is not reported as stale; non-numeric forms stay string-compared.
  const normalizeVersion = (value: string): string => {
    const clean = value.trim().replace(/^v/i, '');
    const match = clean.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(.*)$/);
    if (!match) return clean;
    const [, major, minor = '0', patch = '0', rest] = match;
    const padded = `${major}.${minor}.${patch}${rest}`;
    return semver.valid(padded) ? padded : clean;
  };
  const cleanPinned = normalizeVersion(pinned);
  const cleanCurrent = normalizeVersion(current);
  if (cleanPinned === cleanCurrent) return true;
  if (semver.valid(cleanPinned) && semver.valid(cleanCurrent)) {
    return semver.eq(cleanPinned, cleanCurrent);
  }
  return false;
}

export function evaluatePlanSpecPinRef(
  ref: ParsedPlanSpecRef,
  current: { sha256: string; status?: string; version?: string },
): EvaluatedPlanSpecPin {
  const currentStatus = current.status?.toLowerCase();
  const hasValidPinFormat = Boolean(
    ref.hasMetadataBlock &&
      ref.pinnedVersion &&
      ref.pinnedStatus &&
      ref.pinnedSha256,
  );
  const isUnverifiedOrUnpinned =
    !ref.rawSha256 ||
    ref.rawSha256.toLowerCase() === 'unverified' ||
    // A digest pinned under another normalization contract cannot be verified against the
    // current one: treat it as unpinned (re-pin), not as content drift.
    Boolean(ref.normalizationVersion && ref.normalizationVersion.toLowerCase() !== SPEC_HASH_NORMALIZATION_VERSION);
  const isMalformedMetadata =
    !isUnverifiedOrUnpinned && !hasValidPinFormat;
  const isSuperseded = currentStatus === 'superseded';
  const isDraft = currentStatus === 'draft';
  const isDrifted = Boolean(
    !isUnverifiedOrUnpinned &&
      !isMalformedMetadata &&
      ref.pinnedSha256 &&
      ref.pinnedSha256 !== current.sha256,
  );
  const isVersionStale = Boolean(
    !isSuperseded &&
      !isUnverifiedOrUnpinned &&
      !isMalformedMetadata &&
      !isDrifted &&
      ref.pinnedVersion &&
      current.version &&
      !versionsEqual(ref.pinnedVersion, current.version),
  );

  const state: EvaluatedPlanSpecPin['state'] = isSuperseded
    ? 'superseded'
    : isMalformedMetadata
      ? 'invalid'
      : isUnverifiedOrUnpinned
        ? 'unpinned'
        : isDrifted
          ? 'drift'
          : isDraft
            ? 'draft'
            : 'ok';

  return {
    hasValidPinFormat,
    isUnverifiedOrUnpinned,
    isMalformedMetadata,
    isSuperseded,
    isDraft,
    isDrifted,
    isVersionStale,
    state,
  };
}

export type PlanPinProblemState = 'superseded' | 'unpinned' | 'invalid' | 'drift' | 'version-stale' | 'draft';

export interface PlanPinProblems {
  evaluated: EvaluatedPlanSpecPin;
  /** True when `Norm:` names another normalization contract, so the digest cannot be verified. */
  normalizationMismatch: boolean;
  states: PlanPinProblemState[];
}

/**
 * Single policy source for the per-reference `## Spec Context` verdict shared by `spec check`
 * (audit) and `pin --check` (CI gate). Every applicable state is reported independently: a
 * superseded spec can also be drifted, and an unpinned digest is never reported as drift.
 * `strictVersion` promotes version-only changes; `includeDraft` controls whether a draft pin is
 * reported (the audit always warns, the CI gate only under `workflow.spec_policy: required`).
 */
export function collectPlanPinProblems(
  ref: ParsedPlanSpecRef,
  current: { sha256: string; status?: string; version?: string },
  options: { strictVersion: boolean; includeDraft: boolean },
): PlanPinProblems {
  const evaluated = evaluatePlanSpecPinRef(ref, current);
  const normalizationMismatch = Boolean(
    ref.normalizationVersion &&
      ref.normalizationVersion.toLowerCase() !== SPEC_HASH_NORMALIZATION_VERSION,
  );
  const states: PlanPinProblemState[] = [];
  if (evaluated.isSuperseded) states.push('superseded');
  if (evaluated.isUnverifiedOrUnpinned) states.push('unpinned');
  else if (evaluated.isMalformedMetadata) states.push('invalid');
  if (evaluated.isDrifted) states.push('drift');
  if (options.strictVersion && evaluated.isVersionStale) states.push('version-stale');
  if (options.includeDraft && evaluated.isDraft) states.push('draft');
  return { evaluated, normalizationMismatch, states };
}
