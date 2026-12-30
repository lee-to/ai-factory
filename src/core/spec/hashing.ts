import { createHash } from 'crypto';
import { splitFrontmatter } from '../../utils/frontmatter.js';
import { stripControlChars } from '../../utils/text.js';
import { logDebug } from './log.js';
import { extractSpecTokens } from './ids.js';
import {
  compareCodePoints,
  extractInlineHeadingSectionTags,
  findSetextHeadingLines,
  findUnclosedHtmlCommentOpener,
  isMarkdownSeparatorRow,
  scanMarkdownLines,
  SECTION_MARKER_RE,
  splitFencedSegments,
  splitMarkdownTableRow,
  stripBomAndNormalizeLf,
  stripFencedCodeBlocks,
  stripHtmlCommentsFromLine,
  stripHtmlCommentsOutsideInlineCode,
  stripInlineCodeSpans,
} from './markdown.js';

// Version of the normalized-hash contract. Bump it whenever normalization changes: pins
// record the version they were computed under (`Norm:`), so an algorithm change is reported as
// "re-pin" instead of content drift. The spec subsystem is unreleased, so the current contract
// is the first version.
export const SPEC_HASH_NORMALIZATION_VERSION = 'v1';

// A changelog entry starts with a version or a date (`1.2.3`, `v1.2.3`, `[1.2.3]`,
// `2026-12-15`, `15.12.2026`). Free-form prose is not a changelog entry and stays in the hash.
// All alternatives are wrapped inside `^...` so mid-line dates or words like "pending" never match.
const CHANGELOG_ENTRY_RE =
  /^(?:\[?(?:v\d+(?:\.\d+){0,3}|\d+(?:\.\d+){1,3})(?:[-\s.:\]]|$)|\d{4}-\d{2}-\d{2}\b|\d{1,2}[./]\d{1,2}[./]\d{2,4}\b|(?:unreleased|tbd|wip|pending)\b)/i;

/**
 * True when every line of a changelog block is a recognized entry: version/date bullets with
 * continuations, a versioned table, comments/markers, blank lines, or horizontal rules.
 * Used by both hashing (exclude only structured changelogs) and check (reject free-form prose).
 */
