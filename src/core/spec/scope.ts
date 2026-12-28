import type { MarkdownSection, MarkdownTable, ScopeRow } from './types.js';
import { isAcId, isCapId, TRACE_REQ_LIKE_SPEC_ID_RE, extractSpecTokens } from './ids.js';
import { compareCodePoints, findSection, parseMarkdownTables, visibleSectionLines } from './markdown.js';
import { logDebug } from './log.js';
import type { PlanScopeLeak } from './plan-scan.js';

function parseScopeStatusTag(cell: string): 'mvp' | 'ext' | 'backlog' | 'out_of_scope' | null {
  const clean = cell.replace(/`/g, '').trim();
  if (clean === '[MVP]') return 'mvp';
  if (clean === '[Backlog + extension point]') return 'ext';
  if (clean === '[Backlog]') return 'backlog';
  if (clean === '[Out of Scope]') return 'out_of_scope';
  return null;
}

export function resolveColumnIndex(headers: string[], namePattern: RegExp, fallbackIdx: number, expectedMinCols: number): number {
  const matched = headers.findIndex(h => namePattern.test(h));
  if (matched >= 0) return matched;
  return headers.length >= expectedMinCols ? fallbackIdx : -1;
}

export function parseScopeTableRows(section: MarkdownSection | undefined, isOverview: boolean): {
  rows: ScopeRow[];
  hasTable: boolean;
  malformedHeader: boolean;
} {
  if (!section) return { rows: [], hasTable: false, malformedHeader: false };
  const tables = parseMarkdownTables(visibleSectionLines(section.bodyLines));
  if (tables.length === 0) return { rows: [], hasTable: false, malformedHeader: false };

  // Prefer the actual scope register over an earlier legend/example table in the same section.
  const hasScopeHeaders = (headers: string[]): boolean =>
    headers.some(h => /^Cap(?:ability)?\s*ID$/i.test(h)) &&
    headers.some(h => /^Status$/i.test(h)) &&
    headers.some(h => /^Linked\s*Reqs?$/i.test(h)) &&
    (!isOverview || headers.some(h => /^Target\s*Milestone$/i.test(h)));
  const table = tables.find(t => hasScopeHeaders(t.headers)) ?? tables[0];
  const minCols = isOverview ? 7 : 6;
  const capCol = resolveColumnIndex(table.headers, /^Cap(?:ability)?\s*ID$/i, 0, minCols);
  const contextCol = isOverview ? resolveColumnIndex(table.headers, /^Context$/i, 1, minCols) : -1;
  const itemCol = resolveColumnIndex(table.headers, /^(?:Item|Capability)$/i, isOverview ? 2 : 1, minCols);
  const statusCol = resolveColumnIndex(table.headers, /^Status$/i, isOverview ? 3 : 2, minCols);
  const linkedCol = resolveColumnIndex(table.headers, /^Linked\s*Reqs?$/i, isOverview ? 4 : 3, minCols);
  const extCol = resolveColumnIndex(table.headers, /^Extension/i, isOverview ? 5 : 4, minCols);
  const milestoneCol = isOverview ? resolveColumnIndex(table.headers, /^Target\s*Milestone$/i, 6, minCols) : -1;

  if (capCol < 0 || statusCol < 0 || linkedCol < 0 || (isOverview && milestoneCol < 0)) {
    return { rows: [], hasTable: true, malformedHeader: true };
  }

  const rows: ScopeRow[] = [];
  for (const cells of table.rows) {
    if (cells.length < Math.max(capCol, statusCol, linkedCol, extCol, milestoneCol) + 1) {
      rows.push({
        contextName: '',
        itemName: '',
        statusTag: null,
        linkedReqs: '',
        extensionContract: '',
        targetMilestone: '',
        malformed: true,
      });
      continue;
    }

    const capCell = cells[capCol].replace(/`/g, '').trim();
    const statusTag = parseScopeStatusTag(cells[statusCol]);
    const hasValidCapId = isCapId(capCell);
    rows.push({
      capId: capCell || undefined,
      contextName: contextCol >= 0 ? (cells[contextCol] ?? '').replace(/`/g, '').trim() : '',
      itemName: itemCol >= 0 ? (cells[itemCol] ?? '').trim() : '',
      statusTag,
      linkedReqs: cells[linkedCol] ?? '',
      extensionContract: extCol >= 0 ? (cells[extCol] ?? '') : '',
      targetMilestone: milestoneCol >= 0 ? (cells[milestoneCol] ?? '') : '',
      malformed: statusTag === null || !hasValidCapId,
    });
  }

  return { rows, hasTable: true, malformedHeader: false };
}

export function countScopeTagsFromRows(rows: ScopeRow[]): { mvp: number; ext: number; backlog: number; outOfScope: number } {
  let mvp = 0;
  let ext = 0;
  let backlog = 0;
  let outOfScope = 0;

  for (const row of rows) {
    if (row.statusTag === 'mvp') mvp += 1;
    else if (row.statusTag === 'ext') ext += 1;
    else if (row.statusTag === 'backlog') backlog += 1;
    else if (row.statusTag === 'out_of_scope') outOfScope += 1;
  }

  return { mvp, ext, backlog, outOfScope };
}

export interface ResolvedScopeRowLinks {
  row: ScopeRow;
  capId: string;
  hasValidCapId: boolean;
  linkedReqs: string[];
  linkedAcs: string[];
}

/**
 * Resolve a Master Scope Register row's capability ID, linked requirements, and linked acceptance criteria
 * (both directly referenced in `Linked Reqs` and transitively linked via `ac.linkedReqIds`).
 */
export function resolveScopeRowLinks(
  row: ScopeRow,
  allAcRows: Array<{ acId: string; linkedReqIds: string[] }>,
  filters?: { declaredReqIds?: Set<string>; declaredAcIds?: Set<string> },
): ResolvedScopeRowLinks {
  const capId = row.capId?.trim() ?? '';
  const hasValidCapId = isCapId(capId);
  const tokens = extractSpecTokens(row.linkedReqs);
  const linkedReqs = [...new Set(tokens)].filter(
    t =>
      TRACE_REQ_LIKE_SPEC_ID_RE.test(t) &&
      (!filters?.declaredReqIds || filters.declaredReqIds.has(t)),
  );
  const linkedReqSet = new Set(linkedReqs);
  const linkedAcSet = new Set<string>(
    tokens.filter(
      t =>
        isAcId(t) &&
        (!filters?.declaredAcIds || filters.declaredAcIds.has(t)),
    ),
  );
  for (const ac of allAcRows) {
    // allAcRows values are expected to be canonical already (parseAcceptanceCriteriaRows
    // rejects non-canonical IDs), but never re-link a malformed AC through a REQ match.
    if (!isAcId(ac.acId)) continue;
    if (ac.linkedReqIds.some(reqId => linkedReqSet.has(reqId))) {
      linkedAcSet.add(ac.acId);
    }
  }
  return {
    row,
    capId,
    hasValidCapId,
    linkedReqs,
    linkedAcs: [...linkedAcSet].sort(compareCodePoints),
  };
}

export function findPlanScopeLeaks(
  overviewScopeRows: ScopeRow[],
  allAcRows: Array<{ acId: string; linkedReqIds: string[] }>,
  planTokens: { inScopeTokens: Set<string>; taskAndPhaseTokens: Set<string>; outOfSectionNoteTokens?: Set<string> },
): PlanScopeLeak[] {
  const { active: activeMvpOrExtTokens } = collectScopeTokenBuckets(overviewScopeRows, allAcRows);
  const parsedRows = overviewScopeRows.map(row => resolveScopeRowLinks(row, allAcRows));

  const leaks: PlanScopeLeak[] = [];
  for (const entry of parsedRows) {
    if (!entry.hasValidCapId) continue;
    if (entry.row.statusTag !== 'backlog' && entry.row.statusTag !== 'out_of_scope') continue;
    const leakTokens = [
      entry.capId,
      ...entry.linkedReqs.filter(id => !activeMvpOrExtTokens.has(id)),
      ...entry.linkedAcs.filter(id => !activeMvpOrExtTokens.has(id)),
    ];
    const matchedTokens = [...new Set(leakTokens)].filter(
      tok =>
        planTokens.inScopeTokens.has(tok) ||
        planTokens.taskAndPhaseTokens.has(tok) ||
        Boolean(planTokens.outOfSectionNoteTokens?.has(tok)),
    );
    if (matchedTokens.length > 0) {
      leaks.push({
        capId: entry.capId,
        statusTag: entry.row.statusTag,
        matchedTokens: matchedTokens.sort(compareCodePoints),
      });
    }
  }
  return leaks;
}

export interface ScopeTokenBuckets {
  active: Set<string>;
  backlog: Set<string>;
  outOfScope: Set<string>;
}

/**
 * Group every CAP/REQ/AC reachable from Master Scope Register rows by scope status
 * (`[MVP]`/`[Backlog + extension point]` vs `[Backlog]` vs `[Out of Scope]`).
 */
export function collectScopeTokenBuckets(
  overviewScopeRows: ScopeRow[],
  allAcRows: Array<{ acId: string; linkedReqIds: string[] }>,
): ScopeTokenBuckets {
  const buckets: ScopeTokenBuckets = {
    active: new Set<string>(),
    backlog: new Set<string>(),
    outOfScope: new Set<string>(),
  };

  for (const row of overviewScopeRows) {
    const resolved = resolveScopeRowLinks(row, allAcRows);
    const bucket =
      row.statusTag === 'mvp' || row.statusTag === 'ext'
        ? buckets.active
        : row.statusTag === 'backlog'
          ? buckets.backlog
          : row.statusTag === 'out_of_scope'
            ? buckets.outOfScope
            : null;
    if (!bucket) continue;
    if (resolved.capId) bucket.add(resolved.capId);
    for (const id of resolved.linkedReqs) bucket.add(id);
    for (const id of resolved.linkedAcs) bucket.add(id);
  }
  return buckets;
}

export interface PlanGuardrailMismatch {
  kind: 'deferred' | 'excluded';
  token: string;
  reason: 'active' | 'backlog' | 'out_of_scope' | 'unknown';
}

/**
 * Validate a plan's `Deferred (Backlog):` / `Excluded (Out of Scope):` guardrails against
 * 00-overview.md: deferred entries must be `[Backlog]` and excluded entries `[Out of Scope]`.
 */
export function findPlanGuardrailMismatches(
  overviewScopeRows: ScopeRow[],
  allAcRows: Array<{ acId: string; linkedReqIds: string[] }>,
  planTokens: { deferredTokens: Set<string>; excludedTokens: Set<string> },
): PlanGuardrailMismatch[] {
  const { active: activeTokens, backlog: backlogTokens, outOfScope: outOfScopeTokens } =
    collectScopeTokenBuckets(overviewScopeRows, allAcRows);

  const mismatches: PlanGuardrailMismatch[] = [];
  for (const token of planTokens.deferredTokens) {
    if (backlogTokens.has(token)) continue;
    mismatches.push({
      kind: 'deferred',
      token,
      reason: activeTokens.has(token) ? 'active' : outOfScopeTokens.has(token) ? 'out_of_scope' : 'unknown',
    });
  }
  for (const token of planTokens.excludedTokens) {
    if (outOfScopeTokens.has(token)) continue;
    mismatches.push({
      kind: 'excluded',
      token,
      reason: activeTokens.has(token) ? 'active' : backlogTokens.has(token) ? 'backlog' : 'unknown',
    });
  }
  return mismatches;
}

interface AcceptanceCriteriaTable {
  table: MarkdownTable;
  acCol: number;
  linkedCol: number;
}

/**
 * Resolve the Acceptance Criteria tables (or the first table as a fallback) and their
 * AC ID / Linked Req(s) columns. Shared by the parser and the malformed-row detector so
 * both always inspect the same rows.
 */
function resolveAcceptanceCriteriaTables(sections: MarkdownSection[]): AcceptanceCriteriaTable[] {
  const section = findSection(sections, 'acceptance-criteria', /Acceptance Criteria/i);
  if (!section) return [];

  const tables = parseMarkdownTables(visibleSectionLines(section.bodyLines));
  if (tables.length === 0) return [];

  const matchingTables = tables.filter(
    t =>
      t.headers.some(h => /^AC\s*ID$/i.test(h)) &&
      t.headers.some(h => /^Linked\s*Req/i.test(h)),
  );
  const selectedTables = matchingTables.length > 0 ? matchingTables : [tables[0]];
  return selectedTables.map(table => ({
    table,
    acCol: resolveColumnIndex(table.headers, /^AC\s*ID$/i, 0, 4),
    linkedCol: resolveColumnIndex(table.headers, /^Linked\s*Req/i, 1, 4),
  }));
}

/**
 * Parse canonical AC rows from the Acceptance Criteria section. Rows whose AC ID is not a
 * canonical `SPEC-<CTX>-AC-<NNN>` are skipped; `source` (a spec file path) is only used in
 * the debug log for those skips.
 */
export function parseAcceptanceCriteriaRows(sections: MarkdownSection[], source?: string): Array<{
  acId: string;
  linkedReqIds: string[];
  category: string;
  verificationMethod: string;
}> {
  const cellText = (cells: string[], col: number): string =>
    col >= 0 && cells[col] !== undefined ? cells[col].replace(/`/g, '').trim() : '';
  const results: Array<{ acId: string; linkedReqIds: string[]; category: string; verificationMethod: string }> = [];

  for (const { table, acCol, linkedCol } of resolveAcceptanceCriteriaTables(sections)) {
    const catCol = resolveColumnIndex(table.headers, /^Category$/i, 2, 4);
    const methodCol = resolveColumnIndex(table.headers, /^Verification\s*Method$/i, 4, 5);
    if (acCol < 0 || linkedCol < 0) continue;

    for (const cells of table.rows) {
      if (cells.length <= Math.max(acCol, linkedCol)) continue;
      const acId = cells[acCol].replace(/`/g, '').trim();
      if (!isAcId(acId)) {
        logDebug('[FIX] Skipping non-canonical AC ID in Acceptance Criteria table', { file: source, acId });
        continue;
      }
      results.push({
        acId,
        linkedReqIds: [...new Set(extractSpecTokens(cells[linkedCol]))],
        category: cellText(cells, catCol),
        verificationMethod: cellText(cells, methodCol),
      });
    }
  }
  return results;
}

export interface MalformedAcceptanceCriteriaRow {
  acId: string;
  reason: 'invalid-id' | 'missing-columns' | 'missing-header' | 'missing-id';
}

/**
 * Report Acceptance Criteria rows that `parseAcceptanceCriteriaRows` drops
 * (invalid AC ID, truncated row, or a table without the AC ID / Linked Req(s) columns).
 */
export function findMalformedAcceptanceCriteriaRows(
  sections: MarkdownSection[],
): MalformedAcceptanceCriteriaRow[] {
  const malformed: MalformedAcceptanceCriteriaRow[] = [];

  for (const { table, acCol, linkedCol } of resolveAcceptanceCriteriaTables(sections)) {
    if (acCol < 0 || linkedCol < 0) {
      malformed.push({ acId: '', reason: 'missing-header' });
      continue;
    }

    for (const cells of table.rows) {
      if (cells.length <= acCol) continue;
      const acId = cells[acCol].replace(/`/g, '').trim();
      if (!acId) {
        // Ignore truly blank filler rows; a row with content but no AC ID is malformed.
        if (cells.some(cell => cell.trim() !== '')) {
          malformed.push({ acId: '', reason: 'missing-id' });
        }
        continue;
      }
      if (!isAcId(acId)) {
        malformed.push({ acId, reason: 'invalid-id' });
      } else if (cells.length <= linkedCol) {
        malformed.push({ acId, reason: 'missing-columns' });
      }
    }
  }
  return malformed;
}
