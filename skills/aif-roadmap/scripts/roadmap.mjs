#!/usr/bin/env node
// Deterministic routing, checkpoint validation, and context-file allocation helpers for /aif-roadmap.
// ESM, Node built-ins only. Read-only except `checkpoint delete`, which removes a single
// validated .drafts/*.json checkpoint file and nothing else.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SPEC_SUBCOMMANDS = new Set([
  'context',
  'update',
  'supersede',
  'promote',
  'spec-check',
  'audit',
  'accept',
  'roadmap-sync',
  'status',
]);

const ULTRA_OVERVIEW_REQUIRED = new Set([
  'context',
  'update',
  'supersede',
  'promote',
  'accept',
  'roadmap-sync',
  'check',
  'spec-check',
  'audit',
  'status',
]);

const ULTRA_READ_ONLY = new Set(['check', 'spec-check', 'audit', 'status']);
const ULTRA_WRITING = new Set(['init', 'context', 'update', 'supersede', 'promote', 'accept', 'roadmap-sync']);
// Ultra subcommands that accept no positional arguments; trailing tokens are ambiguous free text.
const ULTRA_NO_ARG_SUBCOMMANDS = new Set(['check', 'spec-check', 'audit', 'status', 'roadmap-sync']);
const CONTEXT_LAYERS = ['layer-1', 'layer-2', 'layer-3', 'lifecycles', 'formalize'];
const OVERVIEW_LAYERS = ['research', 'positioning', 'glossary-contexts', 'cross-cutting', 'finalize'];
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONTEXT_CODE_RE = /^[A-Z][A-Z0-9]*$/;
const CONTEXT_FILE_RE = /^(\d+)-([^/\\]+)\.md$/i;

