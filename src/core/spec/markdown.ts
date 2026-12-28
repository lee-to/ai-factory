import type { MarkdownSection, MarkdownTable } from './types.js';
import { logDebug } from './log.js';

export const SECTION_MARKER_RE = /^\s*<!--\s*aif:section:([a-z0-9-]+)\s*-->\s*$/i;

interface FencedSegment {
  inFence: boolean;
  lines: string[];
}

export function splitFencedSegments(text: string): FencedSegment[] {
  const scanned = scanMarkdownLines(text);
  const segments: FencedSegment[] = [];
  let currentLines: string[] = [];
  let currentInFence: boolean | null = null;

  for (const entry of scanned) {
    if (currentInFence !== null && currentInFence !== entry.inFence) {
      segments.push({ inFence: currentInFence, lines: currentLines });
      currentLines = [];
    }
    currentInFence = entry.inFence;
    currentLines.push(entry.line);
  }
  if (currentInFence !== null && currentLines.length > 0) {
    segments.push({ inFence: currentInFence, lines: currentLines });
  }
  return segments;
}

export function stripBomAndNormalizeLf(text: string): string {
  // One pass over \r\n and lone \r: replacing only \r\n is not idempotent for `\r\r\n`
  // (first pass leaves `\r\n`, second pass removes it) and CR-only files never normalize.
  return text.replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n');
}

/**
 * Find the opener of the last HTML comment that is never closed, mirroring the scanner's fence
 * and empty-comment rules. Callers use it to treat that opener as literal text, so a malformed
 * comment cannot hide the rest of the document from section/leak scanners.
 */
export function findUnclosedHtmlCommentOpener(text: string): { lineIndex: number; column: number } | null {
  const normalized = stripBomAndNormalizeLf(text);
  const lines = normalized.split('\n');
  // Inline code spans are literal text: a documented `` `<!--` `` must not count as an opener.
  // Spans may cross lines inside a paragraph, so match them over the whole text like
  // stripInlineCodeSpansParagraphAware does and remember the absolute end of the open span.
  const backtickIndex = indexBacktickRuns(normalized);
  let spanCloseAbs = -1;
  let lineStart = 0;
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inComment = false;
  let opener: { lineIndex: number; column: number } | null = null;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    // Advance the absolute offset before any `continue`: fenced lines skip scanning but still
    // occupy text, and a stale offset desynchronizes span matching from the backtick index.
    const lineOffset = lineStart;
    lineStart += line.length + 1;
    if (!inFence) {
      const openMatch = !inComment && line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        const marker = openMatch[1];
        const ch = marker[0];
        const rest = line.slice(openMatch[0].length);
        if (ch !== '`' || !rest.includes('`')) {
          inFence = true;
          fenceChar = ch;
          fenceLen = marker.length;
          spanCloseAbs = -1;
          continue;
        }
      }
    } else {
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
      if (!inComment) continue;
    }

    let i = 0;
    while (i < line.length) {
      if (inComment) {
        const end = line.indexOf('-->', i);
        if (end < 0) break;
        i = end + 3;
        inComment = false;
        opener = null;
        continue;
      }
      const abs = lineOffset + i;
      if (spanCloseAbs > abs) {
        // Inside a multi-line inline code span: jump to its end (or the line end).
        i = Math.min(spanCloseAbs - lineOffset, line.length);
        continue;
      }
      if (line[i] === '`') {
        let runLen = 0;
        while (i + runLen < line.length && line[i + runLen] === '`') runLen += 1;
        const closedAt = findClosingBacktickRunInParagraph(backtickIndex, normalized, abs + runLen, runLen);
        if (closedAt >= 0) spanCloseAbs = closedAt;
        i += runLen;
        continue;
      }
      if (line.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (line.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      if (line.startsWith('<!--', i)) {
        inComment = true;
        opener = { lineIndex, column: i };
        i += 4;
        continue;
      }
      i += 1;
    }
  }
  if (inComment && opener) {
    logDebug('[FIX] Treating unclosed HTML comment opener as literal text', {
      line: opener.lineIndex + 1,
      column: opener.column,
    });
  }
  return inComment ? opener : null;
}

/**
 * True when the text contains a `<!--` that is never closed (ignoring fenced code blocks and
 * the complete empty comments `<!-->` / `<!--->`). Used by writers that must not operate on
 * ambiguous markdown.
 */
