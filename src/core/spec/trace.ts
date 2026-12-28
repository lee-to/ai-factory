import { readTextFile } from '../../utils/fs.js';
import type {
  SpecPaths,
  SpecTraceCapabilityEntry,
  SpecTraceMilestoneSummary,
  SpecTraceReport,
  SpecTraceWarning,
  TraceCoverageState,
  TraceImplementationState,
} from './types.js';
import { loadSpecProject } from './project.js';
import { compareCodePoints, findSection } from './markdown.js';
import { logDebug } from './log.js';
import { isAppRequirementId, isExtId, NFR_SPEC_ID_RE } from './ids.js';
import { collectScopeTokenBuckets, parseScopeTableRows, resolveScopeRowLinks } from './scope.js';
import { collectActivePlanFiles, readPlanAndPhaseTokens, type PlanTokenRecord } from './plan-scan.js';
import { parseRoadmapMilestones, resolveRoadmapMilestone } from './roadmap.js';

/** Read every active plan once and aggregate the task/done/pending tokens used for coverage. */
async function collectPlanTokenAggregates(
  canonicalRoot: string,
  paths: SpecPaths,
): Promise<{
  planTokenRecords: PlanTokenRecord[];
  allPlanTaskTokens: Set<string>;
  allDoneTokens: Set<string>;
  allPendingTokens: Set<string>;
}> {
  const planFiles = await collectActivePlanFiles(canonicalRoot, paths);
  const phaseContentCache = new Map<string, string>();
  const planTokenRecords = await Promise.all(
    planFiles.map(file => readPlanAndPhaseTokens(canonicalRoot, file, undefined, phaseContentCache)),
  );
  const allPlanTaskTokens = new Set<string>();
  const allDoneTokens = new Set<string>();
  const allPendingTokens = new Set<string>();
  for (const planRec of planTokenRecords) {
    for (const tok of planRec.taskAndPhaseTokens) {
      allPlanTaskTokens.add(tok);
    }
    for (const tok of planRec.doneTokens) {
      allDoneTokens.add(tok);
    }
    for (const tok of planRec.pendingTokens) {
      allPendingTokens.add(tok);
    }
  }
  return { planTokenRecords, allPlanTaskTokens, allDoneTokens, allPendingTokens };
}

/** Parse the roadmap once and resolve `--milestone` filters against its entries. */
async function buildMilestoneFilter(
  roadmapPath: string,
  rawFilters: string[] | undefined,
): Promise<{
  roadmapMilestones: ReturnType<typeof parseRoadmapMilestones>;
  rawMilestoneFilters: string[];
  milestoneFilterEntries: Array<{ rawLower: string; resolvedLower?: string }>;
}> {
  const roadmapText = await readTextFile(roadmapPath);
  const roadmapMilestones = roadmapText ? parseRoadmapMilestones(roadmapText) : [];
  const rawMilestoneFilters = rawFilters?.map(m => m.trim()).filter(Boolean) ?? [];
  const milestoneFilterEntries = rawMilestoneFilters.map(raw => {
    const resolved = roadmapMilestones.length > 0 ? resolveRoadmapMilestone(roadmapMilestones, raw) : undefined;
    return {
      rawLower: raw.toLowerCase(),
      resolvedLower: resolved ? resolved.name.toLowerCase() : undefined,
    };
  });
  return { roadmapMilestones, rawMilestoneFilters, milestoneFilterEntries };
}

/**
 * Build a deterministic CAP -> REQ/INV/NFR/EXT -> AC -> Plan Tasks traceability matrix.
 */
