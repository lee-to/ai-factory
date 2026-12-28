export type SpecPolicy = 'optional' | 'recommended' | 'required';

export interface SpecPaths {
  specsDir: string;
  roadmapPath: string;
  planPath: string;
  fixPlanPath: string;
  plansDir: string;
  specPolicy: SpecPolicy;
}

export interface SpecFrontmatter {
  id?: string;
  type?: string;
  status?: string;
  version?: string;
  updated?: string;
  owners: string[];
  depends_on: string[];
  affects: string[];
  supersedes: string[];
  overrides: string[];
}

export interface SpecHashEntry {
  file: string;
  id?: string;
  version?: string;
  status?: string;
  sha256: string;
  active: boolean;
}

export const SPEC_FINDING_CODES = [
  'spec-missing',
  'spec-path-escape',
  'spec-broken-symlink',
  'spec-unreadable-file',
  'spec-invalid-overview',
  'spec-invalid-frontmatter',
  'spec-unmarked-file',
  'spec-inactive-dir',
  'spec-overview-missing',
  'spec-missing-id',
  'spec-missing-owner',
  'spec-invalid-metadata',
  'spec-invalid-status',
  'spec-invalid-affects',
  'spec-changelog-unexpected-content',
  'spec-comment-instruction',
  'spec-malformed-table',
  'spec-accepted-open-questions',
  'spec-vague-wording',
  'spec-invalid-ears',
  'spec-invalid-ac-metadata',
  'spec-orphan-requirement',
  'spec-orphan-extension',
  'spec-context-status-mismatch',
  'spec-ac-context-mismatch',
  'spec-unindexed-context',
  'spec-duplicate-artifact-id',
  'spec-duplicate-id',
  'spec-unknown-dependency',
  'spec-depends-on-superseded',
  'spec-affects-superseded',
  'spec-unknown-link',
  'spec-reserved-context',
  'spec-invalid-supersedes',
  'spec-invalid-override',
  'spec-dependency-cycle',
  'spec-section-missing',
  'spec-broken-link',
  'spec-superseded-link',
  'spec-mvp-missing-links',
  'spec-ac-missing-links',
  'spec-roadmap-mismatch',
  'spec-ext-missing-links',
  'spec-ext-missing-ac',
  'spec-ext-missing-contract',
  'spec-unknown-cap',
  'spec-cap-status-mismatch',
  'spec-cap-definition-mismatch',
  'spec-milestone-dependency-order',
  'spec-duplicate-cap-owner',
  'spec-context-missing',
  'spec-ref-missing',
  'spec-superseded',
  'spec-unpinned',
  'spec-pin-missing-version',
  'spec-context-invalid',
  'spec-drift',
  'spec-draft',
  'spec-scope-leak',
] as const;

export type SpecFindingCode = (typeof SPEC_FINDING_CODES)[number];

export interface SpecFinding {
  level: 'fail' | 'warn';
  file?: string;
  line?: number;
  id?: string;
  code: SpecFindingCode;
  message: string;
}

export interface SpecContextSummary {
  file: string;
  slug: string;
  id?: string;
  status: string;
  version?: string;
  mvpCount: number;
  extensionPointCount: number;
  backlogCount: number;
  outOfScopeCount: number;
  openQuestionsCount: number;
}

export interface SpecPlanDriftEntry {
  planFile: string;
  specFile: string;
  pinnedVersion?: string;
  currentVersion?: string;
  versionStale?: boolean;
  pinnedStatus?: string;
  currentStatus?: string;
  pinnedSha256?: string;
  currentSha256?: string;
  state: 'ok' | 'drift' | 'missing' | 'draft' | 'superseded' | 'unpinned' | 'invalid';
}

export interface ParsedPlanSpecRef {
  specFile: string;
  pinnedVersion?: string;
  pinnedStatus?: string;
  pinnedSha256?: string;
  rawSha256?: string;
  normalizationVersion?: string;
  hasMetadataBlock: boolean;
}

export interface SpecCheckReport {
  status: 'pass' | 'warn' | 'fail';
  specsDir: string;
  overviewStatus?: string;
  overviewVersion?: string;
  contexts: SpecContextSummary[];
  findings: SpecFinding[];
  plans: SpecPlanDriftEntry[];
}

export interface SpecStatusReport {
  specsDir: string;
  active: boolean;
  overviewId?: string;
  overviewVersion?: string;
  overviewStatus?: string;
  overviewUpdated?: string;
  contexts: SpecContextSummary[];
  plans: SpecPlanDriftEntry[];
}

export type TraceCoverageState =
  | 'covered'
  | 'partial'
  | 'unlinked'
  | 'reserved'
  | 'deferred'
  | 'excluded'
  | 'leaked'
  | 'unknown';

export type TraceImplementationState = 'done' | 'in-progress' | 'planned' | 'unplanned';