export function isStructuredChangelogLines(lines: string[]): boolean {
  let previousWasEntry = false;
  let inTable = false;
  let previousTableRowWasEntry = false;
  let inComment = false;

  // A table row is an entry when its first cell opens with a real version or date. The lenient
  // bullet regex is not enough here: a context label like `01-auth: ...` also starts with
  // digits and a dash but is not a release.
  const tableEntryRe =
    /^(?:\[?(?:v\d+(?:\.\d+){0,3}|\d+(?:\.\d+){1,3})(?:[-\s.:\]]|$)|\d{4}-\d{2}-\d{2}\b|\d{1,2}[./]\d{1,2}[./]\d{2,4}\b|(?:unreleased|tbd|wip|pending)\b)/i;
  const tableRowHasEntry = (row: string): boolean => {
    const firstCell = row.split('|').map(cell => cell.trim()).find(Boolean) ?? '';
    return tableEntryRe.test(firstCell);
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const raw = lines[lineIndex];
    const trimmed = raw.trim();
    if (!trimmed) {
      previousWasEntry = false;
      inTable = false;
      previousTableRowWasEntry = false;
      continue;
    }
    if (/^ {0,3}#{1,2}\s+/.test(raw)) {
      previousWasEntry = false;
      inTable = false;
      previousTableRowWasEntry = false;
      continue;
    }
    const hadCommentState = inComment;
    const stripped = stripHtmlCommentsFromLine(raw, inComment);
    inComment = stripped.inHtmlComment;
    const effectiveRaw = stripped.outside;
    const effectiveTrimmed = effectiveRaw.trim();
    if (effectiveTrimmed === '') {
      if (hadCommentState || stripped.outside !== raw) {
        previousWasEntry = false;
      }
      continue;
    }
    if (hadCommentState || stripped.outside !== raw) {
      // Any prose remaining on a line outside HTML comments must pass normal entry validation.
      previousWasEntry = false;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(effectiveTrimmed)) {
      previousWasEntry = false;
      inTable = false;
      previousTableRowWasEntry = false;
      continue;
    }
    if (effectiveTrimmed.startsWith('|')) {
      if (!inTable) {
        inTable = true;
        // A standard Markdown table opens with a header row followed by a separator row. The
        // header is structural, not a data row, so it needs no version/date and no language
        // keywords. Without a separator the first row itself must be an entry.
        const nextLine = lines[lineIndex + 1]?.trim() ?? '';
        if (isMarkdownSeparatorRow(nextLine)) {
          previousTableRowWasEntry = false;
          previousWasEntry = false;
          continue;
        }
        if (!tableRowHasEntry(effectiveTrimmed)) return false;
        previousTableRowWasEntry = true;
        previousWasEntry = false;
        continue;
      }
      if (isMarkdownSeparatorRow(effectiveTrimmed)) {
        previousWasEntry = false;
        continue;
      }
      // Data rows must be entries (or continuation of one): free-form rows or continuations
      // carrying requirement declarations / EARS obligations could hide a contract change.
      const hasEntry = tableRowHasEntry(effectiveTrimmed);
      const hasNormative =
        extractSpecTokens(effectiveTrimmed).length > 0 ||
        /\bTHE SYSTEM SHALL\b/.test(effectiveTrimmed);
      if (!hasEntry && (!previousTableRowWasEntry || hasNormative)) return false;
      previousTableRowWasEntry = hasEntry;
      previousWasEntry = false;
      continue;
    }
    inTable = false;
    previousTableRowWasEntry = false;
    const bullet = effectiveTrimmed.match(/^(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      const bulletText = bullet[1].trim();
      if (!CHANGELOG_ENTRY_RE.test(bulletText)) return false;
      if (/\bTHE SYSTEM SHALL\b/.test(bulletText)) return false;
      // Same guard as continuation lines: a bullet carrying SPEC IDs or EARS obligations is
      // normative content, not a changelog entry, and must stay in the hash.
      if (extractSpecTokens(bulletText).length > 0) return false;
      previousWasEntry = true;
      continue;
    }
    if (previousWasEntry && /^\s+\S/.test(effectiveRaw) && !/^#{1,6}\s+/.test(effectiveTrimmed)) {
      // A continuation line carrying requirement declarations or EARS obligation keywords must
      // keep the section in the hash instead of hiding normative edits inside a changelog.
      if (extractSpecTokens(effectiveTrimmed).length > 0 || /\bTHE SYSTEM SHALL\b/.test(effectiveTrimmed)) {
        return false;
      }
      continue;
    }
    return false;
  }

  return true;
}
/**
 * Section anchors are the only language-independent contract: a heading is a changelog or a
 * contexts map only when it carries the corresponding `<!-- aif:section:... -->` anchor.
 * Human-readable heading names are deliberately not matched (that required per-language
 * alias lists); a translated heading without an anchor is simply not recognized.
 */
export function isChangelogHeading(headingLine: string): boolean {
  return extractInlineHeadingSectionTags(headingLine).includes('changelog');
}

export function isContextsMapHeading(headingLine: string): boolean {
  return extractInlineHeadingSectionTags(headingLine).includes('contexts-map');
}

export const KNOWN_NON_CHANGELOG_TAGS = new Set([
  'contexts-map',
  'scope-register',
  'extensions',
  'acceptance-criteria',
  'open-questions',
]);

function normalizeContextsMapSectionLines(lines: string[]): string[] {
  const out = [...lines];
  let i = 0;

  while (i < out.length) {
    const trimmed = out[i].trim();
    if (trimmed.includes('|') && i + 1 < out.length && isMarkdownSeparatorRow(out[i + 1])) {
      const headers = splitMarkdownTableRow(trimmed);
      const explicitStatusCol = headers.findIndex(h => /^Status$/i.test(h));
      const statusCol = explicitStatusCol >= 0 ? explicitStatusCol : headers.length >= 6 ? 5 : -1;
      i += 2;
      while (i < out.length && out[i].trim().includes('|')) {
        if (statusCol >= 0) {
          const cells = splitMarkdownTableRow(out[i]);
          if (cells.length > statusCol) {
            const cleanCell = cells[statusCol].replace(/`/g, '').trim().toLowerCase();
            if (
              explicitStatusCol >= 0 ||
              cleanCell === 'draft' ||
              cleanCell === 'accepted' ||
              cleanCell === 'superseded' ||
              cleanCell === '-' ||
              cleanCell === ''
            ) {
              cells[statusCol] = '-';
              out[i] = `| ${cells.join(' | ')} |`;
            }
          }
        }
        i += 1;
      }
      continue;
    }
    i += 1;
  }

  return out;
}

function stripChangelogSectionsOutsideFences(body: string): string {
  const scanned = scanMarkdownLines(body);
  const unclosedOpener = findUnclosedHtmlCommentOpener(body);
  const blocks: Array<{
    headingLine?: string;
    lines: Array<{ text: string; inFence: boolean; outside: string; endsInHtmlComment: boolean }>;
    hasUnclosedTail: boolean;
  }> = [];

  let currentBlock: {
    headingLine?: string;
    lines: Array<{ text: string; inFence: boolean; outside: string; endsInHtmlComment: boolean }>;
    hasUnclosedTail: boolean;
  } = { lines: [], hasUnclosedTail: false };

  // Setext headings are section boundaries too: normalize once and track line index directly.
  const setextHeadingIndexes = findSetextHeadingLines(
    scanned.map(entry => entry.line),
    index => scanned[index]?.inFence === true,
  );
  for (let lineCursor = 0; lineCursor < scanned.length; lineCursor += 1) {
    const entry = scanned[lineCursor];
    if (unclosedOpener && lineCursor >= unclosedOpener.lineIndex) currentBlock.hasUnclosedTail = true;
    if (entry.inFence) {
      currentBlock.lines.push({
        text: entry.line,
        inFence: true,
        outside: entry.line,
        endsInHtmlComment: Boolean(entry.endsInHtmlComment),
      });
      continue;
    }
    const startsInComment = Boolean(entry.startsInHtmlComment);
    // H1 is a section boundary too: text after a changelog `##` block under `# Appendix`
    // is not changelog and must stay in the hash. Ignore headings inside HTML comments.
    if (!startsInComment && (/^ {0,3}#{1,2}\s+/.test(entry.outside) || setextHeadingIndexes.has(lineCursor))) {
      blocks.push(currentBlock);
      currentBlock = {
        headingLine: entry.line,
        lines: [{
          text: entry.line,
          inFence: false,
          outside: entry.outside,
          endsInHtmlComment: Boolean(entry.endsInHtmlComment),
        }],
        hasUnclosedTail: false,
      };
      if (unclosedOpener && lineCursor >= unclosedOpener.lineIndex) currentBlock.hasUnclosedTail = true;
    } else {
      currentBlock.lines.push({
        text: entry.line,
        inFence: false,
        outside: entry.outside,
        endsInHtmlComment: Boolean(entry.endsInHtmlComment),
      });
    }
  }
  blocks.push(currentBlock);

  // A marker before a heading is not carried into that heading: only anchors inside a
  // section tag it, so an orphaned marker stays visible in the hash (fail-safe).
  const keptSegments: string[] = [];
  for (let blockIdx = 0; blockIdx < blocks.length; blockIdx += 1) {
    const block = blocks[blockIdx];
    const inlineHeadingTags =
      block.headingLine && /^ {0,3}##\s+/.test(block.headingLine)
        ? extractInlineHeadingSectionTags(block.headingLine)
        : [];
    // Detect a standalone `<!-- aif:section:changelog -->` marker placed immediately before `##`
    // (skipping only blank lines and complete HTML comments at the end of the preceding block),
    // matching `findMisplacedChangelogMarkerLines` (`attachedBeforeH2`) while keeping `contexts-map`
    // section-scoped so a stray pre-heading `contexts-map` marker never strips non-map rows.
    const preHeadingChangelogTags: string[] = [];
    if (blockIdx > 0 && block.headingLine && /^ {0,3}##\s+/.test(block.headingLine)) {
      const prevLines = blocks[blockIdx - 1].lines;
      const startIdx = blocks[blockIdx - 1].headingLine ? 1 : 0;
      if (!blocks[blockIdx - 1].hasUnclosedTail) {
        for (let idx = prevLines.length - 1; idx >= startIdx; idx -= 1) {
          const prevEntry = prevLines[idx];
          if (prevEntry.inFence) break;
          const m = stripInlineCodeSpans(prevEntry.text).match(SECTION_MARKER_RE);
          if (m) {
            if (m[1].toLowerCase() === 'changelog') {
              preHeadingChangelogTags.push('changelog');
              logDebug('[FIX] Matched pre-heading changelog marker before heading', {
                heading: block.headingLine.trim(),
              });
            }
            break;
          }
          if (prevEntry.outside.trim() === '' && !prevEntry.endsInHtmlComment) continue;
          break;
        }
      }
    }
    // A standalone section marker tags this `##` block only when it appears right after
    // `## <Heading>` before any body content (or immediately before `## <Heading>` via
    // `preHeadingLines`, or inline on the `##` line). Markers after prose or inside `###`
    // subsections must never strip a normative `##` section from the hash.
    // Both facts are precomputed per block so each marker check is O(1) instead of rescanning
    // the whole block (adversarial marker pairs made the old backward scan quadratic).
    const blockLines = block.lines;
    const afterStartsSubsection = new Array<boolean>(blockLines.length).fill(false);
    {
      let firstRelevantAfter = -1;
      for (let idx = blockLines.length - 1; idx >= 0; idx -= 1) {
        if (firstRelevantAfter >= 0) {
          afterStartsSubsection[idx] =
            !blockLines[firstRelevantAfter].inFence &&
            /^ {0,3}#{3,6}\s+/.test(blockLines[firstRelevantAfter].outside);
        }
        const entry = blockLines[idx];
        if (entry.inFence || entry.outside.trim() !== '') {
          firstRelevantAfter = idx;
        }
      }
    }
    const beforeIsCommentOnly = new Array<boolean>(blockLines.length).fill(false);
    {
      let inComment = false;
      let sawFence = false;
      let sawContent = false;
      for (let idx = 1; idx < blockLines.length; idx += 1) {
        beforeIsCommentOnly[idx] = !sawFence && !sawContent && !inComment;
        if (blockLines[idx].inFence) {
          sawFence = true;
          continue;
        }
        const stripped = stripHtmlCommentsFromLine(blockLines[idx].text, inComment);
        inComment = stripped.inHtmlComment;
        if (stripped.outside.trim() !== '') sawContent = true;
      }
    }
    const markerBelongsToBlock = (idx: number): boolean => {
      if (!block.headingLine || !/^ {0,3}##\s+/.test(block.headingLine)) {
        return false;
      }
      if (afterStartsSubsection[idx]) return false;
      return beforeIsCommentOnly[idx];
    };
    const hasSectionTag = (tag: string): boolean => {
      if (tag === 'changelog' && inlineHeadingTags.some(t => KNOWN_NON_CHANGELOG_TAGS.has(t))) {
        return false;
      }
      if (inlineHeadingTags.includes(tag)) return true;
      if (tag === 'changelog' && preHeadingChangelogTags.includes('changelog')) {
        return true;
      }
      return block.lines.some((entry, idx) => {
        if (entry.inFence) return false;
        const m = stripInlineCodeSpans(entry.text).match(SECTION_MARKER_RE);
        return Boolean(m && m[1].toLowerCase() === tag && markerBelongsToBlock(idx));
      });
    };

    // Only a structured changelog is excluded: free-form prose and malformed rows stay in the
    // hash. An unclosed comment keeps its tail in the hash so the hash never hides text that the
    // ID scanners can see. The anchor is the contract; the structural check is the guard.
    const isStructuredChangelog =
      hasSectionTag('changelog') &&
      isStructuredChangelogLines(block.lines.map(entry => entry.text));
    if (!block.hasUnclosedTail && isStructuredChangelog) {
      continue;
    }

    const isContextsMap = hasSectionTag('contexts-map');
    const rawLines = block.lines.map(entry => entry.text);
    const normalizedLines = isContextsMap ? normalizeContextsMapSectionLines(rawLines) : rawLines;
    if (normalizedLines.length > 0) {
      keptSegments.push(normalizedLines.join('\n'));
    }
  }

  const reassembled = keptSegments.join('\n');
  // Strip HTML comments only outside fenced code blocks and inline code spans.
  return splitFencedSegments(reassembled)
    .map(seg => (seg.inFence ? seg.lines.join('\n') : stripHtmlCommentsOutsideInlineCode(seg.lines.join('\n'))))
    .join('\n');
}

export function extractNormativeSpecBody(content: string): string {
  const normalizedLf = stripBomAndNormalizeLf(content);
  const split = extractFrontmatterSplit(normalizedLf);
  const body = split ? split.body : normalizedLf;
  return stripFencedCodeBlocks(stripChangelogSectionsOutsideFences(body));
}

/**
 * Strip volatile metadata (`version`, `updated`, `affects`, `owners`), `Spec Changelog` sections
 * (identified via `<!-- aif:section:changelog -->` or heading), and non-fenced HTML comments,
 * and normalize to LF with trimmed line endings and a single trailing newline.
 */
export function normalizeSpecForHash(content: string): string {
  const normalizedLf = stripBomAndNormalizeLf(content);
  const split = extractFrontmatterSplit(normalizedLf);

  let text: string;
  if (split) {
    const normalizedFm = normalizeFrontmatterForHash(split.rawYaml);
    const normalizedBody = stripChangelogSectionsOutsideFences(split.body);
    text = `${normalizedFm}${normalizedBody}`;
  } else {
    text = stripChangelogSectionsOutsideFences(normalizedLf);
  }

  // Trim trailing spaces/tabs with a backward index scan: /[ \t]+$/ restarts at every
  // position of a long run, which is quadratic on adversarial whitespace (100k run -> seconds).
  const lines = text.split('\n').map(line => {
    let end = line.length;
    while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end -= 1;
    return end === line.length ? line : line.slice(0, end);
  });
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Compute deterministic SHA-256 hex digest of normalized specification content.
 */
export function computeSpecHash(content: string): string {
  const normalized = normalizeSpecForHash(content);
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

const VOLATILE_FRONTMATTER_KEYS = new Set(['version', 'updated', 'affects', 'owners', 'owner']);

export function toScalarString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    // Metadata is echoed into CLI output and plan markdown: strip ANSI sequences and control
    // characters at the boundary so every consumer inherits clean values.
    const trimmed = stripControlChars(value).trim();
    return trimmed || undefined;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return undefined;
}

export function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(item => toScalarString(item) ?? '').filter(Boolean);
  }
  const single = toScalarString(value);
  return single ? [single] : [];
}

export function extractFrontmatterSplit(normalizedLf: string): { rawYaml: string; body: string } | null {
  // `normalizedLf` already went through stripBomAndNormalizeLf; do not normalize twice
  // (line endings or BOM) or callers that already normalized would see a different split.
  return splitFrontmatter(normalizedLf, { normalizeLineEndings: false, stripBom: false });
}

export function stripYamlInlineComment(value: string): string {
  let quote: '' | '"' | "'" = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < value.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = '';
    } else if (quote === "'") {
      if (ch === "'" && value[i + 1] === "'") {
        i += 1;
        continue;
      }
      if (ch === "'") quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value;
}

function normalizeYamlScalar(raw: string): string {
  const trimmed = stripYamlInlineComment(raw).trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      const inner = trimmed.slice(1, -1);
      if (first === '"' && inner.includes('\\')) {
        return trimmed;
      }
      if (first === "'" && inner.includes("''")) {
        return trimmed;
      }
      if (!/[,\[\]{}#:]/.test(inner) && inner.trim() === inner && inner !== '') {
        return inner;
      }
    }
  }
  return trimmed;
}

function splitYamlInlineList(inner: string): string[] {
  const items: string[] = [];
  let current = '';
  let quote: '' | '"' | "'" = '';
  let depth = 0;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        i += 1;
        current += inner[i];
      } else if (ch === '"') {
        quote = '';
      }
      continue;
    }
    if (quote === "'") {
      current += ch;
      if (ch === "'" && inner[i + 1] === "'") {
        i += 1;
        current += inner[i];
      } else if (ch === "'") {
        quote = '';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '[' || ch === '{') {
      depth += 1;
      current += ch;
      continue;
    }
    if ((ch === ']' || ch === '}') && depth > 0) {
      depth -= 1;
      current += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      items.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  items.push(current);
  return items;
}

function normalizeFrontmatterForHash(rawYaml: string): string {
  const fmLines = rawYaml.split('\n');
  const entries: Array<{ key: string; inlineRest: string; continuationLines: string[] }> = [];
  let current: { key: string; inlineRest: string; continuationLines: string[] } | null = null;

  for (const line of fmLines) {
    // YAML permits separation spaces before the mapping colon (`key : value`); without
    // `[ \t]*` such a line fell into the previous key's continuation and its value edits
    // (id, depends_on, overrides) never changed the normalized hash.
    const keyMatch = line.match(/^((?:"(?:\\.|[^"\\])*"|'[^']*'|[A-Za-z0-9_.-]+))[ \t]*:(.*)$/);
    if (keyMatch) {
      if (current) entries.push(current);
      const rawKey = keyMatch[1];
      const normalizedKey = (rawKey.startsWith('"') || rawKey.startsWith("'"))
        ? normalizeYamlScalar(rawKey)
        : rawKey;
      current = {
        key: normalizedKey,
        inlineRest: keyMatch[2] ?? '',
        continuationLines: [],
      };
      continue;
    }
    if (current) {
      current.continuationLines.push(line);
    }
  }
  if (current) entries.push(current);

  const keptBlocks: Array<{ key: string; formatted: string }> = [];
  for (const entry of entries) {
    if (VOLATILE_FRONTMATTER_KEYS.has(entry.key.toLowerCase())) {
      continue;
    }

    const inlineTrimmed = stripYamlInlineComment(entry.inlineRest).trim();
    const isBlockScalar = /^[|>](?:[+-]?\d*|\d+[+-]?)$/.test(inlineTrimmed);
    const continuation = isBlockScalar
      ? entry.continuationLines
      : entry.continuationLines.map(l => stripYamlInlineComment(l));
    const isKeepChomping = isBlockScalar && inlineTrimmed.includes('+');
    let nonEmptyCont: string[];
    if (isBlockScalar) {
      nonEmptyCont = [...continuation];
      if (!isKeepChomping) {
        while (nonEmptyCont.length > 0 && nonEmptyCont[nonEmptyCont.length - 1].trim() === '') {
          nonEmptyCont.pop();
        }
      }
    } else {
      nonEmptyCont = continuation.filter(l => l.trim() !== '' && !l.trimStart().startsWith('#'));
    }

    let formatted: string;
    if (inlineTrimmed === '' && nonEmptyCont.length > 0 && nonEmptyCont.every(l => /^\s*-\s+/.test(l))) {
      const items = nonEmptyCont.map(l => normalizeYamlScalar(l.replace(/^\s*-\s+/, ''))).filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (inlineTrimmed.startsWith('[') && inlineTrimmed.endsWith(']')) {
      const items = splitYamlInlineList(inlineTrimmed.slice(1, -1))
        .map(item => normalizeYamlScalar(item))
        .filter(Boolean);
      formatted = `${entry.key}: [${items.join(', ')}]`;
    } else if (nonEmptyCont.length > 0) {
      formatted = `${entry.key}:${stripYamlInlineComment(entry.inlineRest)}\n${nonEmptyCont.join('\n')}`;
    } else {
      const normalizedScalar = normalizeYamlScalar(inlineTrimmed);
      formatted = normalizedScalar ? `${entry.key}: ${normalizedScalar}` : `${entry.key}:`;
    }

    keptBlocks.push({ key: entry.key, formatted });
  }

  keptBlocks.sort((a, b) => compareCodePoints(a.key, b.key));
  return keptBlocks.length > 0
    ? `---\n${keptBlocks.map(b => b.formatted).join('\n')}\n---\n`
    : '---\n---\n';
}
