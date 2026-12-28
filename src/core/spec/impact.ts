import path from 'path';
import type { SpecImpactReport, SpecPaths } from './types.js';
import { loadSpecProject } from './project.js';
import { compareCodePoints, findSection } from './markdown.js';
import { logDebug } from './log.js';
import { extractNormativeSpecBody } from './hashing.js';
import { extractSpecTokens, isAcId, isCapId, SPEC_ID_EXACT_RE, TRACE_REQ_LIKE_SPEC_ID_RE } from './ids.js';
import { isInsideProject, normalizeRelPath } from './paths.js';
import { parseScopeTableRows } from './scope.js';
import { collectActivePlanFiles, parsePlanSpecContext, readPlanAndPhaseTokens, readTextFilesMap } from './plan-scan.js';

/** Plans that pin an affected spec file or mention an impacted token in their positive scope. */
async function collectAffectedPlans(
  canonicalRoot: string,
  paths: SpecPaths,
  impactTokens: Set<string>,
  matchedPlanSpecFiles: Set<string>,
  target: string,
  knownSpecFiles: string[],
): Promise<Set<string>> {
  const affectedPlans = new Set<string>();
  const planFiles = await collectActivePlanFiles(canonicalRoot, paths);
  const planContents = await readTextFilesMap(planFiles);
  const phaseContentCache = new Map<string, string>();
  for (const planAbs of planFiles) {
    const planRel = normalizeRelPath(canonicalRoot, planAbs);
    const planContent = planContents.get(planAbs);
    if (planContent === undefined) {
      logDebug('Skipping unreadable plan file in analyzeSpecImpact', { planRel });
      continue;
    }
    const refs = parsePlanSpecContext(planContent, { knownSpecFiles });
    if (refs.some(r => matchedPlanSpecFiles.has(r.specFile.replace(/^\.\//, '')))) {
      logDebug('[FIX] Matched plan by pinned Spec Context file in analyzeSpecImpact', {
        planRel,
        target,
      });
      affectedPlans.add(planRel);
      continue;
    }
    const planTokens = await readPlanAndPhaseTokens(canonicalRoot, planAbs, planContent, phaseContentCache);
    const positivePlanTokens = [
      ...planTokens.inScopeTokens,
      ...planTokens.reservedExtTokens,
      ...planTokens.taskAndPhaseTokens,
    ];
    if (positivePlanTokens.some(t => impactTokens.has(t))) {
      logDebug('[FIX] Matched plan by positive spec/phase tokens in analyzeSpecImpact', {
        planRel,
        target,
      });
      affectedPlans.add(planRel);
    }
  }
  return affectedPlans;
}

/**
 * Analyze downstream impact of a SPEC ID, artifact ID, or context slug across specs and active plans.
 */
export async function analyzeSpecImpact(
  projectDir: string,
  target: string,
  specsDirOverride?: string,
): Promise<SpecImpactReport> {
  const model = await loadSpecProject(projectDir, specsDirOverride, { assertReadableCaller: 'analyzeSpecImpact' });
  const { canonicalRoot, paths, specsDirRel } = model;

  const cleanTarget = target.trim();
  const targetAbs = path.resolve(canonicalRoot, cleanTarget);
  if (!isInsideProject(canonicalRoot, targetAbs)) {
    throw new Error(`Spec impact target "${cleanTarget}" is outside project directory "${canonicalRoot}".`);
  }
  const needleLower = cleanTarget.toLowerCase();
  const normalizedRelNeedleLower = cleanTarget.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();
  const needleUpper = cleanTarget.toUpperCase();
  const isSpecIdTarget = SPEC_ID_EXACT_RE.test(cleanTarget);

  logDebug('Analyzing spec downstream impact', { target: cleanTarget, isSpecIdTarget });

  const entries = model.files.map(record => {
    const referencedCapIds = new Set<string>();
    if (!record.isOverview) {
      const extSection = findSection(record.sections, 'extensions', /Layer 3\s*[—–-]\s*Extensions/i);
      for (const row of parseScopeTableRows(extSection, false).rows) {
        if (row.capId) referencedCapIds.add(row.capId);
      }
    }
    return {
      rel: record.rel,
      slug: record.slug,
      fm: record.frontmatter,
      content: record.content,
      declaredIds: model.declared.byFile.get(record.rel) ?? new Set<string>(),
      referencedCapIds,
      isOverview: record.isOverview,
      isSuperseded: record.isSuperseded,
    };
  });

  // A superseded overview is historical: never use its registry as the active source of scope.
  const overviewSections = model.activeOverview?.sections ?? [];
  const contextFileToId = model.activeOverview ? model.contextFileToId : new Map<string, string>();

  const matchedIds = new Set<string>();
  const matchedContextNames = new Set<string>();
  const matchedArtifacts: Array<{ file: string; id?: string; status?: string }> = [];
  const matchedArtifactIds = new Set<string>();
  const matchedPlanSpecFiles = new Set<string>();

  const recordContextEntryImpact = (entry: (typeof entries)[number]): void => {
    const baseLower = path.basename(entry.rel).toLowerCase();
    const mappedContextId = contextFileToId.get(baseLower);
    const fmIdNormalized = entry.fm?.id?.replace(/^spec-/i, '').toLowerCase();
    if (entry.slug) matchedContextNames.add(entry.slug);
    if (mappedContextId) matchedContextNames.add(mappedContextId);
    if (fmIdNormalized) {
      matchedContextNames.add(fmIdNormalized);
      logDebug('[FIX] Registered frontmatter id for impact context matching', {
        file: entry.rel,
        fmIdNormalized,
      });
    }
    for (const id of entry.declaredIds) matchedIds.add(id);
    for (const capId of entry.referencedCapIds) matchedIds.add(capId);
  };

  for (const entry of entries) {
    const baseLower = path.basename(entry.rel).toLowerCase();
    const mappedContextId = contextFileToId.get(baseLower);

    const isArtifactSelectorMatch =
      entry.fm?.id?.toLowerCase() === needleLower ||
      entry.slug === needleLower ||
      entry.rel.toLowerCase() === needleLower ||
      entry.rel.toLowerCase() === normalizedRelNeedleLower ||
      baseLower === needleLower ||
      mappedContextId === needleLower;

    const isSpecTokenMatch =
      isSpecIdTarget &&
      (entry.declaredIds.has(needleUpper) ||
        (!entry.isOverview &&
          (entry.referencedCapIds.has(needleUpper) ||
            extractSpecTokens(extractNormativeSpecBody(entry.content)).includes(needleUpper))));

    if (isArtifactSelectorMatch || isSpecTokenMatch) {
      matchedArtifacts.push({ file: entry.rel, id: entry.fm?.id, status: entry.fm?.status });

      // Superseded artifacts are reported as matches but are not active contracts:
      // do not propagate their dependencies, scope, or plan pins.
      if (entry.isSuperseded) {
        logDebug('Matched superseded spec artifact in analyzeSpecImpact', {
          file: entry.rel,
          target: cleanTarget,
        });
        continue;
      }

      // When querying a SPEC-* token, 00-overview.md is only the registry where CAPs/context rows live;
      // never expand 00-overview.md into `depends_on: [spec-overview]` or pin-match every active plan.
      const propagateFromOverview = !isSpecIdTarget && isArtifactSelectorMatch;
      if (!entry.isOverview || propagateFromOverview) {
        matchedPlanSpecFiles.add(entry.rel);
        if (entry.fm?.id) matchedArtifactIds.add(entry.fm.id);
      }

      if (entry.declaredIds.has(needleUpper)) {
        matchedIds.add(needleUpper);
      }
      if (isArtifactSelectorMatch && !entry.isOverview) {
        recordContextEntryImpact(entry);
      }
    }
  }

  // Transitive dependent artifacts (`depends_on` / `affects`)
  const affectsById = new Map<string, string[]>();
  for (const entry of entries) {
    if (!entry.fm?.id || entry.isSuperseded) continue;
    if (entry.fm.affects.length > 0) {
      const existing = affectsById.get(entry.fm.id);
      if (existing) existing.push(...entry.fm.affects);
      else affectsById.set(entry.fm.id, [...entry.fm.affects]);
    }
  }
  const dependentArtifactIds = new Set<string>(matchedArtifactIds);
  const affectedByMatched = new Set<string>();
  const seedAffected = (id: string): void => {
    for (const target of affectsById.get(id) ?? []) affectedByMatched.add(target);
  };
  for (const id of dependentArtifactIds) seedAffected(id);
  let changed = true;
  while (changed) {
    changed = false;
    for (const entry of entries) {
      if (!entry.fm?.id || entry.isSuperseded) continue;
      if (dependentArtifactIds.has(entry.fm.id)) continue;
      const dependsOnMatched = entry.fm.depends_on.some(dep => dependentArtifactIds.has(dep));
      const affectsMatched = affectedByMatched.has(entry.fm.id);
      if (dependsOnMatched || affectsMatched) {
        dependentArtifactIds.add(entry.fm.id);
        seedAffected(entry.fm.id);
        changed = true;
      }
    }
  }

  const matchedArtifactSet = new Set(matchedArtifacts.map(a => a.file));
  const dependentEntries = entries.filter(
    e => e.fm?.id && dependentArtifactIds.has(e.fm.id) && !matchedArtifactSet.has(e.rel),
  );
  const dependentArtifacts = dependentEntries.map(e => ({
    file: e.rel,
    id: e.fm?.id,
    status: e.fm?.status,
  }));
  for (const dep of dependentEntries) {
    matchedPlanSpecFiles.add(dep.rel);
    if (!isSpecIdTarget && !dep.isOverview) {
      recordContextEntryImpact(dep);
    }
  }

  const scopeSection = findSection(overviewSections, 'scope-register', /Master Scope Register/i);
  const scopeRows = parseScopeTableRows(scopeSection, true).rows;

  const allAcRows = model.acceptanceCriteria;

  const affectedCaps = new Set<string>();
  const affectedReqs = new Set<string>();
  const affectedAcs = new Set<string>();

  const specTargetExists =
    isSpecIdTarget &&
    (matchedArtifacts.length > 0 ||
      scopeRows.some(
        row =>
          row.capId === needleUpper ||
          extractSpecTokens(row.linkedReqs).includes(needleUpper),
      ) ||
      allAcRows.some(
        ac => ac.acId === needleUpper || ac.linkedReqIds.includes(needleUpper),
      ));

  if (specTargetExists) {
    matchedIds.add(needleUpper);
    if (isCapId(needleUpper)) affectedCaps.add(needleUpper);
    else if (isAcId(needleUpper)) affectedAcs.add(needleUpper);
    else affectedReqs.add(needleUpper);
  }

  for (const ac of allAcRows) {
    if (matchedIds.has(ac.acId) || affectedAcs.has(ac.acId)) {
      affectedAcs.add(ac.acId);
      for (const req of ac.linkedReqIds) {
        affectedReqs.add(req);
        matchedIds.add(req);
      }
    }
  }

  let impactChanged = true;
  while (impactChanged) {
    impactChanged = false;
    for (const row of scopeRows) {
      const linkedTokens = extractSpecTokens(row.linkedReqs);
      const rowContextSlug = row.contextName.toLowerCase();
      const touchesRow =
        (row.capId && (matchedIds.has(row.capId) || affectedCaps.has(row.capId) || row.capId === needleUpper)) ||
        linkedTokens.some(tok => matchedIds.has(tok) || affectedReqs.has(tok) || affectedAcs.has(tok)) ||
        rowContextSlug === needleLower ||
        matchedContextNames.has(rowContextSlug);

      if (touchesRow) {
        if (row.capId && !affectedCaps.has(row.capId)) {
          affectedCaps.add(row.capId);
          impactChanged = true;
        }
        for (const tok of linkedTokens) {
          if (isAcId(tok) && !affectedAcs.has(tok)) {
            affectedAcs.add(tok);
            impactChanged = true;
          } else if (TRACE_REQ_LIKE_SPEC_ID_RE.test(tok) && !affectedReqs.has(tok)) {
            affectedReqs.add(tok);
            impactChanged = true;
          }
        }
      }
    }
    for (const ac of allAcRows) {
      if (
        matchedIds.has(ac.acId) ||
        affectedAcs.has(ac.acId) ||
        ac.linkedReqIds.some(req => affectedReqs.has(req) || matchedIds.has(req))
      ) {
        if (!affectedAcs.has(ac.acId)) {
          affectedAcs.add(ac.acId);
          impactChanged = true;
        }
        for (const req of ac.linkedReqIds) {
          if (!affectedReqs.has(req)) {
            affectedReqs.add(req);
            impactChanged = true;
          }
        }
      }
    }
  }

  const impactTokens = new Set<string>([...matchedIds, ...affectedCaps, ...affectedReqs, ...affectedAcs]);
  const affectedPlans = await collectAffectedPlans(
    canonicalRoot,
    paths,
    impactTokens,
    matchedPlanSpecFiles,
    cleanTarget,
    model.files.map(file => file.rel),
  );

  const found =
    matchedArtifacts.length > 0 ||
    affectedCaps.size > 0 ||
    affectedReqs.size > 0 ||
    affectedAcs.size > 0 ||
    affectedPlans.size > 0;

  logDebug('Completed spec downstream impact analysis', {
    target: cleanTarget,
    found,
    matchedArtifacts: matchedArtifacts.length,
    dependentArtifacts: dependentArtifacts.length,
    affectedPlans: affectedPlans.size,
  });

  return {
    target: cleanTarget,
    specsDir: specsDirRel,
    found,
    matchedArtifacts,
    dependentArtifacts,
    affectedCapabilities: [...affectedCaps].sort(compareCodePoints),
    affectedRequirements: [...affectedReqs].sort(compareCodePoints),
    affectedAcs: [...affectedAcs].sort(compareCodePoints),
    affectedPlans: [...affectedPlans].sort(compareCodePoints),
  };
}