export function hasUnclosedHtmlComment(text: string): boolean {
  return findUnclosedHtmlCommentOpener(text) !== null;
}

export interface ScannedMarkdownLine {
  line: string;
  lineNo: number;
  inFence: boolean;
  /** The line with HTML comments removed (inline code spans preserved). */
  outside: string;
  /** True when the line starts inside an enclosing HTML comment. */
  startsInHtmlComment?: boolean;
  /** True when an HTML comment remains open after this line. */
  endsInHtmlComment?: boolean;
}

/**
 * Walk markdown lines once, tracking fenced code blocks and multi-line HTML comments.
 * Shared by plan scanning and pin rewriting so both agree on what is real content.
 */
export function scanMarkdownLines(content: string): ScannedMarkdownLine[] {
  const normalized = stripBomAndNormalizeLf(content);
  const lines = normalized.split('\n');
  const scanned: ScannedMarkdownLine[] = [];
  const unclosedOpener = findUnclosedHtmlCommentOpener(content);
  // Track inline code spans across lines within a paragraph so a multi-line span like
  // "`foo\n<!--\nbar`" cannot open an HTML comment that hides subsequent declarations.
  const backtickIndex = indexBacktickRuns(normalized);
  let spanCloseAbs = -1;
  let lineStart = 0;
  let inFence = false;
  let fenceStartIndex = -1;
  let fenceChar = '';
  let fenceLen = 0;
  let inHtmlComment = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineOffset = lineStart;
    lineStart += line.length + 1;
    if (!inFence) {
      const openMatch = !inHtmlComment && line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (openMatch) {
        const marker = openMatch[1];
        const ch = marker[0];
        const rest = line.slice(openMatch[0].length);
        if (ch !== '`' || !rest.includes('`')) {
          inFence = true;
          fenceStartIndex = i;
          fenceChar = ch;
          fenceLen = marker.length;
          spanCloseAbs = -1;
          scanned.push({
            line,
            lineNo: i + 1,
            inFence: true,
            outside: line,
            startsInHtmlComment: false,
            endsInHtmlComment: false,
          });
          continue;
        }
      }
      const literalOpenersFrom =
        unclosedOpener === null
          ? undefined
          : i < unclosedOpener.lineIndex
            ? undefined
            : i === unclosedOpener.lineIndex
              ? unclosedOpener.column
              : 0;
      const startsInHtmlComment = inHtmlComment;
      const commentStripped = stripHtmlCommentsFromLineWithSpanState(
        line,
        inHtmlComment,
        literalOpenersFrom,
        { normalized, backtickIndex, lineOffset, spanCloseAbs },
      );
      inHtmlComment = commentStripped.inHtmlComment;
      spanCloseAbs = commentStripped.spanCloseAbs;
      scanned.push({
        line,
        lineNo: i + 1,
        inFence: false,
        outside: commentStripped.outside,
        startsInHtmlComment,
        endsInHtmlComment: inHtmlComment,
      });
    } else {
      const startsInHtmlComment = inHtmlComment;
      scanned.push({ line, lineNo: i + 1, inFence: true, outside: line, startsInHtmlComment, endsInHtmlComment: inHtmlComment });
      if (inHtmlComment) {
        inHtmlComment = stripHtmlCommentsFromLine(line, true).inHtmlComment;
        scanned[scanned.length - 1].endsInHtmlComment = inHtmlComment;
      }
      const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        inFence = false;
        fenceStartIndex = -1;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }
  // Fail-closed: an unclosed code fence at EOF must not silently hide the tail of a spec or plan
  // from check/hash/trace scanners. Treat the opening fence and its unclosed tail as literal text.
  if (inFence && fenceStartIndex >= 0) {
    logDebug('[FIX] Treating unclosed fenced code block as literal text', {
      lineNo: fenceStartIndex + 1,
    });
    for (let i = fenceStartIndex; i < scanned.length; i += 1) {
      scanned[i].inFence = false;
    }
  }
  return scanned;
}

function findClosingBacktickRunOnLine(index: BacktickRunIndex, start: number, runLen: number): number {
  const positions = index.positionsByLen.get(runLen);
  if (!positions) return -1;
  const pos = positions[lowerBound(positions, start)];
  return pos !== undefined ? pos + runLen : -1;
}

