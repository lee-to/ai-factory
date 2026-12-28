/**
 * Single-rule supersede marker resolution (SPEC-UPDATE-AND-AUDIT §1.4).
 *
 * A declaration bullet may carry `[Superseded by SPEC-<CTX>-REQ-NNN]`. An ID is
 * marker-retired (historical) only when EVERY declaration-site marker on it is
 * valid: the target must be a declared, active REQ/INV/NFR requirement that is
 * not the ID itself. `spec check` reports invalid markers as
 * `spec-invalid-supersedes` findings; `loadSpecProject` applies the same
 * classification so `trace`/`pin`/`impact` never trust an invalid marker.
 */

/** A declaration-site `[Superseded by SPEC-...]` marker from a non-superseded spec file. */
export interface SupersedeMarkerSite {
  /** Requirement ID carrying the marker. */
  id: string;
  /** Replacement SPEC ID named by the marker. */
  supersededBy: string;
  /** Spec file (relative path) containing the marker. */
  file: string;
  /** 1-based line number of the declaration bullet. */
  lineNo: number;
}

export type SupersedeInvalidReason =
  | 'unknown-target'
  | 'self-target'
  | 'not-a-requirement'
  | 'target-not-active'
  | 'cyclic-supersede';

export interface InvalidSupersedeMarker extends SupersedeMarkerSite {
  reason: SupersedeInvalidReason;
}

export interface SupersedeResolution {
  /** Declared IDs retired by markers: marked, never live-declared, all markers valid. */
  markerRetiredIds: Set<string>;
  /** Markers that failed validation against the resolved classification. */
  invalidMarkers: InvalidSupersedeMarker[];
}

export interface ResolveSupersedeMarkersArgs {
  /** Every declared SPEC ID (declaration sites only). */
  declaredIds: ReadonlySet<string>;
  /** IDs declared by at least one non-superseded file. */
  hasActiveOwner: ReadonlySet<string>;
  /** Declaration-site markers collected from non-superseded files only. */
  markers: readonly SupersedeMarkerSite[];
  /** IDs with at least one live (unmarked or table) declaration in active files. */
  liveDeclaredIds: ReadonlySet<string>;
  /** Requirement-kind predicate for marker targets (REQ/INV/NFR; CAP/AC/EXT excluded). */
  isRequirementTarget: (id: string) => boolean;
}

/**
 * Resolve marker validity without fixed-point iteration.
 *
 * An ID retires iff it is marked, never live-declared, has no statically invalid
 * marker, and no marker targets another retired candidate. Candidate-to-candidate
 * edges form a directed graph; retirement is decided on its condensation:
 *
 * - Acyclic parts resolve in dependency order: a node retires only when every
 *   candidate target stays active (unmarked, live-declared, or itself unretired).
 * - A cyclic strongly-connected component can never retire: supersede chains must
 *   terminate at a live requirement, and a cycle has no well-founded justification.
 *   Markers between members of the same cyclic component are reported as
 *   `cyclic-supersede`; members stay active and every other marker keeps its
 *   usual meaning. The result is deterministic regardless of declared-ID count.
 */