function tokenizeArgs(rawArgs) {
  return String(rawArgs ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function requiredOutputsFor(mode, subcommand, dryRun) {
  if (!dryRun) return [];
  if (mode === 'regular') {
    if (subcommand === 'check') return ['progress_report'];
    return ['roadmap_diff'];
  }
  if (ULTRA_READ_ONLY.has(subcommand)) return [];
  if (subcommand === 'roadmap-sync') return ['roadmap_diff'];
  if (subcommand === 'init') return ['planned_writes', 'research_plan', 'roadmap_diff'];
  if (subcommand === 'context') return ['planned_writes', 'roadmap_diff'];
  if (subcommand === 'select') return [];
  return ['impact_summary', 'planned_writes', 'roadmap_diff'];
}

/**
 * Pure deterministic router mirroring Step 1 of skills/aif-roadmap/SKILL.md.
 */
export function routeRoadmap(input = {}) {
  const roadmapMode = input.roadmap_mode === 'ultra' ? 'ultra' : 'regular';
  const isActiveSpec = Boolean(input.is_active_spec);
  const hasOverview = Boolean(input.has_overview);
  const hasRoadmap = Boolean(input.has_roadmap);
  const hasBacklog = Boolean(input.has_backlog);
  const handoffMode = Boolean(input.handoff_mode);

  const blockers = [];
  const rawTokens = tokenizeArgs(input.args);
  let dryRun = false;
  const tokens = [];
  for (const tok of rawTokens) {
    if (tok === '--dry-run') {
      dryRun = true;
    } else {
      tokens.push(tok);
    }
  }

  let explicitMode = null;
  if (tokens[0] === 'regular' || tokens[0] === 'ultra') {
    explicitMode = tokens.shift();
  }

  const head = tokens[0] ?? '';

  // Exact `check` without leading `ultra` -> Regular Mode 3
  if (explicitMode !== 'ultra' && head === 'check' && tokens.length === 1) {
    if (!hasRoadmap) {
      blockers.push('paths.roadmap does not exist; run /aif-roadmap first.');
    }
    return {
      mode: 'regular',
      subcommand: 'check',
      dry_run: dryRun,
      target: null,
      notes: '',
      blockers,
      required_outputs: requiredOutputsFor('regular', 'check', dryRun),
    };
  }

  // `check` followed by free text is ambiguous: a typo like "check progress" must not
  // silently become a Regular Mode 3 progress check (or a roadmap rewrite). Ask instead.
  if (explicitMode !== 'ultra' && head === 'check' && tokens.length > 1) {
    if (!hasRoadmap) {
      blockers.push('paths.roadmap does not exist; run /aif-roadmap first.');
    }
    blockers.push(
      `check does not take arguments ("${tokens.slice(1).join(' ')}"); confirm Regular Mode 3 progress check, ` +
        'or drop "check" to treat the whole text as regular roadmap notes.',
    );
    return {
      mode: 'regular',
      subcommand: 'check',
      dry_run: dryRun,
      target: null,
      notes: '',
      blockers,
      required_outputs: requiredOutputsFor('regular', 'check', dryRun),
    };
  }

  // Decide regular vs ultra mode
  let mode = explicitMode ?? roadmapMode;
  if (!explicitMode && SPEC_SUBCOMMANDS.has(head)) {
    if (isActiveSpec || roadmapMode === 'ultra') {
      mode = 'ultra';
    } else if (head === 'update' || tokens.length > 1) {
      // Pre-ultra compatibility: `update` and keyword-led free text ("audit logging ...",
      // "status page ...") without active specs stay Regular Mode instead of an ultra blocker.
      mode = 'regular';
    } else {
      return {
        mode: 'ultra',
        subcommand: head,
        dry_run: dryRun,
        target: tokens[1] ?? null,
        notes: tokens.slice(2).join(' '),
        blockers: [
          `No active specs found in paths.specs; run /aif-roadmap ultra init before "${head}".`,
        ],
        required_outputs: [],
      };
    }
  }

  if (mode === 'regular') {
    let notesTokens = tokens;
    if (head === 'update' || head === 'vision') {
      notesTokens = tokens.slice(1);
    }
    const subcommand = hasRoadmap ? 'update' : 'init';
    return {
      mode: 'regular',
      subcommand,
      dry_run: dryRun,
      target: null,
      notes: notesTokens.join(' '),
      blockers,
      required_outputs: requiredOutputsFor('regular', subcommand, dryRun),
    };
  }

  // Ultra mode subcommand resolution
  let subcommand = '';
  let target = null;
  let notes = '';

  if (tokens.length === 0) {
    if (!hasOverview) {
      subcommand = 'init';
    } else {
      subcommand = 'select';
      blockers.push('00-overview.md exists; ask user which ultra action to perform (context, promote, update, spec-check, audit, accept, roadmap-sync, status).');
    }
  } else if (head === 'init' || head === 'vision') {
    subcommand = 'init';
    notes = tokens.slice(1).join(' ');
  } else if (head === 'context') {
    subcommand = 'context';
    target = tokens[1] ?? null;
    notes = tokens.slice(2).join(' ');
    if (!target) {
      blockers.push('context subcommand requires <slug>.');
    }
  } else if (head === 'update') {
    if (tokens.length === 1) {
      if (hasBacklog) {
        subcommand = 'promote';
      } else {
        subcommand = 'update';
        blockers.push('No promotable backlog items exist; ask which <target> (overview or context slug) to update.');
      }
    } else {
      subcommand = 'update';
      target = tokens[1];
      notes = tokens.slice(2).join(' ');
    }
  } else if (head === 'supersede') {
    subcommand = 'supersede';
    target = tokens[1] ?? null;
    notes = tokens.slice(2).join(' ');
    if (!target) {
      blockers.push('supersede subcommand requires <target>.');
    }
  } else if (head === 'promote') {
    subcommand = 'promote';
    notes = tokens.slice(1).join(' ');
  } else if (head === 'check' || head === 'spec-check' || head === 'audit') {
    subcommand = head;
  } else if (head === 'status') {
    subcommand = 'status';
  } else if (head === 'accept') {
    subcommand = 'accept';
    target = tokens[1] ?? null;
    notes = tokens.slice(2).join(' ');
  } else if (head === 'roadmap-sync') {
    subcommand = 'roadmap-sync';
  } else if (!hasOverview) {
    subcommand = 'init';
    notes = tokens.join(' ');
  } else {
    subcommand = 'select';
    notes = tokens.join(' ');
    blockers.push('00-overview.md exists; ask whether free-text notes mean context <slug>, update <target>, promote, or init re-baseline.');
  }

  // No-argument subcommands must not silently swallow trailing free text
  // (e.g. "status page and uptime monitoring" is not a spec status run).
  if (ULTRA_NO_ARG_SUBCOMMANDS.has(subcommand) && tokens.length > 1) {
    blockers.push(
      `"${subcommand}" does not take arguments ("${tokens.slice(1).join(' ')}"); confirm the read-only ${subcommand} run, ` +
        'or rephrase as a writing subcommand (update/context/promote) with the text as notes.',
    );
  }

  if (ULTRA_OVERVIEW_REQUIRED.has(subcommand) && !hasOverview) {
    blockers.push(`00-overview.md is missing for ultra "${subcommand}"; offer /aif-roadmap ultra init.`);
  }

  if (handoffMode && ULTRA_WRITING.has(subcommand) && !(subcommand === 'roadmap-sync' && dryRun)) {
    blockers.push(`HANDOFF_MODE=1 forbids non-read-only ultra "${subcommand}"; return unresolved decisions to caller.`);
  }

  return {
    mode: 'ultra',
    subcommand,
    dry_run: dryRun,
    target,
    notes,
    blockers,
    required_outputs: requiredOutputsFor('ultra', subcommand, dryRun),
  };
}

function isRealIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Validate a .drafts/*.json checkpoint object per references/SPEC-CHECKPOINTS.md.
 */
export function validateCheckpoint(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { valid: false, errors: ['Checkpoint root must be a JSON object.'] };
  }
  if (obj.schema_version !== 1) {
    errors.push(`schema_version must be 1 (got ${JSON.stringify(obj.schema_version)}).`);
  }
  const modeValid = obj.mode === 'overview' || obj.mode === 'context';
  if (!modeValid) {
    errors.push(`mode must be "overview" or "context" (got ${JSON.stringify(obj.mode)}).`);
  }
  if (typeof obj.slug !== 'string' || !obj.slug.trim()) {
    errors.push('slug must be a non-empty string.');
  } else if (modeValid) {
    if (obj.mode === 'overview' && obj.slug !== 'overview') {
      errors.push(`slug must be "overview" when mode is "overview" (got ${JSON.stringify(obj.slug)}).`);
    }
    if (obj.mode === 'context' && !SLUG_RE.test(obj.slug)) {
      errors.push(`slug must be a lowercase context slug matching ${SLUG_RE} when mode is "context" (got ${JSON.stringify(obj.slug)}).`);
    }
  }
  const allowedLayers = obj.mode === 'overview' ? OVERVIEW_LAYERS : CONTEXT_LAYERS;
  if (typeof obj.layer !== 'string' || modeValid && !allowedLayers.includes(obj.layer)) {
    errors.push(`layer must be one of ${allowedLayers.join(', ')} (got ${JSON.stringify(obj.layer)}).`);
  }
  if (!Array.isArray(obj.decisions)) {
    errors.push('decisions must be an array.');
  }
  if (!Array.isArray(obj.open_questions) || obj.open_questions.some(q => typeof q !== 'string')) {
    errors.push('open_questions must be an array of strings.');
  }
  if (typeof obj.updated !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.updated) || !isRealIsoDate(obj.updated)) {
    errors.push(`updated must be a valid ISO calendar date YYYY-MM-DD (got ${JSON.stringify(obj.updated)}).`);
  }
  if (obj.research !== undefined) {
    if (obj.mode === 'context') {
      errors.push('research is only allowed when mode is "overview".');
    }
    if (!obj.research || typeof obj.research !== 'object' || Array.isArray(obj.research)) {
      errors.push('research must be an object when present.');
    } else {
      if (!Array.isArray(obj.research.selected_prompts)) {
        errors.push('research.selected_prompts must be an array.');
      }
      if (!Array.isArray(obj.research.bundles) || obj.research.bundles.some(b => typeof b !== 'string')) {
        errors.push('research.bundles must be an array of strings.');
      }
      if (typeof obj.research.completed !== 'boolean') {
        errors.push('research.completed must be a boolean.');
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Filename ↔ identity contract for checkpoint files: `overview.json` must carry
 * `mode: "overview"` and `<slug>.json` must carry `mode: "context"` with that
 * slug. Returns an error message or null. Kept separate from
 * validateCheckpoint so the object-level rules stay pure.
 */
export function checkpointFilenameError(obj, filePath) {
  const base = path.basename(filePath);
  if (obj?.mode === 'overview') {
    return base === 'overview.json'
      ? null
      : `Checkpoint mode "overview" requires the filename "overview.json", got "${base}".`;
  }
  if (obj?.mode === 'context' && typeof obj.slug === 'string') {
    return base === `${obj.slug}.json`
      ? null
      : `Checkpoint slug "${obj.slug}" requires the filename "${obj.slug}.json", got "${base}".`;
  }
  return null;
}

/**
 * Determine the next unresolved step when resuming a valid checkpoint.
 */
export function nextUnresolved(cp) {
  const check = validateCheckpoint(cp);
  if (!check.valid) {
    throw new Error(`Invalid checkpoint: ${check.errors.join(' ')}`);
  }
  const layers = cp.mode === 'overview' ? OVERVIEW_LAYERS : CONTEXT_LAYERS;
  const idx = layers.indexOf(cp.layer);
  const nextLayer = idx >= 0 && idx + 1 < layers.length ? layers[idx + 1] : null;
  const openQuestion = cp.open_questions.length > 0 ? cp.open_questions[0] : null;
  const researchPending = Boolean(cp.research && cp.research.completed === false);
  return {
    layer: cp.layer,
    next_layer: nextLayer,
    open_question: openQuestion,
    research_pending: researchPending,
  };
}

/**
 * Allocate the next free `<NN>-<slug>.md` filename without reusing numbers from superseded files.
 */
export function allocateContextFile(existingEntries, rawSlug, options = {}) {
  const slug = String(rawSlug ?? '').trim();
  if (!SLUG_RE.test(slug)) {
    throw new Error(`Invalid context slug "${slug}": must match lowercase [a-z0-9-].`);
  }
  if (slug === 'app') {
    throw new Error('Slug "app" is reserved for global cross-cutting requirements (SPEC-APP-*).');
  }
  const contextCode = options.contextCode ?? slug.replace(/-/g, '').toUpperCase();
  if (!CONTEXT_CODE_RE.test(contextCode)) {
    throw new Error(`Invalid context code "${contextCode}": must be uppercase ASCII [A-Z][A-Z0-9]*.`);
  }
  if (contextCode === 'APP') {
    throw new Error('Context code "APP" is reserved for global cross-cutting requirements (SPEC-APP-*).');
  }

  const targetIdLower = `spec-${slug}`.toLowerCase();
  let maxNum = 0;
  for (const entry of existingEntries) {
    const file = typeof entry === 'string' ? entry : entry?.file;
    if (typeof file === 'string') {
      const match = path.basename(file).match(CONTEXT_FILE_RE);
      if (match) {
        const num = Number.parseInt(match[1], 10);
        if (num > maxNum) maxNum = num;
        const existingSlug = match[2].toLowerCase();
        if (existingSlug === slug.toLowerCase()) {
          throw new Error(`Slug collision: "${slug}" already exists in "${file}".`);
        }
      }
    }
    if (entry && typeof entry === 'object') {
      const label = typeof file === 'string' ? file : JSON.stringify(entry.id ?? entry);
      if (typeof entry.id === 'string' && entry.id.trim().toLowerCase() === targetIdLower) {
        throw new Error(`Spec id collision: "spec-${slug}" already exists in "${label}".`);
      }
      const reservedCodes = Array.isArray(entry.contextCodes)
        ? entry.contextCodes
        : typeof entry.contextCode === 'string'
          ? [entry.contextCode]
          : [];
      if (reservedCodes.includes(contextCode)) {
        throw new Error(
          `Context code collision: "${contextCode}" is already used by "${label}". ` +
            'Pick a different slug or pass a distinct --context-code.',
        );
      }
    }
  }

  const nextNum = String(maxNum + 1).padStart(2, '0');
  return {
    number: nextNum,
    slug,
    id: `spec-${slug}`,
    context_code: contextCode,
    filename: `${nextNum}-${slug}.md`,
  };
}

// --- Declaration-aware SPEC context-code scanning -------------------------
// Mirrors the declaration rules of src/core/spec/declarations.ts closely enough
// for namespace reservation: fenced code blocks, HTML comments (an unclosed
// opener is literal text), and reference-only sections never declare IDs, and
// only declaration-shaped positions (requirement bullets and AC/CAP table
// first cells) contribute a context code. 00-overview.md never participates:
// its Master Scope Register lists CAPs of every context.

// Canonical SPEC ID grammar (mirrors isValidSpecId in src/core/spec/ids.ts).
const SPEC_ID_FULL_RE = /^SPEC-(?:[A-Z0-9]+-)+(?:CAP|REQ|INV|NFR|EXT|AC)-\d+$/;
const SPEC_IS_CAP_RE = /-CAP-\d+$/;
// `- \`SPEC-...\` [tag]: statement` — the only bullet shape that declares an ID.
const SPEC_DECLARATION_BULLET_RE = /^\s*(?:[-*]|\d+[.)])\s+`([A-Z0-9-]+)`\s*(?:\[[^\]]*\])?\s*:/;
// Table header cell that turns first-column cells into ID declarations.
const SPEC_TABLE_ID_HEADER_RE = /^(?:AC|Cap(?:ability)?)\s*ID$/i;
const SPEC_SECTION_MARKER_RE = /<!--\s*aif:section:([a-z0-9-]+)\s*-->/gi;
const REFERENCE_ONLY_TAG_RE = /aif:section:(?:references?|coverage|trace(?:ability)?|changelog|open-questions)\b/i;
const REFERENCE_ONLY_TITLE_RE = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:coverage(?:\s+(?:appendix|matrix|table|report|summary|notes))?|appendix|references?|trace(?:ability)?(?:\s+(?:matrix|notes))?|change\s*log|spec\s+changelog|open\s+questions)(?:\s*$|\s*[:：—–-])/i;

function stripBomAndNormalizeLf(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n|\r/g, '\n');
}

