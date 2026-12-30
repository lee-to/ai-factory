import path from 'path';
import type { MarkdownSection } from './types.js';
import { isContextsMapHeading } from './hashing.js';
import { isAppRequirementId, isCapId, isValidSpecId } from './ids.js';
import { logDebug } from './log.js';
import {
  extractInlineHeadingSectionTags,
  findSection,
  isMarkdownSeparatorRow,
  parseMarkdownTables,
  scanMarkdownLines,
  splitMarkdownTableRow,
  stripHtmlCommentsOutsideInlineCode,
  visibleSectionLines,
} from './markdown.js';
import { resolveColumnIndex } from './scope.js';

// Markdown-derived facts: open questions, transitive depends_on pins, declared SPEC IDs and
// the Contexts Map file -> context ID mapping.
export function countOpenQuestions(sections: MarkdownSection[]): number {
  const section = findSection(sections, 'open-questions', /^##\s+(?:\d+\.\s*)?Open Questions\b/i);
  if (!section) return 0;

  // Commented-out questions and fenced examples are not open: keep only visible section lines.
  const visibleLines = visibleSectionLines(section.bodyLines);

  let count = 0;
  for (const raw of visibleLines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    // Ignore Markdown horizontal rules (`---`, `***`).
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;

    const bulletMatch = trimmed.match(/^(?:[-*]|\d+[.)])\s+(.+)$/);
    if (!bulletMatch) continue;

    let body = bulletMatch[1].trim();
    // Resolved checkboxes (`- [x] ...`) are no longer open questions.
    if (/^\[[xX]\]\s*/.test(body)) continue;
    body = body.replace(/^\[ \]\s*/, '').trim();
    if (!body || /^(\[?none\]?|n\/a|—|-)$/i.test(body)) continue;
    if (/^\[None,\s*or explicit unresolved items/i.test(body)) continue;
    count += 1;
  }

  // Table-form open questions (`| Question | Owner |`) count too; header and separator
  // rows are already excluded by parseMarkdownTables.
  for (const table of parseMarkdownTables(visibleLines)) {
    for (const cells of table.rows) {
      const joined = cells.join(' ').replace(/[`*]/g, '').trim();
      if (!joined) continue;
      if (/^(\[?none\]?|n\/a|—|-)$/i.test(joined)) continue;
      if (cells.some(cell => /^\[[xX]\](\s|$)/.test(cell.replace(/[`*]/g, '').trim()))) continue;
      count += 1;
    }
  }
  return count;
}

export interface UnpinnedSpecDependency {
  /** Declared `depends_on` id that is not pinned. */
  dependency: string;
  /** Resolved file of that dependency. */
  dependencyFile: string;
  /** Pinned spec file whose dependency closure requires it. */
  requiredBy: string;
}

/**
 * Walk the transitive `depends_on` closure of pinned spec files and report every dependency
 * that is not itself pinned. `## Spec Context` is only complete when the closure is pinned:
 * otherwise a change to a dependency's invariants never shows up as pin drift.
 */
