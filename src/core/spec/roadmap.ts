import { isMarkdownSeparatorRow, scanMarkdownLines, splitMarkdownTableRow } from './markdown.js';

export interface RoadmapMilestoneEntry {
  name: string;
  order: number;
  done: boolean;
  line: number;
  rawLine: string;
}

// Top-level milestone checkboxes only; indented sub-checkboxes are tasks/notes, not milestones.
const MILESTONE_CHECKBOX_RE = /^-\s*\[([ xX])\]\s*\*\*(.+?)\*\*\s*(?:[-–—:]\s*)?(.*)$/;
const CODE_PREFIX_RE = /^(?:M\d+|Milestone\s+\d+|Phase\s+\d+)$/i;
// Section headings match their canonical English names only. Artifacts may be written in another
// language, but parsing does not maintain per-language heading aliases: a translated heading is
// not a contract, and `paths.roadmap` content is owned by the user.
const MILESTONES_HEADING_RE = /^##\s+(?:\d+\.\s*)?Milestones(?=$|[\s:：])/i;
const COMPLETED_HEADING_RE = /^##\s+(?:\d+\.\s*)?Completed(?=$|[\s:：])/i;

/**
 * Parse milestone checkbox entries from `ROADMAP.md` (`## Milestones` when present,
 * otherwise top-level checklist items outside `## Completed`). Fenced code blocks and
 * HTML comments are examples, not milestones.
 */
export function parseRoadmapMilestones(roadmapText: string): RoadmapMilestoneEntry[] {
  const scanned = scanMarkdownLines(roadmapText);
  const hasMilestonesHeading = scanned.some(
    entry => !entry.inFence && MILESTONES_HEADING_RE.test(entry.outside.trim()),
  );
  const entries: RoadmapMilestoneEntry[] = [];
  let inActiveSection = !hasMilestonesHeading;

  for (const entry of scanned) {
    if (entry.inFence) continue;
    const trimmed = entry.outside.trim();
    if (/^##\s+/.test(trimmed)) {
      if (hasMilestonesHeading) {
        inActiveSection = MILESTONES_HEADING_RE.test(trimmed);
      } else {
        inActiveSection = !COMPLETED_HEADING_RE.test(trimmed);
      }
      continue;
    }
    if (!inActiveSection) continue;
    const match = entry.outside.match(MILESTONE_CHECKBOX_RE);
    if (!match) continue;
    entries.push({
      name: match[2].trim(),
      order: entries.length,
      done: match[1].toLowerCase() === 'x',
      line: entry.lineNo,
      rawLine: entry.outside,
    });
  }

  return entries;
}

/**
 * Parse completed milestone rows from the `## Completed` Markdown table (`| Milestone | Date |`).
 * Entries are returned with `done: true` so target-milestone existence checks accept archived
 * milestones without flagging `spec-roadmap-mismatch` and dependency-order checks skip them.
 */
export function parseRoadmapCompletedMilestones(roadmapText: string): RoadmapMilestoneEntry[] {
  const scanned = scanMarkdownLines(roadmapText);
  const entries: RoadmapMilestoneEntry[] = [];
  let inCompleted = false;
  let sawSeparator = false;

  for (const entry of scanned) {
    if (entry.inFence) continue;
    const trimmed = entry.outside.trim();
    if (/^##\s+/.test(trimmed)) {
      inCompleted = COMPLETED_HEADING_RE.test(trimmed);
      sawSeparator = false;
      continue;
    }
    if (!inCompleted) continue;
    if (isMarkdownSeparatorRow(entry.outside)) {
      sawSeparator = true;
      continue;
    }
    if (!trimmed.startsWith('|')) continue;
    const cells = splitMarkdownTableRow(trimmed);
    if (cells.length === 0) continue;
    if (!sawSeparator) continue;
    const name = cells[0].replace(/^\*\*(.+)\*\*$/, '$1').trim();
    if (!name || /^[-–—]+$/.test(name)) continue;
    entries.push({
      name,
      order: entries.length,
      done: true,
      line: entry.lineNo,
      rawLine: entry.outside,
    });
  }

  return entries;
}

/**
 * Resolve a milestone label (`Target Milestone` or `--milestone`) against parsed ROADMAP entries.
 * Prefers exact case-insensitive matches, with a unique boundary-aware fallback when a milestone
 * code (e.g. `M1` or `Phase 1`) prefixes a full title like `M1 Foundation` or `Phase 1: Core`.
 */