export function stripInlineCodeSpans(line: string): string {
  const backtickIndex = indexBacktickRuns(line);
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '`') {
      out += line[i];
      i += 1;
      continue;
    }
    let runLen = 0;
    while (i + runLen < line.length && line[i + runLen] === '`') {
      runLen += 1;
    }
    const closedAt = findClosingBacktickRunOnLine(backtickIndex, i + runLen, runLen);
    if (closedAt >= 0) {
      i = closedAt;
    } else {
      out += line.slice(i, i + runLen);
      i += runLen;
    }
  }
  return out;
}

export function stripFencedCodeBlocks(text: string): string {
  return splitFencedSegments(stripBomAndNormalizeLf(text))
    .filter(seg => !seg.inFence)
    .flatMap(seg => seg.lines)
    .join('\n');
}

/**
 * Return section lines with fenced code and HTML-commented content blanked out, preserving
 * line structure. Table/list parsers must use this so examples and commented-out rows never
 * become live content.
 */
export function visibleSectionLines(lines: string[]): string[] {
  return scanMarkdownLines(lines.join('\n')).map(entry => (entry.inFence ? '' : entry.outside));
}

export function countMarkerOccurrences(content: string, marker: string): number {
  // Inline code spans may cross lines (paragraph-aware, like CommonMark): strip them over the
  // whole text instead of per line, or a multi-line span containing `<!--` swallows the marker.
  const text = stripInlineCodeSpansParagraphAware(stripFencedCodeBlocks(content));
  // The marker itself is an HTML comment, so count it atomically and track other comments:
  // a marker nested inside `<!-- ... -->` is not an active marker.
  let count = 0;
  let i = 0;
  let inComment = false;
  while (i < text.length) {
    if (inComment) {
      const end = text.indexOf('-->', i);
      if (end < 0) break;
      i = end + 3;
      inComment = false;
      continue;
    }
    if (text.startsWith(marker, i)) {
      count += 1;
      i += marker.length;
      continue;
    }
    if (text.startsWith('<!-->', i)) {
      i += 5;
      continue;
    }
    if (text.startsWith('<!--->', i)) {
      i += 6;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      inComment = true;
      i += 4;
      continue;
    }
    i += 1;
  }
  return count;
}

interface BacktickRunIndex {
  positionsByLen: Map<number, number[]>;
  paragraphBreaks: number[];
}

function lowerBound(values: number[], target: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Index backtick runs by length once so matching a closing run is a binary search instead of a
 * rescan of the paragraph (adversarial ` ``...` inputs were superlinear).
 */
function indexBacktickRuns(text: string): BacktickRunIndex {
  const positionsByLen = new Map<number, number[]>();
  const paragraphBreaks: number[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '\n') {
      let k = i + 1;
      while (k < text.length && (text[k] === ' ' || text[k] === '\t')) k += 1;
      if (k < text.length && text[k] === '\n') paragraphBreaks.push(i);
      i += 1;
      continue;
    }
    if (text[i] !== '`') {
      i += 1;
      continue;
    }
    let runLen = 0;
    while (i + runLen < text.length && text[i + runLen] === '`') runLen += 1;
    const positions = positionsByLen.get(runLen);
    if (positions) positions.push(i);
    else positionsByLen.set(runLen, [i]);
    i += runLen;
  }
  return { positionsByLen, paragraphBreaks };
}

function findClosingBacktickRunInParagraph(
  index: BacktickRunIndex,
  text: string,
  start: number,
  runLen: number,
): number {
  const positions = index.positionsByLen.get(runLen);
  if (!positions) return -1;
  const breakIdx = lowerBound(index.paragraphBreaks, start);
  const limit = breakIdx < index.paragraphBreaks.length ? index.paragraphBreaks[breakIdx] : text.length;
  const pos = positions[lowerBound(positions, start)];
  return pos !== undefined && pos < limit ? pos + runLen : -1;
}

/**
 * Blank inline code spans over the whole text, matching backtick runs within a paragraph only
 * (a span cannot cross a blank line). Keeps line structure so comment scanning stays aligned.
 */
