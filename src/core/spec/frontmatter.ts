import path from 'path';
import { parseFrontmatterObject } from '../../utils/frontmatter.js';
import type { SpecFrontmatter } from './types.js';
import { extractFrontmatterSplit, toScalarString, toStringArray } from './hashing.js';
import { compareCodePoints, countMarkerOccurrences, stripBomAndNormalizeLf } from './markdown.js';

// Document model: modular-spec marker, statuses, frontmatter parsing, activation and the
// depends_on cycle check. Everything here is pure (no filesystem access).
export const SPEC_MODULAR_MARKER = '<!-- aif:spec-mode:modular -->';

/**
 * Case-insensitive on purpose: Windows and macOS filesystems are, and a file named
 * `00-OVERVIEW.MD` is the same artifact there. On case-sensitive filesystems the
 * lexicographically last candidate wins deterministically.
 */
export function isOverviewSpecFile(filePath: string): boolean {
  return path.basename(filePath).toLowerCase() === '00-overview.md';
}
export const VALID_SPEC_STATUSES = new Set(['draft', 'accepted', 'superseded']);
export function detectDependencyCycles(adjacency: Map<string, string[]>): string[][] {
  const cycles: string[][] = [];
  const visited = new Set<string>();

  // Iterative DFS: a deep `depends_on` chain must not overflow the call stack.
  for (const root of [...adjacency.keys()].sort(compareCodePoints)) {
    if (visited.has(root)) continue;
    const stack: string[] = [root];
    const frameIndex: number[] = [0];
    const inStack = new Set<string>([root]);
    while (stack.length > 0) {
      const top = stack.length - 1;
      const id = stack[top];
      const neighbors = adjacency.get(id) ?? [];
      if (frameIndex[top] < neighbors.length) {
        const target = neighbors[frameIndex[top]];
        frameIndex[top] += 1;
        if (inStack.has(target)) {
          const start = stack.indexOf(target);
          if (start >= 0) {
            cycles.push([...stack.slice(start), target]);
          }
        } else if (!visited.has(target) && adjacency.has(target)) {
          stack.push(target);
          frameIndex.push(0);
          inStack.add(target);
        }
        continue;
      }
      stack.pop();
      frameIndex.pop();
      inStack.delete(id);
      visited.add(id);
    }
  }
  return cycles;
}

export function parseSpecFrontmatter(content: string): SpecFrontmatter | null {
  const parsed = parseFrontmatterObject(content);
  if (!parsed) return null;

  return {
    id: toScalarString(parsed.id),
    type: toScalarString(parsed.type),
    status: toScalarString(parsed.status),
    version: toScalarString(parsed.version),
    updated: toScalarString(parsed.updated),
    owners: toStringArray(parsed.owners ?? parsed.owner),
    depends_on: toStringArray(parsed.depends_on),
    affects: toStringArray(parsed.affects),
    supersedes: toStringArray(parsed.supersedes),
    overrides: toStringArray(parsed.overrides),
  };
}

/**
 * Determine whether a markdown file satisfies the canonical `is_active_spec` contract:
 * exact single `<!-- aif:spec-mode:modular -->` marker outside fenced code blocks
 * AND YAML frontmatter `type: spec`.
 */
export function isActiveSpecContent(content: string): boolean {
  const frontmatter = parseSpecFrontmatter(content);
  if (!frontmatter || frontmatter.type?.toLowerCase() !== 'spec') {
    return false;
  }
  // The marker contract applies to the document body: a marker inside a frontmatter string is
  // metadata, not a section marker, and must not satisfy the exactly-once rule.
  const split = extractFrontmatterSplit(stripBomAndNormalizeLf(content));
  const body = split ? split.body : content;
  return countMarkerOccurrences(body, SPEC_MODULAR_MARKER) === 1;
}
