/**
 * Canonical `## Spec Context` control lines. The labels are a compatibility contract: plans are
 * parsed by label and `ai-factory spec pin` regenerates them, so every consumer (pin, plan-scan,
 * docs) must agree on the exact spelling.
 */
export const SPEC_CONTEXT_SCOPE_LABELS = [
  'In-Scope Requirements',
  'Extension Points Reserved',
  'Deferred (Backlog)',
  'Excluded (Out of Scope)',
] as const;

export const SPEC_CONTEXT_OVERRIDES_LABEL = 'Overridden Global Requirements';

export type SpecContextScopeSource = 'in-scope' | 'ext-reserved' | 'deferred' | 'excluded';

const SCOPE_SOURCE_BY_LABEL: Record<string, SpecContextScopeSource> = {
  'in-scope requirements': 'in-scope',
  'extension points reserved': 'ext-reserved',
  'deferred (backlog)': 'deferred',
  'excluded (out of scope)': 'excluded',
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Parenthesis spacing stays lenient (`Deferred(Backlog):` is accepted like `Deferred (Backlog):`)
// because hand-written plans predate the canonical pin output.
function labelPattern(label: string): RegExp {
  return new RegExp(`^${escapeRegExp(label).replace(/\s+\\\(/g, '\\s*\\(')}\\s*:\\s*(.*)$`, 'i');
}

const SCOPE_LABEL_PATTERNS: Array<{ label: string; re: RegExp }> = SPEC_CONTEXT_SCOPE_LABELS.map(label => ({
  label,
  re: labelPattern(label),
}));

const OVERRIDES_LINE_RE = labelPattern(SPEC_CONTEXT_OVERRIDES_LABEL);

/** Parse an `In-Scope Requirements: ...`-style line into its canonical label and value. */
export function matchSpecContextScopeLine(line: string): { label: string; value: string } | null {
  const trimmed = line.trim();
  for (const { label, re } of SCOPE_LABEL_PATTERNS) {
    const match = trimmed.match(re);
    if (match) return { label, value: match[1] };
  }
  return null;
}

/** Map a scope line to the plan-scan token source it represents, if any. */
export function matchSpecContextScopeSource(line: string): SpecContextScopeSource | null {
  const match = matchSpecContextScopeLine(line);
  return match ? SCOPE_SOURCE_BY_LABEL[match.label.toLowerCase()] ?? null : null;
}

/** True for every control line that `spec pin` regenerates (scope lines and the overrides line). */
export function isSpecContextControlLine(line: string): boolean {
  const trimmed = line.trim();
  return matchSpecContextScopeLine(trimmed) !== null || OVERRIDES_LINE_RE.test(trimmed);
}
