import { parse as parseYaml } from 'yaml';

export interface FrontmatterSplit {
  rawYaml: string;
  body: string;
}

export interface FrontmatterRange {
  /** Offset of the first YAML character (after the opening delimiter line). */
  yamlStart: number;
  /** Exclusive end of the YAML block, without the line break before the closing delimiter. */
  yamlEnd: number;
  /** Offset just after the closing delimiter line (including its line break). */
  bodyStart: number;
}

/**
 * Locate a leading YAML frontmatter block in the original string, preserving offsets and line
 * endings so writers can edit or remove the block without rewriting the rest of the document.
 * The closing delimiter is a whole `---` line, not the first `\n---\n` substring.
 */
export function findFrontmatterRange(content: string): FrontmatterRange | null {
  const bomOffset = content.startsWith('\uFEFF') ? 1 : 0;
  const openMatch = content.slice(bomOffset).match(/^---[ \t]*(?:\r\n|\n|\r)/);
  if (!openMatch) return null;
  const yamlStart = bomOffset + openMatch[0].length;

  let lineStart = yamlStart;
  while (lineStart <= content.length) {
    let lineEnd = lineStart;
    while (lineEnd < content.length && content[lineEnd] !== '\n' && content[lineEnd] !== '\r') {
      lineEnd += 1;
    }
    if (/^---[ \t]*$/.test(content.slice(lineStart, lineEnd))) {
      let yamlEnd = lineStart;
      if (yamlEnd > yamlStart) {
        if (content.startsWith('\r\n', yamlEnd - 2)) yamlEnd -= 2;
        else if (content[yamlEnd - 1] === '\n' || content[yamlEnd - 1] === '\r') yamlEnd -= 1;
      }
      const newlineLength = content.startsWith('\r\n', lineEnd) ? 2 : lineEnd < content.length ? 1 : 0;
      return { yamlStart, yamlEnd, bodyStart: lineEnd + newlineLength };
    }
    if (lineEnd >= content.length) break;
    lineStart = content.startsWith('\r\n', lineEnd) ? lineEnd + 2 : lineEnd + 1;
  }
  return null;
}

/**
 * Split a leading YAML frontmatter block from a markdown document.
 * The closing delimiter is a whole `---` line, not the first `\n---\n` substring:
 * a block scalar may legitimately contain an indented `---` line.
 */
export function splitFrontmatter(
  content: string,
  options: { normalizeLineEndings?: boolean; stripBom?: boolean } = {},
): FrontmatterSplit | null {
  // Callers that already normalized line endings (spec hashing) must opt out: a second
  // `\r\n` pass would turn `\r\r\n` into `\n` here but not in the caller's original input.
  // The BOM strip is also opt-out: the spec hashing path already stripped exactly one BOM, and
  // stripping a second one here would change the document it sees.
  const withoutBom = options.stripBom === false ? content : content.replace(/^\uFEFF/, '');
  // Normalize lone CR too: hashing/scanners normalize `\r\n|\r`, and a CR-only file whose
  // frontmatter is invisible here would hash deterministically yet be reported as unmarked.
  const normalized = options.normalizeLineEndings === false ? withoutBom : withoutBom.replace(/\r\n|\r/g, '\n');

  const range = findFrontmatterRange(normalized);
  if (!range) return null;
  return {
    rawYaml: normalized.slice(range.yamlStart, range.yamlEnd),
    body: normalized.slice(range.bodyStart),
  };
}

export type FrontmatterInspection =
  | { kind: 'none' }
  | { kind: 'valid'; fields: Record<string, unknown> }
  | { kind: 'invalid' };

/**
 * Inspect leading YAML frontmatter, distinguishing absent/empty blocks (`none`),
 * valid YAML mappings (`valid`), and malformed or non-mapping blocks (`invalid`).
 */
export function inspectFrontmatterObject(content: string): FrontmatterInspection {
  const split = splitFrontmatter(content);
  if (!split) return { kind: 'none' };
  try {
    const parsed: unknown = parseYaml(split.rawYaml, { schema: 'failsafe' });
    if (parsed === null || parsed === undefined) return { kind: 'none' };
    if (Array.isArray(parsed)) return { kind: 'invalid' };
    if (typeof parsed !== 'object') {
      // A bare scalar between two `---` lines is a thematic-break pair, not frontmatter;
      // treating it as invalid made audit-artifacts fail ordinary markdown.
      return { kind: 'none' };
    }
    return { kind: 'valid', fields: parsed as Record<string, unknown> };
  } catch {
    return { kind: 'invalid' };
  }
}

/**
 * Parse frontmatter into a mapping with the YAML `failsafe` schema, which keeps every
 * scalar as written (`on` stays "on", `1.10` stays "1.10" instead of becoming 1.1).
 * Returns null when the document has no frontmatter or it is not a mapping.
 */
export function parseFrontmatterObject(content: string): Record<string, unknown> | null {
  const inspected = inspectFrontmatterObject(content);
  return inspected.kind === 'valid' ? inspected.fields : null;
}