function stripInlineCodeSpansParagraphAware(text: string): string {
  let out = '';
  let i = 0;
  let backtickIndex: BacktickRunIndex | undefined;
  while (i < text.length) {
    if (text[i] === '`') {
      let runLen = 0;
      while (i + runLen < text.length && text[i + runLen] === '`') runLen += 1;
      backtickIndex ??= indexBacktickRuns(text);
      const closedAt = findClosingBacktickRunInParagraph(backtickIndex, text, i + runLen, runLen);
      if (closedAt >= 0) {
        out += text.slice(i, closedAt).replace(/[^\n]/g, ' ');
        i = closedAt;
        continue;
      }
      out += text.slice(i, i + runLen);
      i += runLen;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

export function stripHtmlCommentsOutsideInlineCode(text: string): string {
  let out = '';
  let i = 0;
  // Cache the next `-->` index. -2 = unknown, -1 = none in the remaining suffix.
  // Without the cache, every unterminated `<!--` rescans the rest of the file (O(n^2)).
  let nextCommentEnd = -2;
  let backtickIndex: BacktickRunIndex | undefined;
  while (i < text.length) {
    if (text[i] === '`') {
      let runLen = 0;
      while (i + runLen < text.length && text[i + runLen] === '`') {
        runLen += 1;
      }
      backtickIndex ??= indexBacktickRuns(text);
      const closedAt = findClosingBacktickRunInParagraph(backtickIndex, text, i + runLen, runLen);
      if (closedAt >= 0) {
        out += text.slice(i, closedAt);
        i = closedAt;
        continue;
      }
      out += text.slice(i, i + runLen);
      i += runLen;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      // `<!-->` and `<!--->` are complete empty comments by the HTML spec.
      if (text.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (text.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      if (nextCommentEnd === -2 || (nextCommentEnd >= 0 && nextCommentEnd < i)) {
        nextCommentEnd = text.indexOf('-->', i + 4);
      }
      if (nextCommentEnd >= 0) {
        i = nextCommentEnd + 3;
        continue;
      }
      // No closing delimiter anywhere after this opener: the remainder is literal text.
      out += text.slice(i);
      break;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

export function extractInlineHeadingSectionTags(
  headingLine: string,
  initiallyInHtmlComment = false,
): string[] {
  const text = stripInlineCodeSpans(headingLine);
  const tags: string[] = [];
  let inComment = initiallyInHtmlComment;
  let i = 0;

  while (i < text.length) {
    if (inComment) {
      const end = text.indexOf('-->', i);
      if (end < 0) break;
      i = end + 3;
      inComment = false;
      continue;
    }
    if (text.startsWith('<!-->', i)) {
      i += 5;
      continue;
    }
    if (text.startsWith('<!--->', i)) {
      i += 6;
      continue;
    }
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end < 0) break;
      const comment = text.slice(i, end + 3);
      const match = comment.match(/^<!--\s*aif:section:([a-z0-9-]+)\s*-->$/i);
      if (match) {
        tags.push(match[1].toLowerCase());
      }
      i = end + 3;
      continue;
    }
    i += 1;
  }

  return tags;
}

export function extractSectionsOutsideFences(content: string): MarkdownSection[] {
  const stripped = stripFencedCodeBlocks(content);
  const lines = stripped.split('\n');
  // Marker detection must ignore multi-line inline code spans: a documented example such as
  // `example \n <!-- aif:section:tasks --> \n text` must not switch the active section.
  const codeBlankedLines = stripInlineCodeSpansParagraphAware(stripped).split('\n');
  const unclosedOpener = findUnclosedHtmlCommentOpener(stripped);
  const sections: MarkdownSection[] = [];
  let current: MarkdownSection | null = null;
  let currentHasBodyContent = false;
  let pendingTag: string | undefined;
  let inHtmlComment = false;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const literalOpenersFrom =
      unclosedOpener === null
        ? undefined
        : lineIndex < unclosedOpener.lineIndex
          ? undefined
          : lineIndex === unclosedOpener.lineIndex
            ? unclosedOpener.column
            : 0;
    if (!inHtmlComment && /^ {0,3}#\s+/.test(line)) {
      if (current) {
        sections.push(current);
        current = null;
      }
      currentHasBodyContent = false;
      pendingTag = undefined;
      inHtmlComment = stripHtmlCommentsFromLine(line, inHtmlComment, literalOpenersFrom).inHtmlComment;
      continue;
    }
    if (!inHtmlComment && /^ {0,3}##\s+/.test(line)) {
      if (current) {
        sections.push(current);
      }
      const inlineTags = extractInlineHeadingSectionTags(line);
      const sectionTags = [...new Set([...(pendingTag ? [pendingTag] : []), ...inlineTags])];
      current = {
        heading: line,
        tag: pendingTag ?? inlineTags[0],
        ...(sectionTags.length > 0 ? { tags: sectionTags } : {}),
        bodyLines: [],
      };
      currentHasBodyContent = false;
      pendingTag = undefined;
      inHtmlComment = stripHtmlCommentsFromLine(line, inHtmlComment, literalOpenersFrom).inHtmlComment;
      continue;
    }

    const markerMatch =
      !inHtmlComment && codeBlankedLines[lineIndex]?.match(SECTION_MARKER_RE)
        ? line.match(SECTION_MARKER_RE)
        : null;
    if (!current) {
      if (markerMatch) {
        pendingTag = markerMatch[1].toLowerCase();
      } else {
        const commentStripped = stripHtmlCommentsFromLine(line, inHtmlComment, literalOpenersFrom);
        inHtmlComment = commentStripped.inHtmlComment;
        if (commentStripped.outside.trim() !== '') {
          pendingTag = undefined;
        }
      }
      continue;
    }

    if (markerMatch && !current.tag && !currentHasBodyContent) {
      const markerTag = markerMatch[1].toLowerCase();
      current.tag = markerTag;
      current.tags = [...new Set([...(current.tags ?? []), markerTag])];
      pendingTag = undefined;
    } else if (markerMatch) {
      // Once a section has body content (or already has a tag), a trailing marker acts as a
      // pre-heading tag for the next `## ` section unless followed by another non-empty line.
      pendingTag = markerMatch[1].toLowerCase();
    } else {
      const commentStripped = stripHtmlCommentsFromLine(line, inHtmlComment, literalOpenersFrom);
      inHtmlComment = commentStripped.inHtmlComment;
      if (commentStripped.outside.trim() !== '') {
        currentHasBodyContent = true;
        pendingTag = undefined;
      }
      // Comment-only and blank lines keep pendingTag, mirroring the pre-heading scan:
      // a marker followed only by comments still tags the next `## ` section.
    }
    current.bodyLines.push(line);
  }

  if (current) {
    sections.push(current);
  }
  return sections;
}

export function findSection(sections: MarkdownSection[], tag: string, headingFallback: RegExp): MarkdownSection | undefined {
  return (
    sections.find(sec => sec.tag === tag || sec.tags?.includes(tag)) ??
    sections.find(sec => headingFallback.test(sec.heading))
  );
}

/**
 * Locate the 1-based line number of a string or RegExp outside fenced code blocks.
 */
export function findLineNumber(
  content: string,
  needle: string | RegExp,
  options: { startAfterHeading?: RegExp; isFilename?: boolean } = {},
): number | undefined {
  const scannedLines = scanMarkdownLinesCached(content);
  let passedAnchor = !options.startAfterHeading;
  const anchorMatcher =
    options.startAfterHeading && (options.startAfterHeading.global || options.startAfterHeading.sticky)
      ? new RegExp(options.startAfterHeading.source, options.startAfterHeading.flags.replace(/[gy]/g, ''))
      : options.startAfterHeading;
  const searchNeedle =
    needle instanceof RegExp && (needle.global || needle.sticky)
      ? new RegExp(needle.source, needle.flags.replace(/[gy]/g, ''))
      : needle;
  const searchInsideHtmlComments =
    typeof searchNeedle === 'string' ? searchNeedle.includes('<!--') : searchNeedle.source.includes('<!--');

  let matcher: RegExp | null = null;
  let declarationMatcher: RegExp | null = null;
  if (typeof needle === 'string') {
    if (!needle) return undefined;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (options.isFilename) {
      matcher = new RegExp(`(^|[^A-Za-z0-9_.-])${escaped}(?=$|[^A-Za-z0-9_.-])`);
    } else if (/^SPEC-/i.test(needle)) {
      matcher = new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_-])`);
      declarationMatcher = new RegExp(`^(?:\\s*(?:[-*]|\\d+[.)])|\\|)\\s*\`${escaped}\``);
    }
  }

  let firstMatchLine: number | undefined;
  for (let i = 0; i < scannedLines.length; i += 1) {
    const entry = scannedLines[i];
    if (entry.inFence) continue;
    const searchableLine = searchInsideHtmlComments ? entry.line : entry.outside;

    if (!passedAnchor) {
      if (anchorMatcher && anchorMatcher.test(searchableLine)) {
        passedAnchor = true;
      }
      continue;
    }

    if (typeof searchNeedle === 'string') {
      if (matcher ? matcher.test(searchableLine) : searchableLine.includes(searchNeedle)) {
        if (!declarationMatcher || declarationMatcher.test(searchableLine)) {
          logDebug('Resolved finding line number', { needle, line: i + 1 });
          return i + 1;
        }
        if (firstMatchLine === undefined) {
          firstMatchLine = i + 1;
        }
      }
    } else if (searchNeedle.test(searchableLine)) {
      return i + 1;
    }
  }
  if (firstMatchLine !== undefined) {
    logDebug('Resolved finding line number', { needle, line: firstMatchLine });
  }
  return firstMatchLine;
}

export function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  let i = 0;
  let backtickFence = 0;
  const backtickIndex = indexBacktickRuns(inner);

  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '\\' && backtickFence === 0 && i + 1 < inner.length) {
      current += inner[i] + inner[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      let run = 0;
      while (i + run < inner.length && inner[i + run] === '`') {
        run += 1;
      }
      current += inner.slice(i, i + run);
      if (backtickFence === 0) {
        if (findClosingBacktickRunOnLine(backtickIndex, i + run, run) >= 0) {
          backtickFence = run;
        }
      } else if (backtickFence === run) {
        backtickFence = 0;
      }
      i += run;
      continue;
    }
    if (ch === '|' && backtickFence === 0) {
      cells.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }

  cells.push(current.trim());
  return cells;
}