// Strip HTML comments from one line while preserving inline code spans verbatim.
// `literalFrom` (a column index) switches the remainder of the line to literal
// text — used when an earlier `<!--` never closes, mirroring the fail-closed
// rule in src/core/spec/markdown.ts. Single-line code spans only; a `<!--`
// inside a multi-line span is a known, accepted simplification.
function stripCommentsFromSpecLine(line, inComment, literalFrom) {
  let out = '';
  let i = 0;
  let openedColumn = -1;
  while (i < line.length) {
    if (literalFrom !== undefined && i >= literalFrom) {
      out += line.slice(i);
      break;
    }
    if (inComment) {
      const end = line.indexOf('-->', i);
      if (end === -1) return { outside: out, inComment: true, openedColumn };
      i = end + 3;
      inComment = false;
      continue;
    }
    if (line.startsWith('<!-->', i)) { i += 5; continue; }
    if (line.startsWith('<!--->', i)) { i += 6; continue; }
    if (line.startsWith('<!--', i)) { inComment = true; openedColumn = i; i += 4; continue; }
    if (line[i] === '`') {
      let run = 0;
      while (i + run < line.length && line[i + run] === '`') run += 1;
      const closer = '`'.repeat(run);
      const closeIdx = line.indexOf(closer, i + run);
      if (closeIdx === -1) { out += line.slice(i); break; }
      out += line.slice(i, closeIdx + run);
      i = closeIdx + run;
      continue;
    }
    out += line[i];
    i += 1;
  }
  return { outside: out, inComment, openedColumn };
}