export async function traceSpecs(
  projectDir: string,
  specsDirOverride?: string,
  options: { strict?: boolean; milestones?: string[]; plannedOnly?: boolean } = {},
): Promise<SpecTraceReport> {
  const model = await loadSpecProject(projectDir, specsDirOverride, { assertReadableCaller: 'traceSpecs' });
  const { canonicalRoot, paths, specsDirRel } = model;
  if (!model.activeOverview) {
    logDebug('Spec traceability matrix inactive', {
      specsDir: specsDirRel,
      reason: !model.overview ? 'overview-missing' : 'overview-superseded',
      contextCount: model.discovered.contextPaths.length,
    });
    const hasGaps = paths.specPolicy === 'required';
    return {
      status: hasGaps ? (options.strict ? 'fail' : 'warn') : 'pass',
      hasGaps,
      specsDir: specsDirRel,
      active: false,
      specPolicy: paths.specPolicy,
      capabilities: [],
      orphanAcs: [],
      summary: {
        total: 0,
        mvpCovered: 0,
        mvpPartial: 0,
        mvpUnplanned: 0,
        mvpUnlinked: 0,
        extCovered: 0,
        extReserved: 0,
        extUnlinked: 0,
        leaked: 0,
      },
      warnings: [],
    };
  }

  // The overview is the APP context: its AC table verifies global requirements, so the shared
  // model includes it like any other context's AC table.
  const declaredReqIds = model.declared.activeReqIds;
  const declaredAcIds = model.declared.activeAcIds;
  const allAcRows = model.acceptanceCriteria;

  const { planTokenRecords, allPlanTaskTokens, allDoneTokens, allPendingTokens } =
    await collectPlanTokenAggregates(canonicalRoot, paths);

  // A context's `overrides` frontmatter removes the named global APP requirements from its
  // own required set; the shared model keys them by every context alias and merges collisions.
  const overridesByContext = model.overridesByContext;
  const overviewSections = model.activeOverview.sections;
  const scopeSection = findSection(overviewSections, 'scope-register', /Master Scope Register/i);
  const parsedOverviewScope = parseScopeTableRows(scopeSection, true);
  const scopeRows = parsedOverviewScope.rows;
  const scopeTableUnparseable =
    Boolean(scopeSection) && (!parsedOverviewScope.hasTable || parsedOverviewScope.malformedHeader);

  const parsedScopeEntries = scopeRows.map(row => {
    const resolved = resolveScopeRowLinks(row, allAcRows, { declaredReqIds, declaredAcIds });
    return {
      ...resolved,
      capId: resolved.capId || '(missing)',
    };
  });

  const { active: activeMvpOrExtTokens } = collectScopeTokenBuckets(scopeRows, allAcRows);
  const mvpNfrCapCount = new Map<string, number>();
  for (const entry of parsedScopeEntries) {
    if (!entry.hasValidCapId) continue;
    if (entry.row.statusTag === 'mvp') {
      for (const id of new Set(entry.linkedReqs)) {
        if (NFR_SPEC_ID_RE.test(id)) {
          mvpNfrCapCount.set(id, (mvpNfrCapCount.get(id) ?? 0) + 1);
        }
      }
    }
  }

  const { roadmapMilestones, rawMilestoneFilters, milestoneFilterEntries } =
    await buildMilestoneFilter(paths.roadmapPath, options.milestones);
  const matchedFilterIndexes = new Set<number>();

  const referencedAcIds = new Set<string>();
  const capabilities: SpecTraceCapabilityEntry[] = [];
  const summary = {
    total: 0,
    mvpCovered: 0,
    mvpPartial: 0,
    mvpUnplanned: 0,
    mvpUnlinked: 0,
    extCovered: 0,
    extReserved: 0,
    extUnlinked: 0,
    leaked: 0,
  };

  for (const { row, capId, hasValidCapId, linkedReqs, linkedAcs } of parsedScopeEntries) {
    for (const acId of linkedAcs) referencedAcIds.add(acId);

    const normalizedMilestone = row.targetMilestone.replace(/`/g, '').trim();
    const milestoneKeyLower = normalizedMilestone.toLowerCase();
    const resolvedCapMilestone = roadmapMilestones.length > 0
      ? resolveRoadmapMilestone(roadmapMilestones, normalizedMilestone)
      : undefined;
    const resolvedCapMilestoneLower = resolvedCapMilestone?.name.toLowerCase();
    let matchesMilestoneFilter = milestoneFilterEntries.length === 0;
    for (let idx = 0; idx < milestoneFilterEntries.length; idx += 1) {
      const f = milestoneFilterEntries[idx];
      const matchesRaw = f.rawLower === milestoneKeyLower;
      const matchesResolved = Boolean(
        (f.resolvedLower && (f.resolvedLower === milestoneKeyLower || f.resolvedLower === resolvedCapMilestoneLower)) ||
        (resolvedCapMilestoneLower && f.rawLower === resolvedCapMilestoneLower),
      );
      if (matchesRaw || matchesResolved) {
        matchesMilestoneFilter = true;
        matchedFilterIndexes.add(idx);
      }
    }

    if (!hasValidCapId) {
      if (!matchesMilestoneFilter) continue;
      summary.total += 1;
      capabilities.push({
        capId,
        context: row.contextName,
        item: row.itemName,
        statusTag: row.statusTag,
        targetMilestone: normalizedMilestone,
        linkedReqs,
        linkedAcs,
        missingReqs: [],
        missingAcs: [],
        overriddenReqs: [],
        sharedReqs: [],
        plans: [],
        leakedInPlans: [],
        coverage: 'unknown',
      });
      continue;
    }

    const nonExtReqs = linkedReqs.filter(id => !isExtId(id));
    // Fall back to the CAP ID's own context segment when the Context column is empty or
    // inconsistent with the Bounded Contexts Map.
    const capContextSegment = capId.match(/^SPEC-(.+?)-(?:CAP|REQ|INV|NFR|EXT|AC)-\d+$/)?.[1];
    const contextOverrides =
      overridesByContext.get(row.contextName.toLowerCase()) ??
      (capContextSegment ? overridesByContext.get(capContextSegment.toLowerCase()) : undefined);
    const overriddenReqs = contextOverrides
      ? [...new Set(nonExtReqs.filter(id => contextOverrides.has(id)))].sort(compareCodePoints)
      : [];
    const applicableReqs = contextOverrides
      ? nonExtReqs.filter(id => !contextOverrides.has(id))
      : nonExtReqs;
    const sharedReqs = applicableReqs
      .filter(id => NFR_SPEC_ID_RE.test(id) && (mvpNfrCapCount.get(id) ?? 0) > 1)
      .sort(compareCodePoints);
    const nonSharedReqs = applicableReqs.filter(id => !sharedReqs.includes(id));
    const activeSpecTokens = new Set([
      capId,
      ...nonSharedReqs,
      ...linkedAcs,
    ]);
    const extOnlyTokens = new Set<string>([
      // The CAP ID is deliberately absent: a [Backlog + extension point] row may only ship
      // its reserved seam, so a task mentioning the deferred capability itself must not
      // mark the extension point as covered.
      ...linkedReqs.filter(id => isExtId(id)),
      ...linkedAcs.filter(acId =>
        allAcRows.some(ac => ac.acId === acId && ac.category.toLowerCase() === 'extension-contract'),
      ),
    ]);
    const leakCheckTokens = new Set([
      capId,
      ...linkedReqs.filter(id => !activeMvpOrExtTokens.has(id)),
      ...linkedAcs.filter(id => !activeMvpOrExtTokens.has(id)),
    ]);
    const plans: string[] = [];
    const leakedInPlans: string[] = [];

    for (const planRec of planTokenRecords) {
      const touchesTask = [...activeSpecTokens].some(tok => planRec.taskAndPhaseTokens.has(tok));
      // Only actual plan/phase tasks mark an extension point as covered; ## Spec Context reservation alone stays 'reserved'.
      const touchesExt = [...extOnlyTokens].some(tok => planRec.taskAndPhaseTokens.has(tok));
      const touchesLeak = [...leakCheckTokens].some(
        tok =>
          planRec.inScopeTokens.has(tok) ||
          planRec.taskAndPhaseTokens.has(tok) ||
          planRec.outOfSectionNoteTokens.has(tok),
      );

      if (row.statusTag === 'mvp' && touchesTask) {
        plans.push(planRec.planRel);
      } else if (row.statusTag === 'ext' && touchesExt) {
        plans.push(planRec.planRel);
      } else if ((row.statusTag === 'backlog' || row.statusTag === 'out_of_scope') && touchesLeak) {
        leakedInPlans.push(planRec.planRel);
      }
    }

    // Always include leaked items regardless of --milestone filter so scope leaks are never hidden.
    if (!matchesMilestoneFilter && leakedInPlans.length === 0) {
      continue;
    }

    let missingReqs: string[] = [];
    let missingAcs: string[] = [];
    let coverage: TraceCoverageState;
    let implementationState: TraceImplementationState = 'unplanned';
    if (row.statusTag === 'mvp') {
      // Every applicable requirement is required for coverage: a global NFR implemented in any
      // context satisfies it everywhere (plan tokens are aggregated), and leaving it out would
      // let a global rule go unimplemented. Overridden globals are not required again, and
      // `activeSpecTokens` below still excludes shared NFRs so a plan is not attributed to a
      // capability it does not touch.
      const requiredReqs = applicableReqs;
      const hasReq = nonExtReqs.length > 0;
      // A directly linked AC only verifies this capability when it references one of the
      // capability's requirements. Unknown AC metadata is kept (cannot be disproved), and with
      // no required requirement left (every global overridden) there is no basis to reject one.
      const verifyingAcs = linkedAcs.filter(acId => {
        const ac = allAcRows.find(rowAc => rowAc.acId === acId);
        return !ac || requiredReqs.length === 0 || ac.linkedReqIds.some(reqId => requiredReqs.includes(reqId));
      });
      if (verifyingAcs.length !== linkedAcs.length) {
        logDebug('[FIX] Ignoring acceptance criteria that verify no requirement of the capability', {
          capId,
          ignored: linkedAcs.filter(acId => !verifyingAcs.includes(acId)),
          requiredReqs,
        });
      }
      const hasAc = verifyingAcs.length > 0;
      if (!hasReq || !hasAc) {
        coverage = 'unlinked';
        summary.mvpUnlinked += 1;
      } else {
        missingReqs = requiredReqs.filter(id => !allPlanTaskTokens.has(id));
        missingAcs = verifyingAcs.filter(id => !allPlanTaskTokens.has(id));
        if (plans.length > 0 && missingReqs.length === 0 && missingAcs.length === 0) {
          coverage = 'covered';
          summary.mvpCovered += 1;
          // Same AC set as the coverage decision above: a linked AC that verifies none of the
          // capability's requirements is not attributable to it and must not hold it at
          // in-progress forever.
          const allTracked = [...requiredReqs, ...verifyingAcs];
          const allDone = allTracked.every(id => allDoneTokens.has(id) && !allPendingTokens.has(id));
          const anyDone = allTracked.some(id => allDoneTokens.has(id));
          implementationState = allDone ? 'done' : anyDone ? 'in-progress' : 'planned';
        } else {
          coverage = 'partial';
          summary.mvpPartial += 1;
          if (plans.length === 0) {
            summary.mvpUnplanned += 1;
          }
          const anyDone = [...requiredReqs, ...verifyingAcs].some(id => allDoneTokens.has(id));
          implementationState = anyDone ? 'in-progress' : plans.length > 0 ? 'planned' : 'unplanned';
        }
      }
    } else if (row.statusTag === 'ext') {
      const extIds = linkedReqs.filter(id => isExtId(id));
      const extAcIds = linkedAcs.filter(acId =>
        allAcRows.some(
          ac =>
            ac.acId === acId &&
            ac.category.toLowerCase() === 'extension-contract' &&
            (extIds.length === 0 || ac.linkedReqIds.some(reqId => extIds.includes(reqId))),
        ),
      );
      const hasExtAc = extAcIds.length > 0;
      if (extIds.length === 0 || !hasExtAc) {
        coverage = 'unlinked';
        summary.extUnlinked += 1;
      } else if (plans.length > 0) {
        coverage = 'covered';
        summary.extCovered += 1;
        const extTracked = [...extIds, ...extAcIds];
        const allDone =
          extTracked.every(id => allDoneTokens.has(id) && !allPendingTokens.has(id)) ||
          (extAcIds.some(id => allDoneTokens.has(id)) && !extTracked.some(id => allPendingTokens.has(id)));
        implementationState = allDone
          ? 'done'
          : extTracked.some(id => allDoneTokens.has(id))
            ? 'in-progress'
            : 'planned';
      } else {
        coverage = 'reserved';
        summary.extReserved += 1;
      }
    } else if (row.statusTag === 'backlog') {
      if (leakedInPlans.length > 0) {
        coverage = 'leaked';
        summary.leaked += 1;
      } else {
        coverage = 'deferred';
      }
    } else if (row.statusTag === 'out_of_scope') {
      if (leakedInPlans.length > 0) {
        coverage = 'leaked';
        summary.leaked += 1;
      } else {
        coverage = 'excluded';
      }
    } else {
      coverage = 'unknown';
    }

    summary.total += 1;
    capabilities.push({
      capId,
      context: row.contextName,
      item: row.itemName,
      statusTag: row.statusTag,
      targetMilestone: normalizedMilestone,
      linkedReqs,
      linkedAcs,
      missingReqs,
      missingAcs,
      overriddenReqs,
      sharedReqs,
      plans,
      leakedInPlans,
      coverage,
      implementationState,
    });
  }

  const orphanAcs = [...declaredAcIds]
    .filter(acId => {
      if (referencedAcIds.has(acId)) return false;
      // APP-context ACs verify global requirements that have no capability row: the AC table
      // itself links them, so they are not orphans.
      const acRow = allAcRows.find(row => row.acId === acId);
      return !acRow?.linkedReqIds.some(reqId => isAppRequirementId(reqId) && declaredReqIds.has(reqId));
    })
    .sort(compareCodePoints);

  const milestoneBuckets = new Map<string, SpecTraceMilestoneSummary>();
  for (const cap of capabilities) {
    const milestoneDisplay = cap.targetMilestone || 'Unspecified';
    const milestoneBucketKey = milestoneDisplay.toLowerCase();
    let bucket = milestoneBuckets.get(milestoneBucketKey);
    if (!bucket) {
      bucket = {
        milestone: milestoneDisplay,
        total: 0,
        covered: 0,
        partial: 0,
        unlinked: 0,
        reserved: 0,
        deferred: 0,
        excluded: 0,
        leaked: 0,
        unknown: 0,
      };
      milestoneBuckets.set(milestoneBucketKey, bucket);
    }
    bucket.total += 1;
    if (cap.coverage === 'covered') bucket.covered += 1;
    else if (cap.coverage === 'partial') bucket.partial += 1;
    else if (cap.coverage === 'unlinked') bucket.unlinked += 1;
    else if (cap.coverage === 'reserved') bucket.reserved += 1;
    else if (cap.coverage === 'deferred') bucket.deferred += 1;
    else if (cap.coverage === 'excluded') bucket.excluded += 1;
    else if (cap.coverage === 'leaked') bucket.leaked += 1;
    else bucket.unknown += 1;
  }
  const byMilestone = [...milestoneBuckets.values()].sort((a, b) => {
    const orderA = roadmapMilestones.length > 0 ? resolveRoadmapMilestone(roadmapMilestones, a.milestone)?.order : undefined;
    const orderB = roadmapMilestones.length > 0 ? resolveRoadmapMilestone(roadmapMilestones, b.milestone)?.order : undefined;
    if (orderA !== undefined && orderB !== undefined && orderA !== orderB) {
      return orderA - orderB;
    }
    if (orderA !== undefined && orderB === undefined) return -1;
    if (orderA === undefined && orderB !== undefined) return 1;
    return compareCodePoints(a.milestone, b.milestone);
  });

  const unmatchedMilestones = rawMilestoneFilters.filter(
    (_, idx) => !matchedFilterIndexes.has(idx),
  );
  const warnings: SpecTraceWarning[] = [];
  if (!scopeSection) {
    warnings.push({
      code: 'spec-trace-scope-missing',
      message: '00-overview.md has no Master Scope Register section; capability coverage cannot be traced.',
    });
    logDebug('Master Scope Register missing in active overview during traceSpecs', {
      specsDir: specsDirRel,
    });
  } else if (scopeTableUnparseable) {
    warnings.push({
      code: 'spec-trace-scope-unparseable',
      message: '00-overview.md Master Scope Register has no parseable table; capability coverage cannot be traced.',
    });
    logDebug('Master Scope Register unparseable in active overview during traceSpecs', {
      specsDir: specsDirRel,
    });
  }
  if (unmatchedMilestones.length > 0) {
    warnings.push({
      code: 'spec-trace-milestone-empty',
      message: `Milestone filter(s) matched no capabilities in Master Scope Register: ${unmatchedMilestones.join(', ')}.`,
    });
    logDebug('Milestone filter matched no capabilities in traceSpecs', {
      unmatchedMilestones,
      totalScopeRows: parsedScopeEntries.length,
    });
  }

  const unknownCoverageCount = capabilities.filter(c => c.coverage === 'unknown').length;
  const relevantPartialCount = options.plannedOnly
    ? summary.mvpPartial - summary.mvpUnplanned
    : summary.mvpPartial;
  const hasGaps =
    !scopeSection ||
    scopeTableUnparseable ||
    summary.mvpUnlinked > 0 ||
    relevantPartialCount > 0 ||
    summary.extUnlinked > 0 ||
    summary.leaked > 0 ||
    orphanAcs.length > 0 ||
    unknownCoverageCount > 0;
  const status: SpecTraceReport['status'] =
    hasGaps || warnings.length > 0
      ? (options.strict ? 'fail' : 'warn')
      : 'pass';

  logDebug('Built spec traceability matrix', {
    specsDir: specsDirRel,
    specPolicy: paths.specPolicy,
    status,
    total: summary.total,
    mvpCovered: summary.mvpCovered,
    mvpPartial: summary.mvpPartial,
    mvpUnlinked: summary.mvpUnlinked,
    leaked: summary.leaked,
    warningCount: warnings.length,
  });

  return {
    status,
    hasGaps,
    specsDir: specsDirRel,
    active: true,
    specPolicy: paths.specPolicy,
    capabilities,
    orphanAcs,
    warnings,
    summary: {
      ...summary,
      byMilestone,
    },
  };
}