/**
 * Line indexes that start a Setext heading (the text line, not the underline).
 * Only paragraph-like text immediately followed by `===`/`---` counts.
 */
export function findSetextHeadingLines(lines: string[], inFence?: (index: number) => boolean): Set<number> {
  const indexes = new Set<number>();
  for (let i = 1; i < lines.length; i += 1) {
    // Setext markers inside fenced code are literal text, not heading underlines.
    if (inFence?.(i) || inFence?.(i - 1)) continue;
    if (!/^ {0,3}(?:=+|-+)\s*$/.test(lines[i])) continue;
    const text = lines[i - 1];
    const trimmed = text.trim();
    if (!trimmed) continue;
    if (/^ {0,3}(?:#{1,6}\s|`{3,}|~{3,}|\||>)/.test(text)) continue;
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(text)) continue;
    // Indented code is not paragraph text: `    code` followed by `---` is a code block plus a
    // thematic break, not a Setext heading (misclassifying it splits changelog blocks).
    if (/^(?: {4}|\t)/.test(text)) continue;
    if (/^ {0,3}(?:=+|-+)\s*$/.test(text)) continue;
    if (trimmed.startsWith('<!--') || trimmed.endsWith('-->')) continue;
    indexes.add(i - 1);
  }
  return indexes;
}

export function isMarkdownSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  // GFM delimiter rows may omit the leading pipe, and allow a single hyphen per cell (`|-|-|`).
  if (!trimmed.includes('|')) return false;
  const cells = splitMarkdownTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-+:?$/.test(cell));
}