// One scan pass over normalized lines tracking fenced code blocks and HTML
// comments. `literalOpener` ({lineIndex, column}) replays the pass with the
// unclosed comment opener treated as literal text.
function scanSpecContentLines(lines, literalOpener) {
  const entries = [];
  let inFence = false;
  let fenceStartEntry = -1;
  let fenceChar = '';
  let fenceLen = 0;
  let inComment = false;
  let commentStart = null;
  let literalActive = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const literalFrom = literalActive
      ? 0
      : literalOpener && i === literalOpener.lineIndex
        ? literalOpener.column
        : undefined;

    if (!inFence) {
      const openMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (openMatch && !inComment) {
        const marker = openMatch[1];
        const ch = marker[0];
        const rest = line.slice(openMatch[0].length);
        if (ch !== '`' || !rest.includes('`')) {
          inFence = true;
          fenceStartEntry = entries.length;
          fenceChar = ch;
          fenceLen = marker.length;
          entries.push({ line, outside: line, inFence: true });
          continue;
        }
      }
      const stripped = stripCommentsFromSpecLine(line, inComment, literalFrom);
      inComment = stripped.inComment;
      if (stripped.inComment && stripped.openedColumn >= 0) {
        commentStart = { lineIndex: i, column: stripped.openedColumn };
      } else if (!stripped.inComment) {
        commentStart = null;
      }
      if (literalFrom !== undefined) literalActive = true;
      entries.push({ line, outside: stripped.outside, inFence: false });
      continue;
    }

    // Inside a fenced block: only an already-open comment can close here;
    // new comments and declarations are literal.
    entries.push({ line, outside: line, inFence: true });
    if (inComment) {
      const end = line.indexOf('-->');
      inComment = end === -1;
      if (!inComment) commentStart = null;
    }
    const closeMatch = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
    if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
      inFence = false;
      fenceChar = '';
      fenceLen = 0;
    }
  }

  // Fail-closed like scanMarkdownLines: an unclosed fence at EOF is literal
  // text from its opener onward (earlier closed fences stay fenced).
  if (inFence && fenceStartEntry >= 0) {
    for (let i = fenceStartEntry; i < entries.length; i += 1) entries[i].inFence = false;
  }
  return { entries, unclosedComment: inComment ? commentStart : null };
}

