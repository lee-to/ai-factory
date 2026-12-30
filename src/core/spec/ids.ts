import { logDebug } from './log.js';

export const SPEC_ID_BODY_PATTERN = 'SPEC-(?:[A-Z0-9]+-)+(?:CAP|REQ|INV|NFR|EXT|AC)-\\d+';
// Canonical SPEC IDs are uppercase. Keep every ID regex case-sensitive so a lowercase
// declaration can never validate here and then disappear from token-based checks.
export const SPEC_ID_EXACT_RE = new RegExp(`^(?:${SPEC_ID_BODY_PATTERN})$`);

export const REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9]+-)+(?:REQ|INV|NFR)-\d+$/;
export const TRACE_REQ_LIKE_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9]+-)+(?:REQ|INV|NFR|EXT)-\d+$/;
export const NFR_SPEC_ID_RE = /^SPEC-(?:[A-Z0-9]+-)+NFR-\d+$/;
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

const SPEC_TOKEN_CANDIDATE_RE = /SPEC-[A-Z0-9-]+/g;
const SPEC_ID_KIND_SET = new Set(['CAP', 'REQ', 'INV', 'NFR', 'EXT', 'AC']);
const ALNUM_UPPER_RE = /^[A-Z0-9]+$/;
const DIGITS_RE = /^\d+$/;

/**
 * Linear-time validator for canonical `SPEC-*` identifiers (avoids nested-hyphen backtracking).
 */
export function isValidSpecId(token: string): boolean {
  if (!token.startsWith('SPEC-')) return false;
  const parts = token.split('-');
  if (parts.length < 4 || parts[0] !== 'SPEC') return false;
  const last = parts[parts.length - 1];
  if (!DIGITS_RE.test(last)) return false;

  const kind = parts[parts.length - 2];
  if (!SPEC_ID_KIND_SET.has(kind)) return false;
  for (let i = 1; i < parts.length - 2; i += 1) {
    if (!ALNUM_UPPER_RE.test(parts[i])) return false;
  }
  return true;
}

/**
 * Capability check that shares the canonical validator: a token is a CAP only when the
 * structural rules in `isValidSpecId` pass and its kind segment is `CAP`.
 */
export function isCapId(token: string): boolean {
  return isValidSpecId(token) && /-CAP-\d+$/.test(token);
}

/**
 * Acceptance-criteria check that shares the canonical validator: a token is an AC only when
 * the structural rules in `isValidSpecId` pass and its kind segment is `AC`. A loose
 * `/^SPEC-[A-Z0-9-]+-AC-\d+$/` regex also accepts empty segments such as `SPEC-AUTH--AC-001`,
 * which every other ID consumer then rejects.
 */
export function isAcId(token: string): boolean {
  return isValidSpecId(token) && /-AC-\d+$/.test(token);
}

/**
 * Extension-point check that shares the canonical validator: a token is an EXT only when
 * the structural rules in `isValidSpecId` pass and its kind segment is `EXT`.
 */
export function isExtId(token: string): boolean {
  return isValidSpecId(token) && /-EXT-\d+$/.test(token);
}

/**
 * Global APP-context requirement IDs (`SPEC-APP-<KIND>-NNN`). CAP and AC are excluded: they
 * are declared from their own tables, not from requirement bullets.
 */
export function isAppRequirementId(token: string): boolean {
  return /^SPEC-APP-(?:REQ|INV|NFR|EXT)-\d+$/.test(token);
}

/**
 * Extract canonical `SPEC-*` tokens in linear time (`O(n)`), immune to ReDoS on long `SPEC-A-A-...` runs.
 */