export function resolveSupersedeMarkers(args: ResolveSupersedeMarkersArgs): SupersedeResolution {
  const markersById = new Map<string, SupersedeMarkerSite[]>();
  for (const marker of args.markers) {
    const sites = markersById.get(marker.id) ?? [];
    sites.push(marker);
    markersById.set(marker.id, sites);
  }
  const markedIds = new Set(markersById.keys());
  const candidates = new Set<string>();
  for (const id of markedIds) {
    if (!args.liveDeclaredIds.has(id)) candidates.add(id);
  }

  // Static (iteration-independent) marker checks. A failing site dooms its ID
  // regardless of the retired set and is reported with this reason verbatim.
  const staticReason = (marker: SupersedeMarkerSite): SupersedeInvalidReason | null => {
    const target = marker.supersededBy;
    if (!args.declaredIds.has(target)) return 'unknown-target';
    if (target === marker.id) return 'self-target';
    if (!args.isRequirementTarget(target)) return 'not-a-requirement';
    // "Active" requires a non-superseded owner; retirement is handled separately.
    if (!args.hasActiveOwner.has(target)) return 'target-not-active';
    return null;
  };

  // depTargets(id): candidate IDs this ID's markers point at. Only statically
  // valid sites create edges; a site to a non-candidate target is always valid
  // once static checks pass (non-candidates can never be marker-retired).
  const depTargets = new Map<string, Set<string>>();
  const hasStaticInvalid = new Set<string>();
  for (const id of candidates) {
    const targets = new Set<string>();
    let bad = false;
    for (const site of markersById.get(id) ?? []) {
      if (staticReason(site) !== null) {
        bad = true;
        continue;
      }
      if (candidates.has(site.supersededBy)) targets.add(site.supersededBy);
    }
    if (bad) hasStaticInvalid.add(id);
    depTargets.set(id, targets);
  }

  // Tarjan SCC over the candidate dependency graph.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const tarjanStack: string[] = [];
  const sccOf = new Map<string, number>();
  const cyclicSccs = new Set<number>();
  let counter = 0;
  let sccCounter = 0;
  const strongConnect = (v: string): void => {
    index.set(v, counter);
    low.set(v, counter);
    counter += 1;
    tarjanStack.push(v);
    onStack.add(v);
    for (const w of depTargets.get(v) ?? []) {
      if (!index.has(w)) {
        strongConnect(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) !== index.get(v)) return;
    const scc: string[] = [];
    let w: string;
    do {
      w = tarjanStack.pop()!;
      onStack.delete(w);
      scc.push(w);
    } while (w !== v);
    const sccId = sccCounter;
    sccCounter += 1;
    const selfLoop = scc.length === 1 && (depTargets.get(scc[0])?.has(scc[0]) ?? false);
    if (scc.length > 1 || selfLoop) cyclicSccs.add(sccId);
    for (const id of scc) sccOf.set(id, sccId);
  };
  for (const id of candidates) {
    if (!index.has(id)) strongConnect(id);
  }

  // canRetire(id): no static-invalid site and every candidate target stays
  // active. Cyclic members and statically-doomed IDs never retire. The graph
  // minus cyclic SCCs is a DAG, so memoized recursion terminates.
  const canRetireMemo = new Map<string, boolean>();
  const canRetire = (id: string): boolean => {
    if (cyclicSccs.has(sccOf.get(id)!) || hasStaticInvalid.has(id)) return false;
    const memo = canRetireMemo.get(id);
    if (memo !== undefined) return memo;
    let ok = true;
    for (const target of depTargets.get(id) ?? []) {
      if (canRetire(target)) {
        ok = false;
        break;
      }
    }
    canRetireMemo.set(id, ok);
    return ok;
  };

  const retired = new Set<string>();
  for (const id of candidates) {
    if (canRetire(id)) retired.add(id);
  }

  const invalidReason = (marker: SupersedeMarkerSite): SupersedeInvalidReason | null => {
    const staticFail = staticReason(marker);
    if (staticFail) return staticFail;
    const target = marker.supersededBy;
    // Only intra-component edges participate in the cycle; an edge into a cycle
    // from outside targets an active (unretired) requirement and stays valid.
    const sourceScc = sccOf.get(marker.id);
    if (
      sourceScc !== undefined &&
      cyclicSccs.has(sourceScc) &&
      sccOf.get(target) === sourceScc
    ) {
      return 'cyclic-supersede';
    }
    if (retired.has(target)) return 'target-not-active';
    return null;
  };

  const invalidMarkers: InvalidSupersedeMarker[] = [];
  for (const marker of args.markers) {
    const reason = invalidReason(marker);
    if (reason) invalidMarkers.push({ ...marker, reason });
  }
  return { markerRetiredIds: retired, invalidMarkers };
}
