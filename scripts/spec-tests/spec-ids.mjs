// Covers: SPEC-* grammar, isValidSpecId/isCapId/isAcId/isExtId, extractSpecTokens, extractDeclaredSpecIds
// Moved from: 07-review-audit-regressions, 07b-app-context-and-lifecycle, 08-audit-and-review-fixes

export async function runSpecIds(ctx, shared = {}) {
  const { SPEC_ID_EXACT_RE, TEMP_DIR, assert, checkSpecs, ensureSpecProject, extractSectionsOutsideFences, extractSpecTokens, isAcId, isCapId, isExtId, parseAcceptanceCriteriaRows, path, traceSpecs, writeSpecFile } = ctx;

  // --- from 07-review-audit-regressions.mjs:879 ---
  // 15. Linear-time extractSpecTokens (ReDoS guard), SPEC-in-context tokens, and consistent context segment requirement.
  const adversarialInput = `SPEC-${'A-'.repeat(16000)}A`;
  const t0 = Date.now();
  const adversarialTokens = extractSpecTokens(adversarialInput);
  const elapsedMs = Date.now() - t0;
  assert.deepEqual(adversarialTokens, []);
  assert.ok(elapsedMs < 5000, `extractSpecTokens must stay linear-time on adversarial input (took ${elapsedMs}ms)`);
  const specRepeatedInput = `${'SPEC-'.repeat(8000)}AUTH`;
  const t1 = Date.now();
  assert.deepEqual(extractSpecTokens(specRepeatedInput), []);
  assert.ok(Date.now() - t1 < 5000, 'extractSpecTokens must stay linear-time on repeated SPEC- runs');
  assert.deepEqual(
    extractSpecTokens('SPEC-AC-001 SPEC-REQ-001 SPEC-NFR-001 SPEC-APP-NFR-105 SPEC-APP-NFR-101 SPEC-AUTH-AC-001'),
    ['SPEC-APP-NFR-105', 'SPEC-APP-NFR-101', 'SPEC-AUTH-AC-001'],
    'Context-less IDs (SPEC-AC-001/SPEC-REQ-001/SPEC-NFR-001) must be rejected consistently across token extraction and consumers',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-AUTH-REQ-001-999'),
    [],
    'A numeric tail after a complete ID must not silently resolve to the ID prefix',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-AUTH-REQ-001-FOO'),
    [],
    'An uppercase non-SPEC tail after a complete ID must not silently resolve to the ID prefix',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-AUTH-REQ-001--999'),
    [],
    'An empty segment before a numeric tail must not silently resolve to the ID prefix',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-AUTH-REQ-001SPEC-APP-NFR-101'),
    ['SPEC-AUTH-REQ-001', 'SPEC-APP-NFR-101'],
    'A digit-glued ID boundary must yield both canonical IDs',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-AUTH-REQ-001 based approach'),
    ['SPEC-AUTH-REQ-001'],
    'A lowercase prose suffix after a space must keep the reference',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-AUTH-REQ-001x'),
    [],
    'A lowercase letter glued to the ID must not resolve to the ID prefix',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-AUTH-REQ-001-bis'),
    [],
    'A lowercase hyphenated suffix must not resolve to the ID prefix',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-AUTH-REQ-001-based approach'),
    [],
    'A lowercase word suffix after a hyphen must not resolve to the ID prefix',
  );
  assert.deepEqual(
    extractSpecTokens('SPEC-API-SPEC-REQ-001 SPEC-MYSPEC-CAP-001 SPEC-NFR-SPEC-001 SPEC-SPEC-REQ-001 SPEC-FOO-SPEC-APP-NFR-101 SPEC-AUTH-CAP-001-SPEC-AUTH-AC-001 SPEC--SPEC-AUTH-REQ-001'),
    ['SPEC-API-SPEC-REQ-001', 'SPEC-MYSPEC-CAP-001', 'SPEC-SPEC-REQ-001', 'SPEC-FOO-SPEC-APP-NFR-101', 'SPEC-AUTH-CAP-001', 'SPEC-AUTH-AC-001', 'SPEC-AUTH-REQ-001'],
    'extractSpecTokens must preserve valid SPEC IDs whose context segment contains SPEC as well as concatenated/broken tokens',
  );
  const nfrRepeatedInput = `${'SPEC-NFR-'.repeat(4000)}AUTH`;
  const t2 = Date.now();
  assert.deepEqual(extractSpecTokens(nfrRepeatedInput), []);
  assert.ok(Date.now() - t2 < 5000, 'extractSpecTokens must stay linear-time on repeated legacy SPEC-NFR- runs');
  assert.equal(SPEC_ID_EXACT_RE.test('SPEC-AC-001'), false);
  assert.equal(SPEC_ID_EXACT_RE.test('SPEC-NFR-001'), false);
  assert.equal(SPEC_ID_EXACT_RE.test('SPEC-AUTH-AC-001'), true);
  assert.equal(SPEC_ID_EXACT_RE.test('SPEC-APP-NFR-105'), true);
  assert.equal(SPEC_ID_EXACT_RE.test('SPEC-API-SPEC-REQ-001'), true);

  // --- from 07-review-audit-regressions.mjs:2913 ---
  // 62. Longest valid ID wins; glued IDs split; SPEC context segments stay legal.
  assert.ok(
    extractSpecTokens('SPEC-AUTH-AC-001-REQ-002').includes('SPEC-AUTH-AC-001-REQ-002'),
    'A compound valid ID must not be truncated to its first kind segment',
  );
  assert.ok(
    extractSpecTokens('SPEC-2SPEC-REQ-001').includes('SPEC-2SPEC-REQ-001'),
    'A digit-led context segment must not be split as a glued ID',
  );

  // --- from 07b-app-context-and-lifecycle.mjs:43 ---
  // 61. SPEC token extraction stays linear on crafted nested-NFR runs. The old rescan of the
  // suffix for every nested SPEC-NFR was quadratic (144 KB took ~35s); no token is valid here.
  const adversarialNfrRun = `SPEC-1-${'SPEC-NFR-'.repeat(16000)}`;
  const nfrStart = Date.now();
  const nfrTokens = extractSpecTokens(adversarialNfrRun);
  const nfrMs = Date.now() - nfrStart;
  assert.deepEqual(nfrTokens, [], 'A nested-NFR run without a valid ID boundary must extract nothing');
  assert.ok(nfrMs < 10000, `SPEC token extraction must stay near-linear (took ${nfrMs}ms for ${adversarialNfrRun.length} chars)`);

  // --- from 07b-app-context-and-lifecycle.mjs:512 ---
  // 72. Non-canonical AC IDs must be rejected by every AC consumer. The loose
  // /^SPEC-[A-Z0-9-]+-AC-\d+$/ regex accepted empty segments (SPEC-AUTH--AC-001), so a
  // malformed AC was parsed as a real criterion by trace/scope and never reported by the
  // malformed-row detector; transitively linked through its REQ it could also satisfy MVP
  // coverage in trace. The canonical isAcId() shares isValidSpecId's structural rules.
  const acIdDir = path.join(TEMP_DIR, 'ac-id-canonical');
  ensureSpecProject(acIdDir);
  writeSpecFile(acIdDir, '00-overview.md', `---
id: spec-overview
type: spec
status: accepted
version: 1.0.0
---
<!-- aif:spec-mode:modular -->
# Overview

## 3. Bounded Contexts Map <!-- aif:section:contexts-map -->
<!-- aif:section:contexts-map -->
| # | Context ID | Spec File | Responsibility | Preset | Status |
|---|---|---|---|---|---|
| 1 | \`AUTH\` | [01-auth.md](01-auth.md) | Auth | Standard | accepted |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract | Target Milestone |
|---|---|---|---|---|---|---|
| \`SPEC-AUTH-CAP-001\` | \`AUTH\` | Login | \`[MVP]\` | \`SPEC-AUTH-REQ-001, SPEC-AUTH-AC-001\` | \`—\` | M1 |
`);
  const acIdAuthContent = `---
id: spec-auth
type: spec
status: accepted
version: 1.0.0
depends_on: [spec-overview]
---
<!-- aif:spec-mode:modular -->
# Context AUTH

## 6. Behavioral Requirements (EARS)
- \`SPEC-AUTH-REQ-001\` [MVP]: WHEN a user logs in, THE SYSTEM SHALL authenticate.

## 7. Acceptance Criteria (Given / When / Then)
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| \`SPEC-AUTH--AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** c | \`unit\` |
| \`SPEC-AUTH-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** d | \`unit\` |
| \`SPEC-BILLING-AC-001\` | \`SPEC-AUTH-REQ-001\` | \`Positive\` | **Given** a **When** b **Then** e | \`unit\` |
`;
  writeSpecFile(acIdDir, '01-auth.md', acIdAuthContent);
  const acIdCheck = await checkSpecs(acIdDir);
  assert.ok(
    acIdCheck.findings.some(f => f.code === 'spec-malformed-table' && f.message.includes('SPEC-AUTH--AC-001')),
    `An AC ID with empty segments must be reported as malformed: ${JSON.stringify(acIdCheck.findings)}`,
  );
  assert.ok(
    acIdCheck.findings.some(f => f.code === 'spec-ac-context-mismatch' && f.id === 'SPEC-BILLING-AC-001'),
    `An AC whose ID belongs to another context must be reported: ${JSON.stringify(acIdCheck.findings)}`,
  );
  assert.ok(
    !acIdCheck.findings.some(f => f.code === 'spec-ac-context-mismatch' && f.id === 'SPEC-AUTH-AC-001'),
    'A canonical in-context AC must not be reported as a context mismatch',
  );
  const acIdTrace = await traceSpecs(acIdDir);
  const acIdCap = acIdTrace.capabilities.find(c => c.capId === 'SPEC-AUTH-CAP-001');
  assert.ok(acIdCap, 'Trace must include the MVP capability for the AC ID fixture');
  assert.ok(!acIdCap.linkedAcs.includes('SPEC-AUTH--AC-001'), 'Trace must not link a non-canonical AC ID');
  assert.ok(acIdCap.linkedAcs.includes('SPEC-AUTH-AC-001'), 'Trace must keep the canonical AC link');
  assert.deepEqual(
    parseAcceptanceCriteriaRows(extractSectionsOutsideFences(acIdAuthContent)).map(row => row.acId),
    ['SPEC-AUTH-AC-001', 'SPEC-BILLING-AC-001'],
    'Canonical AC rows must still parse when the non-canonical row is dropped',
  );

  // --- from 07b-app-context-and-lifecycle.mjs:585 ---
  // 73. Differential ID contract: the kind validators must agree with the canonical
  // SPEC_ID_EXACT_RE grammar, and the token extractor must never emit an AC the validator
  // rejects. This is the property that the loose regex violated: it accepted tokens with
  // empty segments that isValidSpecId rejects.
  for (const middle of ['AUTH', 'A', 'NFR', 'NFR-AUTH', '1', 'A1', '', 'AUTH-', 'NFR-1']) {
    for (const kind of ['AC', 'CAP', 'REQ', 'NFR', 'EXT', 'INV', 'XX']) {
      for (const num of ['001', '1', '']) {
        const token = `SPEC-${middle}-${kind}${num ? `-${num}` : ''}`;
        assert.equal(
          isAcId(token),
          SPEC_ID_EXACT_RE.test(token) && /-AC-\d+$/.test(token),
          `isAcId must agree with the canonical grammar: ${token}`,
        );
        assert.equal(
          isCapId(token),
          SPEC_ID_EXACT_RE.test(token) && /-CAP-\d+$/.test(token),
          `isCapId must agree with the canonical grammar: ${token}`,
        );
        assert.equal(
          isExtId(token),
          SPEC_ID_EXACT_RE.test(token) && /-EXT-\d+$/.test(token),
          `isExtId must agree with the canonical grammar: ${token}`,
        );
        for (const extracted of extractSpecTokens(token)) {
          assert.ok(SPEC_ID_EXACT_RE.test(extracted), `extractSpecTokens emitted a non-canonical ID: ${extracted} from ${token}`);
          if (/-AC-\d+$/.test(extracted)) {
            assert.ok(isAcId(extracted), `extractSpecTokens emitted an AC that isAcId rejects: ${extracted} from ${token}`);
          }
          if (/-CAP-\d+$/.test(extracted)) {
            assert.ok(isCapId(extracted), `extractSpecTokens emitted a CAP that isCapId rejects: ${extracted} from ${token}`);
          }
          if (/-EXT-\d+$/.test(extracted)) {
            assert.ok(isExtId(extracted), `extractSpecTokens emitted an EXT that isExtId rejects: ${extracted} from ${token}`);
          }
        }
      }
    }
  }

  // --- from 08-audit-and-review-fixes.mjs:166 ---
  // 5. extractSpecTokens left boundary rejects MYSPEC-AUTH-REQ-001
  {
    assert.deepEqual(
      extractSpecTokens('Ignore MYSPEC-AUTH-REQ-001 and foo_SPEC-AUTH-REQ-002'),
      [],
      'extractSpecTokens must reject tokens preceded by identifier characters',
    );
  }

}