export function parseMarkdownTables(lines: string[]): MarkdownTable[] {
  const tables: MarkdownTable[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.includes('|') && i + 1 < lines.length && isMarkdownSeparatorRow(lines[i + 1])) {
      const headers = splitMarkdownTableRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        rows.push(splitMarkdownTableRow(lines[i]));
        i += 1;
      }
      tables.push({ headers, rows });
      continue;
    }
    i += 1;
  }
  return tables;
}

function stripHtmlCommentsFromLineWithSpanState(
  line: string,
  startInComment: boolean,
  literalOpenersFrom: number | undefined,
  spanState: {
    normalized: string;
    backtickIndex: BacktickRunIndex;
    lineOffset: number;
    spanCloseAbs: number;
  },
): { outside: string; inHtmlComment: boolean; spanCloseAbs: number } {
  let outside = '';
  let inComment = startInComment;
  let spanCloseAbs = spanState.spanCloseAbs;
  let i = 0;

  while (i < line.length) {
    if (inComment) {
      const end = line.indexOf('-->', i);
      if (end < 0) {
        return { outside, inHtmlComment: true, spanCloseAbs };
      }
      i = end + 3;
      inComment = false;
      continue;
    }

    const abs = spanState.lineOffset + i;
    if (spanCloseAbs > abs) {
      const endInLine = Math.min(spanCloseAbs - spanState.lineOffset, line.length);
      outside += line.slice(i, endInLine);
      i = endInLine;
      continue;
    }

    if (line[i] === '`') {
      let runLen = 0;
      while (i + runLen < line.length && line[i + runLen] === '`') {
        runLen += 1;
      }
      const closedAt = findClosingBacktickRunInParagraph(
        spanState.backtickIndex,
        spanState.normalized,
        abs + runLen,
        runLen,
      );
      if (closedAt >= 0) {
        spanCloseAbs = closedAt;
        const endInLine = Math.min(closedAt - spanState.lineOffset, line.length);
        outside += line.slice(i, endInLine);
        i = endInLine;
        continue;
      }
      outside += line.slice(i, i + runLen);
      i += runLen;
      continue;
    }

    if (line.startsWith('<!--', i)) {
      if (line.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (line.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      if (literalOpenersFrom !== undefined && i >= literalOpenersFrom) {
        outside += '<!--';
        i += 4;
        continue;
      }
      inComment = true;
      i += 4;
      continue;
    }

    outside += line[i];
    i += 1;
  }

  return { outside, inHtmlComment: inComment, spanCloseAbs };
}

export function stripHtmlCommentsFromLine(
  line: string,
  startInComment: boolean,
  literalOpenersFrom?: number,
): { outside: string; inHtmlComment: boolean } {
  let outside = '';
  let inComment = startInComment;
  let i = 0;
  const backtickIndex = indexBacktickRuns(line);

  while (i < line.length) {
    if (inComment) {
      const end = line.indexOf('-->', i);
      if (end < 0) {
        return { outside, inHtmlComment: true };
      }
      i = end + 3;
      inComment = false;
      continue;
    }

    if (line[i] === '`') {
      let runLen = 0;
      while (i + runLen < line.length && line[i + runLen] === '`') {
        runLen += 1;
      }
      const closedAt = findClosingBacktickRunOnLine(backtickIndex, i + runLen, runLen);
      if (closedAt >= 0) {
        outside += line.slice(i, closedAt);
        i = closedAt;
        continue;
      }
      outside += line.slice(i, i + runLen);
      i += runLen;
      continue;
    }

    if (line.startsWith('<!--', i)) {
      // `<!-->` and `<!--->` are complete empty comments by the HTML spec; treating them as
      // an opener left every scanner blind for the rest of the file.
      if (line.startsWith('<!-->', i)) {
        i += 5;
        continue;
      }
      if (line.startsWith('<!--->', i)) {
        i += 6;
        continue;
      }
      if (literalOpenersFrom !== undefined && i >= literalOpenersFrom) {
        // Unclosed comment: keep the opener as literal text so the tail stays visible.
        outside += '<!--';
        i += 4;
        continue;
      }
      inComment = true;
      i += 4;
      continue;
    }

    outside += line[i];
    i += 1;
  }

  return { outside, inHtmlComment: inComment };
}

export function compareCodePoints(a: string, b: string): number {
  const aIter = a[Symbol.iterator]();
  const bIter = b[Symbol.iterator]();
  while (true) {
    const aNext = aIter.next();
    const bNext = bIter.next();
    if (aNext.done || bNext.done) {
      return aNext.done === bNext.done ? 0 : aNext.done ? -1 : 1;
    }
    const aPoint = aNext.value.codePointAt(0) ?? 0;
    const bPoint = bNext.value.codePointAt(0) ?? 0;
    if (aPoint !== bPoint) return aPoint - bPoint;
  }
}

// `findLineNumber` is called once per finding/ID against the same few spec contents.
// Cache the (pure) line scan so repeated lookups reuse it instead of rescanning each line.
const SCANNED_LINES_CACHE_LIMIT = 4;
const scannedLinesCache = new Map<string, ScannedMarkdownLine[]>();

function scanMarkdownLinesCached(content: string): ScannedMarkdownLine[] {
  const cached = scannedLinesCache.get(content);
  if (cached) {
    // Refresh LRU order.
    scannedLinesCache.delete(content);
    scannedLinesCache.set(content, cached);
    return cached;
  }
  const scanned = scanMarkdownLines(content);
  scannedLinesCache.set(content, scanned);
  if (scannedLinesCache.size > SCANNED_LINES_CACHE_LIMIT) {
    const oldest = scannedLinesCache.keys().next().value;
    if (oldest !== undefined) scannedLinesCache.delete(oldest);
  }
  return scanned;
}