function scanSpecMarkdown(content) {
  const normalized = stripBomAndNormalizeLf(content);
  const lines = normalized.split('\n');
  const first = scanSpecContentLines(lines, null);
  if (!first.unclosedComment) return first.entries;
  return scanSpecContentLines(lines, first.unclosedComment).entries;
}

// Split a markdown table row on unescaped `|` outside backtick code spans.
function splitSpecTableRow(line) {
  const trimmed = line.trim();
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let current = '';
  let i = 0;
  let codeRun = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '\\' && codeRun === 0 && i + 1 < inner.length) {
      current += inner[i] + inner[i + 1];
      i += 2;
      continue;
    }
    if (ch === '`') {
      let run = 0;
      while (i + run < inner.length && inner[i + run] === '`') run += 1;
      current += inner.slice(i, i + run);
      const closer = '`'.repeat(run);
      if (codeRun === 0) {
        if (inner.indexOf(closer, i + run) !== -1) codeRun = run;
      } else if (codeRun === run) {
        codeRun = 0;
      }
      i += run;
      continue;
    }
    if (ch === '|' && codeRun === 0) {
      cells.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  cells.push(current.trim());
  return cells;
}

function isSpecTableSeparatorRow(line) {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitSpecTableRow(trimmed);
  return cells.length > 0 && cells.every(cell => /^:?-+:?$/.test(cell));
}

