import { SPEC_HASH_NORMALIZATION_VERSION } from './hashing.js';
import { findLineNumber } from './markdown.js';
import { collectPlanPinProblems, type EvaluatedPlanSpecPin, type PlanPinProblemState } from './plan-scan.js';
import { tryResolveExternalSpec } from './external.js';
import type { ParsedPlanSpecRef, SpecFindingCode } from './types.js';

/** Minimal spec-file state a plan reference is verified against. */
export interface PlanPinTarget {
  sha256: string;
  status?: string;
  version?: string;
  id?: string;
  dependsOn?: string[];
  content?: string;
}

export interface PlanPinProblem {
  state: PlanPinProblemState;
  message: string;
}

/**
 * Finding code for each problem state; `version-stale` is advisory (reported only in the pin
 * report / `--strict`) and has no finding code.
 */
export const PLAN_PIN_FINDING_CODES: Record<Exclude<PlanPinProblemState, 'version-stale'>, SpecFindingCode> = {
  superseded: 'spec-superseded',
  unpinned: 'spec-unpinned',
  invalid: 'spec-context-invalid',
  drift: 'spec-drift',
  draft: 'spec-draft',
};

export interface PlanPinEvaluation {
  evaluated: EvaluatedPlanSpecPin;
  /** True when `Norm:` names another normalization contract, so the digest cannot be verified. */
  normalizationMismatch: boolean;
  problems: PlanPinProblem[];
}

/**
 * Single policy source for the per-reference `## Spec Context` verdict shared by `spec check`
 * (audit) and `pin --check` (CI gate): the state list comes from `collectPlanPinProblems` and
 * the human-readable message is built once here, so the two commands cannot drift apart.
 * Callers only attach file/line and their own severity.
 */
export function describePlanPinProblems(
  ref: ParsedPlanSpecRef,
  current: PlanPinTarget,
  options: { strictVersion: boolean; includeDraft: boolean },
): PlanPinEvaluation {
  const { evaluated, normalizationMismatch, states } = collectPlanPinProblems(ref, current, options);
  const specFile = ref.specFile.replace(/^\.\//, '');
  const problems = states.map(state => ({
    state,
    message: describePlanPinState(state, { specFile, ref, current, normalizationMismatch }),
  }));
  return { evaluated, normalizationMismatch, problems };
}

function describePlanPinState(
  state: PlanPinProblemState,
  context: { specFile: string; ref: ParsedPlanSpecRef; current: PlanPinTarget; normalizationMismatch: boolean },
): string {
  const { specFile, ref, current, normalizationMismatch } = context;
  switch (state) {
    case 'superseded':
      return `Plan references superseded spec "${specFile}".`;
    case 'unpinned':
      return normalizationMismatch
        ? `Plan reference to "${specFile}" was pinned with normalization ${ref.normalizationVersion}, but the current contract is ${SPEC_HASH_NORMALIZATION_VERSION}; re-pin it.`
        : `Plan reference to "${specFile}" lacks a verified SHA256 pin.`;
    case 'invalid':
      return `Plan Spec Context entry for "${specFile}" has incomplete or invalid Version/Status/SHA256 metadata.`;
    case 'drift':
      return `"${specFile}" changed since plan pinned SHA256 ${ref.pinnedSha256!.slice(0, 12)}...`;
    case 'version-stale':
      return `"${specFile}" version changed (${ref.pinnedVersion} -> ${current.version}) since pin.`;
    case 'draft':
      return `Plan references draft spec "${specFile}".`;
  }
}

/**
 * Locate the pin line for a reference in a plan, preferring the `## Spec Context` section so a
 * same-named path mentioned elsewhere in the plan does not win.
 */
export function findPlanRefLine(planContent: string, ref: ParsedPlanSpecRef): number | undefined {
  return (
    findLineNumber(planContent, ref.specFile, {
      startAfterHeading: /^ {0,3}##\s+Spec Context(?:\s|$|[:：])/i,
      isFilename: true,
    }) ??
    findLineNumber(planContent, ref.specFile, { isFilename: true }) ??
    findLineNumber(planContent, /^ {0,3}##\s+Spec Context(?:\s|$|[:：])/i)
  );
}

export interface ResolvedPlanRef<T extends PlanPinTarget = PlanPinTarget> {
  ref: ParsedPlanSpecRef;
  normalizedRef: string;
  line?: number;
  current?: T;
  /** Set when the reference cannot be resolved to an active spec file inside the project. */
  missing?: { escaped: boolean };
  evaluated?: EvaluatedPlanSpecPin;
  problems: PlanPinProblem[];
}

export interface PlanRefEvaluationOptions<T extends PlanPinTarget> {
  lookupCurrent: (normalizedRef: string) => T | undefined;
  storeCurrent: (normalizedRef: string, current: T) => void;
  strictVersion: boolean;
  includeDraft: boolean;
}

/**
 * Resolve every `## Spec Context` reference once and describe its pin state. Shared by
 * `spec check` (audit) and `pin --check` (CI gate) so resolution, external-spec fallback and
 * problem wording cannot drift. Callers own the output shape and the extra plan checks.
 */
export async function evaluatePlanRefs<T extends PlanPinTarget>(
  canonicalRoot: string,
  planContent: string,
  refs: ParsedPlanSpecRef[],
  options: PlanRefEvaluationOptions<T>,
): Promise<{ references: Array<ResolvedPlanRef<T>>; resolvedPinnedRels: Set<string> }> {
  const resolvedPinnedRels = new Set<string>();
  const references: Array<ResolvedPlanRef<T>> = [];
  for (const ref of refs) {
    const line = findPlanRefLine(planContent, ref);
    const normalizedRef = ref.specFile.replace(/^\.\//, '');
    let current = options.lookupCurrent(normalizedRef);
    if (!current) {
      const external = await tryResolveExternalSpec(canonicalRoot, normalizedRef);
      if (external.ok) {
        // The external entry has the same pin-target shape (plus content); the cast bridges
        // the generic parameter because T may carry extra fields supplied by the caller.
        current = external.entry as T;
        options.storeCurrent(normalizedRef, current);
      } else {
        references.push({ ref, normalizedRef, line, missing: { escaped: external.escaped }, problems: [] });
        continue;
      }
    }
    resolvedPinnedRels.add(normalizedRef);
    const { evaluated, problems } = describePlanPinProblems(ref, current, {
      strictVersion: options.strictVersion,
      includeDraft: options.includeDraft,
    });
    references.push({ ref, normalizedRef, line, current, evaluated, problems });
  }
  return { references, resolvedPinnedRels };
}

/** Human-readable description of a reference that cannot be resolved to an active spec file. */
export function describeMissingPlanRef(specFile: string, escaped: boolean): string {
  return escaped
    ? `Plan references spec "${specFile}" outside the project boundary.`
    : `Plan references missing or inactive spec "${specFile}".`;
}