export function findUnpinnedTransitiveDependencies(
  pinnedRels: Iterable<string>,
  specs: Map<string, { id?: string; dependsOn?: string[] }>,
): UnpinnedSpecDependency[] {
  const relById = new Map<string, string>();
  for (const [rel, info] of specs) {
    if (info.id && !relById.has(info.id)) relById.set(info.id, rel);
  }
  const pinned = new Set([...pinnedRels].map(rel => rel.replace(/^\.\//, '')));
  const visited = new Set(pinned);
  const queue: Array<{ rel: string; root: string }> = [...pinned].map(rel => ({ rel, root: rel }));
  const missing: UnpinnedSpecDependency[] = [];
  const reported = new Set<string>();

  while (queue.length > 0) {
    const { rel, root } = queue.shift()!;
    for (const depId of specs.get(rel)?.dependsOn ?? []) {
      const depRel = relById.get(depId);
      if (!depRel) continue; // unknown dependencies are reported by the graph checks
      if (!pinned.has(depRel) && !reported.has(depRel)) {
        reported.add(depRel);
        // Attribute to the pinned root so the message never claims an unpinned spec is pinned.
        missing.push({ dependency: depId, dependencyFile: depRel, requiredBy: root });
      }
      if (!visited.has(depRel)) {
        visited.add(depRel);
        queue.push({ rel: depRel, root });
      }
    }
  }
  return missing;
}

export interface DeclaredSpecBullet {
  id: string;
  line: string;
  lineNo: number;
  /** Replacement ID when the line carries the `[Superseded by SPEC-...]` marker (§1.4). */
  supersededBy?: string;
}

// Single-rule supersede protocol (SPEC-UPDATE-AND-AUDIT §1.4): the retired requirement line
// keeps its ID and gains `[Superseded by SPEC-<CTX>-REQ-NNN]`; such declarations are historical.
const SUPERSEDED_MARKER_RE = /\[superseded\s+by\s+`?(SPEC-[A-Z0-9-]+)`?\s*\]/i;

function scanSpecDeclarations(
  content: string,
  isOverview: boolean,
): { ids: string[]; bullets: DeclaredSpecBullet[] } {
  const scanned = scanMarkdownLines(content);
  const ids: string[] = [];
  const bullets: DeclaredSpecBullet[] = [];
  let tableHeader: string[] | null = null;
  let inTable = false;
  let inHtmlComment = false;
  // Heading stack: a reference-only ancestor (e.g. `## Coverage` -> `### Notes`) keeps its
  // descendants reference-only instead of letting an H3 re-enable declarations.
  const headingStack: string[] = [];
  // A marker only tags a section while that section has no body content yet: a marker left
  // after prose must not retroactively make the whole section reference-only.
  const headingHasContent: boolean[] = [];
  const isDeclarationTable = (headers: string[] | null): boolean =>
    Boolean(headers?.some(header => /^(?:AC|Cap(?:ability)?)\s*ID$/i.test(header.trim())));
  // Reference-only sections (coverage appendices, trace matrices, changelogs) mention IDs;
  // they do not declare them - otherwise an appendix bullet both duplicates a declaration and
  // "resolves" an AC link to a requirement that exists nowhere else. The explicit
  // `<!-- aif:section:references -->` marker (or a known reference-only tag) is
  // language-independent; the heading keywords remain the fallback.
  const isReferenceOnlySection = (heading: string): boolean => {
    if (/aif:section:(?:references?|coverage|trace(?:ability)?|changelog|open-questions)\b/i.test(heading)) {
      return true;
    }
    const cleanTitle = stripHtmlCommentsOutsideInlineCode(heading).trim();
    return /^(?:\d+(?:\.\d+)*\.?\s+)?(?:coverage(?:\s+(?:appendix|matrix|table|report|summary|notes))?|appendix|references?|trace(?:ability)?(?:\s+(?:matrix|notes))?|change\s*log|spec\s+changelog|open\s+questions)(?:\s*$|\s*[:：—–-])/i.test(cleanTitle);
  };

  for (let i = 0; i < scanned.length; i += 1) {
    const entry = scanned[i];
    if (entry.inFence) {
      inTable = false;
      tableHeader = null;
      inHtmlComment = Boolean(entry.endsInHtmlComment);
      continue;
    }
    inHtmlComment = Boolean(entry.startsInHtmlComment);
    const line = entry.outside;
    const trimmed = line.trim();

    const headingMatch = line.match(/^ {0,3}(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      inTable = false;
      tableHeader = null;
      const level = headingMatch[1].length;
      headingStack[level - 1] = headingMatch[2];
      headingStack.length = level;
      headingHasContent[level - 1] = false;
      headingHasContent.length = level;
    }
    // Section markers are HTML comments, which `outside` strips: inspect the raw line only
    // outside enclosing comments so a commented-out marker cannot silence real declarations.
    if (headingStack.length > 0) {
      const deepest = headingStack.length - 1;
      const markerTags = extractInlineHeadingSectionTags(entry.line, inHtmlComment);
      if (markerTags.length > 0 && (headingMatch || !headingHasContent[deepest])) {
        headingStack[deepest] =
          `${headingStack[deepest]} ${markerTags.map(t => `aif:section:${t}`).join(' ')}`;
      } else if (inHtmlComment && /<!--\s*aif:section:[a-z0-9-]+\s*-->/i.test(entry.line)) {
        logDebug('[FIX] Ignored section marker inside HTML comment during ID declaration scan', {
          lineNo: entry.lineNo,
        });
      }
    }
    inHtmlComment = Boolean(entry.endsInHtmlComment);
    if (headingMatch) continue;
    if (trimmed !== '' && headingStack.length > 0) {
      headingHasContent[headingStack.length - 1] = true;
    }
    const inReferenceOnlySection = headingStack.some(heading => heading && isReferenceOnlySection(heading));

    if (trimmed.includes('|')) {
      const next = scanned[i + 1];
      if (!inTable && next && !next.inFence && isMarkdownSeparatorRow(next.outside)) {
        tableHeader = splitMarkdownTableRow(trimmed);
        inTable = true;
        continue;
      }
      if (inTable) {
        const firstCell = (splitMarkdownTableRow(trimmed)[0] ?? '').replace(/`/g, '').trim();
        if (!inReferenceOnlySection && isValidSpecId(firstCell) && isDeclarationTable(tableHeader)) {
          if (isOverview || !isCapId(firstCell)) ids.push(firstCell);
        }
        continue;
      }
    } else {
      inTable = false;
      tableHeader = null;
    }

    if (inReferenceOnlySection) continue;

    // Only declaration-shaped bullets declare an ID: `- \`ID\` [tag]: statement`. A pure
    // reference bullet (`- \`ID\` - verified by \`AC\``) in a coverage appendix must not turn
    // into a second declaration (false duplicate) nor satisfy a broken-link check.
    const bullet = line.match(/^\s*(?:[-*]|\d+[.)])\s+`([A-Z0-9-]+)`\s*(?:\[[^\]]*\])?\s*:/);
    if (!bullet) continue;
    const id = bullet[1];
    if (!isValidSpecId(id)) continue;
    if (!isOverview && isCapId(id)) continue;
    // 00-overview.md declares CAPs and global APP-context requirements. AC bullets are
    // excluded because APP ACs are declared from the overview AC table itself (the table
    // branch below), not from prose bullets. Other kinds there are references.
    if (isOverview && !isCapId(id) && !isAppRequirementId(id)) continue;
    ids.push(id);
    const supersededMatch = line.match(SUPERSEDED_MARKER_RE);
    bullets.push({
      id,
      line,
      lineNo: entry.lineNo,
      ...(supersededMatch ? { supersededBy: supersededMatch[1].toUpperCase() } : {}),
    });
  }
  return { ids, bullets };
}

/**
 * Extract SPEC IDs from declaration sites only: requirement bullets (contexts; NFR/CAP bullets
 * in the overview) and the first cell of AC/Cap ID tables. References such as overview
 * cross-context mentions or coverage appendices are not declarations and must not create
 * duplicate-ID failures.
 */
export function extractDeclaredSpecIds(content: string, isOverview: boolean): string[] {
  return scanSpecDeclarations(content, isOverview).ids;
}

/**
 * Extract declaration-site bullets (`- \`SPEC-...\`: ...`) outside reference-only sections
 * so EARS quality checks inspect only actual requirement declarations.
 */
export function extractDeclaredSpecBullets(content: string, isOverview: boolean): DeclaredSpecBullet[] {
  return scanSpecDeclarations(content, isOverview).bullets;
}

export function parseContextFileToIdMap(overviewSections: MarkdownSection[]): Map<string, string> {
  const map = new Map<string, string>();
  const contextsSection =
    overviewSections.find(sec => sec.tag === 'contexts-map' || sec.tags?.includes('contexts-map')) ??
    overviewSections.find(sec => isContextsMapHeading(sec.heading));
  if (!contextsSection) return map;
  const tables = parseMarkdownTables(visibleSectionLines(contextsSection.bodyLines));
  if (tables.length === 0) return map;

  const table =
    tables.find(
      t =>
        t.headers.some(h => /^Context\s*ID$/i.test(h)) &&
        t.headers.some(h => /^Spec\s*File$/i.test(h)),
    ) ?? tables[0];
  const idCol = resolveColumnIndex(table.headers, /^Context\s*ID$/i, 1, 3);
  const fileCol = resolveColumnIndex(table.headers, /^Spec\s*File$/i, 2, 3);
  if (idCol < 0 || fileCol < 0) return map;

  for (const cells of table.rows) {
    if (cells.length <= Math.max(idCol, fileCol)) continue;
    const contextId = cells[idCol].replace(/`/g, '').trim().toLowerCase();
    const linkMatch =
      cells[fileCol].match(/\(([^)#]+\.md)(?:#[^)]*)?\)/) ??
      cells[fileCol].match(/<([^>#]+\.md)(?:#[^>]*)?>/) ??
      cells[fileCol].match(/([^\s`()<>]+\.md)/);
    const fileBase = linkMatch ? path.basename(linkMatch[1]).toLowerCase() : '';
    if (contextId && fileBase) {
      if (!map.has(fileBase)) map.set(fileBase, contextId);
    }
  }
  return map;
}