function isSpecDeclarationTableHeader(headers) {
  return Boolean(headers?.some(header => SPEC_TABLE_ID_HEADER_RE.test(header.trim())));
}

function isReferenceOnlyHeadingEntry(entry) {
  if (REFERENCE_ONLY_TAG_RE.test(entry.raw)) return true;
  if (entry.markerTags.some(tag => REFERENCE_ONLY_TAG_RE.test(`aif:section:${tag}`))) return true;
  return REFERENCE_ONLY_TITLE_RE.test(entry.title);
}

// Collect the set of context codes declared by one spec file's declaration
// sites. Only single-segment canonical IDs (`SPEC-<CTX>-<KIND>-<NNN>`) carry a
// context code; multi-segment IDs and CAP references reserve nothing, matching
// the previous SPEC_CTX_TOKEN_RE behavior on well-formed files.
function collectSpecContextCodes(entries) {
  const codes = new Set();
  const headingStack = [];
  const headingHasContent = [];
  let tableHeader = null;
  let inTable = false;

  const addDeclaredId = (id) => {
    if (!SPEC_ID_FULL_RE.test(id) || SPEC_IS_CAP_RE.test(id)) return;
    const parts = id.split('-');
    if (parts.length !== 4) return;
    const code = parts[1];
    if (code !== 'APP' && CONTEXT_CODE_RE.test(code)) codes.add(code);
  };

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.inFence) {
      inTable = false;
      tableHeader = null;
      continue;
    }
    const line = entry.outside;
    const trimmed = line.trim();

    const headingMatch = line.match(/^ {0,3}(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      inTable = false;
      tableHeader = null;
      const level = headingMatch[1].length;
      headingStack[level - 1] = {
        title: headingMatch[2].trim(),
        raw: entry.line,
        markerTags: [],
      };
      headingStack.length = level;
      headingHasContent[level - 1] = false;
      headingHasContent.length = level;
    }
    // `<!-- aif:section:tag -->` markers extend the deepest open heading while
    // it has no body content yet (same rule as declarations.ts).
    if (headingStack.length > 0) {
      const deepest = headingStack.length - 1;
      const tags = [];
      for (const m of entry.line.matchAll(SPEC_SECTION_MARKER_RE)) tags.push(m[1].toLowerCase());
      if (tags.length > 0 && (headingMatch || !headingHasContent[deepest])) {
        headingStack[deepest].markerTags.push(...tags);
      }
    }
    if (headingMatch) continue;
    if (trimmed !== '' && headingStack.length > 0) {
      headingHasContent[headingStack.length - 1] = true;
    }
    const inReferenceOnlySection = headingStack.some(h => h && isReferenceOnlyHeadingEntry(h));

    if (trimmed.includes('|')) {
      const next = entries[i + 1];
      if (!inTable && next && !next.inFence && isSpecTableSeparatorRow(next.outside)) {
        tableHeader = splitSpecTableRow(trimmed);
        inTable = true;
        continue;
      }
      if (inTable) {
        const firstCell = (splitSpecTableRow(trimmed)[0] ?? '').replace(/`/g, '').trim();
        if (!inReferenceOnlySection && isSpecDeclarationTableHeader(tableHeader)) {
          addDeclaredId(firstCell);
        }
        continue;
      }
    } else {
      inTable = false;
      tableHeader = null;
    }

    if (inReferenceOnlySection) continue;
    const bullet = line.match(SPEC_DECLARATION_BULLET_RE);
    if (!bullet) continue;
    addDeclaredId(bullet[1]);
  }
  return [...codes];
}

function readExistingSpecs(specsDir) {
  if (!fs.existsSync(specsDir)) return [];
  // Symlinked spec files count for numbering and collisions, matching spec discovery;
  // broken links and links escaping specsDir are ignored.
  let specsRoot = null;
  try {
    specsRoot = fs.realpathSync(specsDir);
  } catch {
    specsRoot = path.resolve(specsDir);
  }
  const out = [];
  for (const entry of fs.readdirSync(specsDir, { withFileTypes: true })) {
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    if (!/\.md$/i.test(entry.name)) continue;
    const full = path.join(specsDir, entry.name);
    try {
      const real = fs.realpathSync(full);
      if (!fs.statSync(real).isFile()) continue;
      if (specsRoot && real !== specsRoot && !real.startsWith(specsRoot + path.sep)) continue;
    } catch {
      continue;
    }
    // Strip a leading BOM: `---` frontmatter and `id:`/`status:` fields are
    // invisible to the regexes below otherwise.
    const content = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '');
    const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    let id = null;
    let status = null;
    if (fmMatch) {
      const idMatch = fmMatch[1].match(/^id:\s*['"]?([^\s'"#]+)['"]?/m);
      const statusMatch = fmMatch[1].match(/^status:\s*['"]?([^\s'"#]+)['"]?/m);
      if (idMatch) id = idMatch[1];
      if (statusMatch) status = statusMatch[1];
    }
    // Context codes come from declaration sites only; 00-overview.md is the
    // global registry and never reserves a namespace.
    const isOverview = path.basename(entry.name).toLowerCase() === '00-overview.md';
    const contextCodes = isOverview ? [] : collectSpecContextCodes(scanSpecMarkdown(content));
    const contextCode = contextCodes.length === 1 ? contextCodes[0] : null;
    out.push({ file: entry.name, id, status, contextCode, contextCodes });
  }
  return out;
}

function isPathInsideDir(parent, candidate) {
  const rel = path.relative(parent, candidate);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function isSamePath(a, b) {
  const left = path.resolve(a);
  const right = path.resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

// Nearest ancestor carrying project markers (.ai-factory/ dir or .git file/dir, covering
// worktrees). Checkpoint deletion is confined to this boundary.
function findProjectRoot(startDir) {
  let cursor = path.resolve(startDir);
  while (true) {
    if (fs.existsSync(path.join(cursor, '.ai-factory')) || fs.existsSync(path.join(cursor, '.git'))) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) return null;
    cursor = parent;
  }
}

// Resolve `paths.specs` from <root>/.ai-factory/config.yaml with a minimal YAML-subset
// extraction (top-level `paths:` mapping, `specs:` scalar). Unreadable or absent config
// falls back to the default; a value that escapes the project is rejected by the caller.
function resolveSpecsDir(projectRoot) {
  const configPath = path.join(projectRoot, '.ai-factory', 'config.yaml');
  let specsRel = '.ai-factory/specs';
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const pathsMatch = raw.match(/^paths:[ \t]*\r?\n((?:[ \t]+[^\n]*\r?\n?)*)/m);
    if (pathsMatch) {
      const specsMatch = pathsMatch[1].match(/^[ \t]+specs:[ \t]*(.+?)[ \t]*(?:#.*)?$/m);
      if (specsMatch) {
        let value = specsMatch[1].trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (value) specsRel = value;
      }
    }
  } catch {
    // Missing/unreadable config keeps the default specs location.
  }
  return path.resolve(projectRoot, specsRel);
}

function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${err.message}`);
  }
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (cmd === 'route') {
    const raw = fs.readFileSync(0, 'utf8').trim();
    if (!raw) {
      throw new Error('Expected JSON input on stdin for "route".');
    }
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON on stdin: ${err.message}`);
    }
    process.stdout.write(JSON.stringify(routeRoadmap(payload), null, 2) + '\n');
    return;
  }

  if (cmd === 'checkpoint' && args[1] === 'delete') {
    const filePath = args[2];
    if (!filePath) {
      throw new Error('Usage: roadmap.mjs checkpoint delete <file>');
    }
    const resolved = path.resolve(filePath);
    const draftsDir = path.dirname(resolved);
    if (path.basename(draftsDir) !== '.drafts' || path.extname(resolved) !== '.json') {
      throw new Error(`Refusing to delete ${filePath}: checkpoints must be .json files directly inside a .drafts directory.`);
    }
    // Deletion boundary: the basename check alone would delete <anything>/.drafts/x.json
    // anywhere on disk. Checkpoints live in `<paths.specs>/.drafts/`, so require the
    // canonical .drafts directory to be the direct child of the resolved specs directory,
    // itself inside the nearest project root — and every symlink hop must stay inside it.
    const projectRoot = findProjectRoot(draftsDir);
    if (!projectRoot) {
      throw new Error(`Refusing to delete ${filePath}: no project root (.ai-factory or .git) found above the checkpoint directory.`);
    }
    let canonicalRoot;
    let canonicalSpecs;
    let canonicalDrafts;
    let canonicalFile;
    try {
      canonicalRoot = fs.realpathSync(projectRoot);
      canonicalSpecs = fs.realpathSync(resolveSpecsDir(projectRoot));
      canonicalDrafts = fs.realpathSync(draftsDir);
      canonicalFile = fs.realpathSync(resolved);
    } catch {
      throw new Error(`Refusing to delete ${filePath}: checkpoint or specs path cannot be fully resolved (missing or broken link).`);
    }
    if (
      !isPathInsideDir(canonicalRoot, canonicalSpecs) ||
      !isSamePath(path.dirname(canonicalDrafts), canonicalSpecs) ||
      !isPathInsideDir(canonicalDrafts, canonicalFile)
    ) {
      throw new Error(`Refusing to delete ${filePath}: checkpoint is not inside <paths.specs>/.drafts of the resolved project.`);
    }
    const obj = readJsonFile(resolved);
    const result = validateCheckpoint(obj);
    if (!result.valid) {
      throw new Error(`Refusing to delete invalid checkpoint ${filePath}: ${result.errors.join(' ')}`);
    }
    const nameError = checkpointFilenameError(obj, resolved);
    if (nameError) {
      throw new Error(`Refusing to delete invalid checkpoint ${filePath}: ${nameError}`);
    }
    fs.rmSync(resolved);
    process.stdout.write(JSON.stringify({ file: filePath, deleted: true }, null, 2) + '\n');
    return;
  }

  if (cmd === 'checkpoint' && (args[1] === 'validate' || args[1] === 'resume')) {
    const filePath = args[2];
    if (!filePath) {
      throw new Error(`Usage: roadmap.mjs checkpoint ${args[1]} <file>`);
    }
    const obj = readJsonFile(filePath);
    const result = validateCheckpoint(obj);
    if (!result.valid) {
      throw new Error(`Invalid checkpoint ${filePath}: ${result.errors.join(' ')}`);
    }
    const nameError = checkpointFilenameError(obj, filePath);
    if (nameError) {
      throw new Error(`Invalid checkpoint ${filePath}: ${nameError}`);
    }
    if (args[1] === 'validate') {
      process.stdout.write(JSON.stringify({ file: filePath, ...result }, null, 2) + '\n');
    } else {
      process.stdout.write(JSON.stringify({ file: filePath, ...nextUnresolved(obj) }, null, 2) + '\n');
    }
    return;
  }

  if (cmd === 'context' && args[1] === 'allocate') {
    const specsDir = args[2];
    const slug = args[3];
    if (!specsDir || !slug) {
      throw new Error('Usage: roadmap.mjs context allocate <specsDir> <slug> [--context-code <CODE>]');
    }
    let contextCode;
    const codeIdx = args.indexOf('--context-code');
    if (codeIdx !== -1) {
      contextCode = args[codeIdx + 1];
      if (!contextCode) {
        throw new Error('--context-code requires a value.');
      }
    }
    const existing = readExistingSpecs(specsDir);
    const allocated = allocateContextFile(existing, slug, { contextCode });
    process.stdout.write(JSON.stringify(allocated, null, 2) + '\n');
    return;
  }

  throw new Error('Usage: roadmap.mjs <route | checkpoint validate <file> | checkpoint resume <file> | checkpoint delete <file> | context allocate <specsDir> <slug>>');
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  try {
    main();
  } catch (err) {
    process.stderr.write(`roadmap.mjs error: ${err.message}\n`);
    process.exit(2);
  }
}