export interface SpecTraceCapabilityEntry {
  capId: string;
  context: string;
  item: string;
  statusTag: 'mvp' | 'ext' | 'backlog' | 'out_of_scope' | null;
  targetMilestone: string;
  linkedReqs: string[];
  linkedAcs: string[];
  missingReqs: string[];
  missingAcs: string[];
  /** Global APP requirements this capability's context fully overrides (frontmatter `overrides`). */
  overriddenReqs: string[];
  /** NFRs linked by several MVP capabilities: counted globally, not for plan attribution. */
  sharedReqs: string[];
  plans: string[];
  leakedInPlans: string[];
  coverage: TraceCoverageState;
  implementationState?: TraceImplementationState;
}

export interface SpecTraceMilestoneSummary {
  milestone: string;
  total: number;
  covered: number;
  partial: number;
  unlinked: number;
  reserved: number;
  deferred: number;
  excluded: number;
  leaked: number;
  unknown: number;
}

export const SPEC_TRACE_WARNING_CODES = [
  'spec-trace-milestone-empty',
  'spec-trace-scope-missing',
  'spec-trace-scope-unparseable',
] as const;

export type SpecTraceWarningCode = (typeof SPEC_TRACE_WARNING_CODES)[number];

export interface SpecTraceWarning {
  code: SpecTraceWarningCode;
  message: string;
}

export interface SpecTraceReport {
  /**
   * Machine verdict for the whole report: coverage gaps plus advisory warnings
   * (for example a `--milestone` filter that matched nothing). Authoritative for CI.
   */
  status: 'pass' | 'warn' | 'fail';
  /** Coverage gaps only. Advisory warnings are reflected in `status`, not here. */
  hasGaps: boolean;
  specsDir: string;
  active: boolean;
  specPolicy: SpecPolicy;
  capabilities: SpecTraceCapabilityEntry[];
  orphanAcs: string[];
  warnings?: SpecTraceWarning[];
  summary: {
    total: number;
    mvpCovered: number;
    mvpPartial: number;
    mvpUnplanned: number;
    mvpUnlinked: number;
    extCovered: number;
    extReserved: number;
    extUnlinked: number;
    leaked: number;
    byMilestone?: SpecTraceMilestoneSummary[];
  };
}

export interface SpecPinCheckIssue {
  planFile: string;
  line?: number;
  specFile?: string;
  state:
    | 'missing-context'
    | 'drift'
    | 'missing'
    | 'draft'
    | 'superseded'
    | 'unpinned'
    | 'invalid'
    | 'version-stale'
    | 'dependency-pin-missing'
    | 'unverified-pin';
  message: string;
}

export interface SpecPinCheckReport {
  status: 'pass' | 'fail';
  specsDir: string;
  checkedPlans: string[];
  issues: SpecPinCheckIssue[];
}

export interface SpecImpactReport {
  target: string;
  specsDir: string;
  found: boolean;
  matchedArtifacts: Array<{ file: string; id?: string; status?: string }>;
  dependentArtifacts: Array<{ file: string; id?: string; status?: string }>;
  affectedCapabilities: string[];
  affectedRequirements: string[];
  affectedAcs: string[];
  affectedPlans: string[];
}

export interface SpecPinEntry {
  file: string;
  id?: string;
  version: string;
  status: string;
  sha256: string;
}

export interface SpecPinSkippedEntry {
  file: string;
  reason: 'missing-or-inactive' | 'superseded' | 'unselected';
}

export const SPEC_PIN_WARNING_CODES = [
  'spec-pin-missing-version',
  'spec-scope-leak',
  'spec-context-rewritten',
] as const;

export type SpecPinWarningCode = (typeof SPEC_PIN_WARNING_CODES)[number];

export interface SpecPinWarning {
  code: SpecPinWarningCode;
  file?: string;
  line?: number;
  message: string;
}

export interface SpecPinReport {
  planFile: string;
  dryRun: boolean;
  updated: boolean;
  pinned: SpecPinEntry[];
  skipped: SpecPinSkippedEntry[];
  warnings?: SpecPinWarning[];
  specContextBlock: string;
}

export interface MarkdownSection {
  heading: string;
  tag?: string;
  tags?: string[];
  bodyLines: string[];
}

/** Result of scanning `paths.specs` for active, unmarked and unsafe markdown files. */
export interface DiscoveredSpecFiles {
  overviewPath?: string;
  contextPaths: string[];
  unmarkedFiles: string[];
  escapedFiles: string[];
  brokenSymlinks: string[];
  unreadableFiles: string[];
  nestedMarkdownFiles: string[];
  duplicateOverviewPaths?: string[];
  contentsByPath: Map<string, string>;
}

export interface MarkdownTable {
  headers: string[];
  rows: string[][];
}

export interface ScopeRow {
  capId?: string;
  contextName: string;
  itemName: string;
  statusTag: 'mvp' | 'ext' | 'backlog' | 'out_of_scope' | null;
  linkedReqs: string;
  extensionContract: string;
  targetMilestone: string;
  malformed: boolean;
}