export function resolveRoadmapMilestone(
  entries: RoadmapMilestoneEntry[],
  rawTarget: string,
): RoadmapMilestoneEntry | undefined {
  // Strip formatting from both sides: the ROADMAP entry keeps its markdown (`**M1 `Core`**`),
  // while the target usually arrives copied without it.
  const normalizeMilestoneLabel = (value: string): string =>
    value.replace(/[`"']/g, '').trim();
  const clean = normalizeMilestoneLabel(rawTarget);
  if (!clean) return undefined;

  const exactFor = (target: string): RoadmapMilestoneEntry | undefined => {
    const lower = target.toLowerCase();
    return entries.find(entry => normalizeMilestoneLabel(entry.name).toLowerCase() === lower);
  };
  const prefixedFor = (target: string): RoadmapMilestoneEntry | undefined => {
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const separatorPattern = CODE_PREFIX_RE.test(target)
      ? new RegExp(`^${escaped}(?:[:—–-]\\s*|\\s+)(?=\\S)`, 'i')
      : new RegExp(`^${escaped}\\s*[:—–-]\\s*\\S`, 'i');
    const prefixed = entries.filter(entry => separatorPattern.test(normalizeMilestoneLabel(entry.name)));
    return prefixed.length === 1 ? prefixed[0] : undefined;
  };

  const exact = exactFor(clean);
  if (exact) return exact;
  const prefixed = prefixedFor(clean);
  if (prefixed) return prefixed;

  // `depends on M1 (Core)` style: a milestone code followed by a parenthesized subtitle
  // resolves by the bare code when it matches exactly one entry.
  let stripped = clean;
  while (/\s*\([^()]*\)\s*$/.test(stripped)) {
    stripped = stripped.replace(/\s*\([^()]*\)\s*$/, '').trim();
  }
  if (stripped !== clean) {
    const strippedExact = exactFor(stripped);
    if (strippedExact) return strippedExact;
    return prefixedFor(stripped);
  }
  return undefined;
}

/**
 * Extract `depends on <Milestone>` targets from a milestone line, ignoring trailing `(Specs: ...)`
 * annotations, outer parentheses around `(depends on ...)`, and splitting comma/semicolon-separated
 * dependencies. When `entries` is supplied, full milestone names containing ` - ` / ` — ` are resolved
 * before stripping trailing prose.
 */
function stripSpecsAnnotations(rawLine: string): string {
  // Strip `(Specs: ...)` with balanced parentheses so nested notes like `(Specs: (see M1))`
  // do not leave a stray `)` in the dependency clause.
  let out = '';
  let i = 0;
  while (i < rawLine.length) {
    const match = rawLine.slice(i).match(/^\s*\(Specs\s*:/i);
    if (match) {
      let depth = 1;
      let j = i + match[0].length;
      while (j < rawLine.length && depth > 0) {
        if (rawLine[j] === '(') depth += 1;
        else if (rawLine[j] === ')') depth -= 1;
        j += 1;
      }
      if (depth === 0) {
        i = j;
        continue;
      }
    }
    out += rawLine[i];
    i += 1;
  }
  return out;
}

export function extractRoadmapMilestoneDependencies(
  rawLine: string,
  entries?: RoadmapMilestoneEntry[],
): string[] {
  const withoutSpecs = stripSpecsAnnotations(rawLine);
  const depMatch = withoutSpecs.match(/(\()?\bdepends on\s*:?\s+(.+)$/i);
  if (!depMatch) return [];

  let depClause = depMatch[2];
  if (depMatch[1] === '(') {
    // Balance nested parentheses: `depends on M1 (Core)` must keep the full milestone name.
    let depth = 1;
    let end = -1;
    for (let i = 0; i < depClause.length; i += 1) {
      if (depClause[i] === '(') depth += 1;
      else if (depClause[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end >= 0) depClause = depClause.slice(0, end);
  }
  const stripOuterParens = (value: string): string => {
    const trimmed = value.trim();
    return trimmed.length > 2 && trimmed.startsWith('(') && trimmed.endsWith(')')
      ? trimmed.slice(1, -1).trim()
      : trimmed;
  };
  depClause = stripOuterParens(depClause);
  const cleanClause = depClause.replace(/[;.,:]+$/, '').trim();
  if (!cleanClause) return [];
  if (entries && resolveRoadmapMilestone(entries, cleanClause)) {
    return [cleanClause];
  }

  // Split on comma/semicolon only at top level so `M1 (Core, Auth)` stays one dependency.
  const topLevelParts: string[] = [];
  {
    let current = '';
    let depth = 0;
    for (const ch of depClause) {
      if (ch === '(') depth += 1;
      else if (ch === ')' && depth > 0) depth -= 1;
      if ((ch === ',' || ch === ';') && depth === 0) {
        topLevelParts.push(current);
        current = '';
        continue;
      }
      current += ch;
    }
    topLevelParts.push(current);
  }
  const expandPart = (rawPart: string): string[] => {
    const part = rawPart.trim().replace(/[;.,:]+$/, '').trim();
    if (!part) return [];
    if (!entries) {
      const stripped = part.replace(/\s+[—–-]\s+.*$/, '').trim();
      return stripped ? [stripped] : [];
    }
    if (resolveRoadmapMilestone(entries, part)) return [part];
    // `depends on M1 and M2` lists several milestones in one clause. Every piece must
    // resolve: a prefix match against a shorter milestone name is deliberately rejected.
    const conjunctionParts = part.split(/\s+(?:and|or)\s+/i).map(p => p.trim()).filter(Boolean);
    if (conjunctionParts.length > 1 && conjunctionParts.every(p => resolveRoadmapMilestone(entries, p))) {
      return conjunctionParts;
    }
    return [part.replace(/\s+[—–-]\s+.*$/, '').replace(/[;.,:]+$/, '').trim()];
  };
  return topLevelParts.flatMap(expandPart).filter(Boolean);
}