export function extractSpecTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.matchAll(SPEC_TOKEN_CANDIDATE_RE)) {
    if (match.index !== undefined && match.index > 0) {
      const prevChar = text[match.index - 1];
      if (/[A-Za-z0-9-]/.test(prevChar)) {
        logDebug('[FIX] Skipped SPEC candidate without left word boundary', {
          candidate: match[0],
          prevChar,
        });
        continue;
      }
      if (prevChar === '_') {
        // CommonMark emphasis (`_SPEC-..._` / `__SPEC-...__`) is allowed;
        // identifier prefixes (`foo_SPEC-...`) remain rejected.
        let k = match.index - 1;
        while (k >= 0 && text[k] === '_') k -= 1;
        if (k >= 0 && /[A-Za-z0-9]/.test(text[k])) {
          logDebug('[FIX] Skipped SPEC candidate prefixed by identifier underscore', {
            candidate: match[0],
            prevChar: text[k],
          });
          continue;
        }
      }
    }
    // Right boundary: a lowercase letter right after the candidate means the
    // token continues into prose or a malformed suffix (`SPEC-AUTH-REQ-001x`,
    // `SPEC-AUTH-REQ-001-bis`). Resolving the prefix would silently alias a
    // typo onto an existing ID, so the whole candidate is rejected. Uppercase,
    // digits, `-`, `_` and punctuation stay legal (glued IDs, emphasis, prose).
    if (match.index !== undefined) {
      const afterIndex = match.index + match[0].length;
      if (afterIndex < text.length) {
        const nextChar = text[afterIndex];
        if (/[a-z]/.test(nextChar)) {
          logDebug('[FIX] Skipped SPEC candidate followed by a lowercase suffix', {
            candidate: match[0],
            nextChar,
          });
          continue;
        }
      }
    }
    const rawParts = match[0].split('-');
    // Glued IDs such as `SPEC-AUTH-REQ-001SPEC-APP-NFR-101` merge a digit tail with the next
    // `SPEC` inside one segment. Split `001SPEC` into `001` + `SPEC` so both IDs are recovered;
    // letter-led contexts (`MYSPEC`, `API`) are untouched.
    const parts: string[] = [];
    for (let index = 0; index < rawParts.length; index += 1) {
      const part = rawParts[index];
      const glued = part.match(/^(\d+)(SPEC)$/);
      const previous = rawParts[index - 1];
      // Only a tail that follows a kind segment is a glued next ID: `SPEC-2SPEC-REQ-001` has a
      // legitimate digit-led context code and must stay one ID.
      if (glued && previous !== undefined && SPEC_ID_KIND_SET.has(previous)) parts.push(glued[1], glued[2]);
      else parts.push(part);
    }
    if (parts.length < 3 || parts[0] !== 'SPEC' || !parts.some(p => DIGITS_RE.test(p))) continue;
    let start = 0;
    while (start < parts.length) {
      if (parts[start] !== 'SPEC' || start + 2 >= parts.length) {
        start += 1;
        continue;
      }
      let matchedEnd = -1;
      let brokenAt = -1;
      for (let j = start + 2; j < parts.length - 1; j += 1) {
        if (!ALNUM_UPPER_RE.test(parts[j - 1])) {
          brokenAt = j - 1;
          break;
        }
        // Once an ID is complete, a `SPEC` segment starts the next (possibly glued) ID: never
        // merge two IDs. Keep scanning otherwise so the last kind+digits wins
        // (`...-AC-001-REQ-002`), and keep a leading `SPEC` context segment legal.
        if (parts[j - 1] === 'SPEC' && matchedEnd >= 0) break;
        if (SPEC_ID_KIND_SET.has(parts[j]) && DIGITS_RE.test(parts[j + 1])) {
          matchedEnd = j + 1;
        }
      }
      if (matchedEnd >= 0) {
        const candidate = parts.slice(start, matchedEnd + 1).join('-');
        // A completed ID followed by another uppercase/digit segment is only a legitimate
        // split when that segment starts a new SPEC ID (glued IDs). Otherwise
        // `SPEC-AUTH-REQ-001-999` would silently resolve to `SPEC-AUTH-REQ-001`, hiding a
        // typo or a malformed reference behind an existing ID.
        const nextSegment = parts[matchedEnd + 1];
        const afterNextSegment = parts[matchedEnd + 2];
        const continuesMalformedId =
          nextSegment !== undefined &&
          nextSegment !== 'SPEC' &&
          (ALNUM_UPPER_RE.test(nextSegment) ||
            // An empty segment (`ID--999`) must not launder the same malformed tail as `ID-999`.
            (nextSegment === '' && afterNextSegment !== undefined && ALNUM_UPPER_RE.test(afterNextSegment)));
        if (continuesMalformedId) {
          logDebug('[FIX] Rejected SPEC ID prefix followed by a non-ID uppercase segment', {
            candidate,
            nextSegment,
          });
        } else if (isValidSpecId(candidate)) {
          tokens.push(candidate);
        }
        start = matchedEnd + 1;
      } else if (brokenAt >= 0) {
        start = brokenAt + 1;
      } else {
        // The scan covered every remaining `KIND + DIGITS` boundary and found no broken
        // segment: no later start can match either, so stop instead of rescanning the tail.
        break;
      }
    }
  }
  return tokens;
}
