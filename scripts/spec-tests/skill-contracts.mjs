// Covers: aif-roadmap entrypoint, references, WORKFLOW_SKILLS, hints, Antigravity rules, multi-agent install/render, cross-skill and subagent contracts, src/core/spec.ts exports, golden template spec check --strict
// Moved from: 01-structure-and-contracts

export async function runSkillContracts(ctx, shared = {}) {
  const { ROADMAP_REFS, ROOT_DIR, TEMP_DIR, WORKFLOW_SKILLS, assert, assertSkillAuthorizesSpecTooling, cliPath, ensureSpecsDir, execFileSync, fs, getAgentConfig, getConventionsRuleContent, getGuardrailsRuleContent, getSkillHint, installSkills, path, read } = ctx;

  // --- from 01-structure-and-contracts.mjs:4 ---
  const expectedSpecBarrelExports = [
    'SPEC_FINDING_CODES', 'SPEC_PIN_WARNING_CODES', 'SPEC_TRACE_WARNING_CODES', 'analyzeSpecImpact',
    'checkPlanSpecPins', 'checkSpecs', 'compareCodePoints', 'computeSpecHash', 'detectDependencyCycles',
    'getSpecStatus', 'hashSpecFiles', 'isActiveSpecContent', 'isInsideProject', 'normalizeSpecForHash',
    'parsePlanSpecContext', 'parseSpecFrontmatter', 'pinPlanSpecContext', 'resolveSpecInputPath',
    'resolveSpecPaths', 'resolveSpecProjectRoot', 'traceSpecs',
  ].sort();
  assert.deepEqual(
    Object.keys(await import('../../dist/core/spec.js')).sort(),
    expectedSpecBarrelExports,
    'src/core/spec.ts public exports changed',
  );

  // --- from 01-structure-and-contracts.mjs:18 ---
  // 1. Package files, entrypoint structure, and reference uniqueness
  assert.ok(!fs.existsSync(path.join(ROOT_DIR, 'skills/aif-spec')),
    'standalone skills/aif-spec must be removed in favor of /aif-roadmap ultra');
  const roadmapEntrypoint = read('skills/aif-roadmap/SKILL.md');
  const roadmapLines = roadmapEntrypoint.split(/\r?\n/).length;
  assert.ok(roadmapLines <= 500, `skills/aif-roadmap/SKILL.md must be <= 500 lines (got ${roadmapLines})`);
  assert.ok(roadmapEntrypoint.includes('## Runtime-aware questions'), 'aif-roadmap must include Runtime-aware questions');
  assert.ok(roadmapEntrypoint.includes('.ai-factory/skill-context/aif-roadmap/SKILL.md'), 'aif-roadmap must load individual skill context');
  assert.ok(roadmapEntrypoint.includes('global-skill-context.md'), 'aif-roadmap must load global-skill-context.md');
  assert.ok(!roadmapEntrypoint.includes('build-skill-context.md'), 'aif-roadmap must NOT belong to build-skill-context.md');
  assert.ok(roadmapEntrypoint.includes('workflow.roadmap_mode'), 'aif-roadmap must resolve workflow.roadmap_mode');
  assert.ok(roadmapEntrypoint.includes('<!-- aif:spec-mode:modular -->'), 'aif-roadmap ultra must enforce legacy paths.specs marker check');
  assert.ok(roadmapEntrypoint.includes('<!-- aif:research-mode:ultra -->` exactly once'),
    'aif-roadmap must preserve research ultra bundle validation');
  const roadmapAllowedTools = roadmapEntrypoint.split('---')[1] ?? '';
  assert.ok(roadmapAllowedTools.includes('Skill') && roadmapAllowedTools.includes('AskUserQuestion') && roadmapAllowedTools.includes('Questions'),
    'aif-roadmap must declare Skill and question tools for delegated research');
  assert.ok(roadmapEntrypoint.includes('references/SPEC-RESEARCH-HANDOFF.md')
    && roadmapEntrypoint.includes('Research delegation:')
    && roadmapEntrypoint.includes('delegate each selected variant to installed `/aif-explore`')
    && roadmapEntrypoint.includes('## Roadmap Handoff')
    && roadmapEntrypoint.includes('Research Sources'),
    'aif-roadmap ultra must delegate research to /aif-explore, consume Roadmap Handoff, and record Research Sources');
  assert.ok(roadmapEntrypoint.includes('Anti-Anchoring Rule') && roadmapEntrypoint.includes('System Requirements & Solution Options Matrix'),
    'aif-roadmap ultra must enforce domain benchmarking, anti-anchoring, and solution options matrix');
  assert.ok(roadmapEntrypoint.includes('Intent & Scope Gate'),
    'aif-roadmap ultra must disambiguate broad prompts before benchmarking');
  assert.ok(roadmapEntrypoint.includes('paths.roadmap') && roadmapEntrypoint.includes('Mode U1') && roadmapEntrypoint.includes('Mode U2') && roadmapEntrypoint.includes('Mode U6'),
    'aif-roadmap ultra must build/sync ROADMAP.md delivery order and support interactive backlog promotion (Mode U6)');
  assert.ok(roadmapEntrypoint.includes('Fast-Track Discovery') && roadmapEntrypoint.includes('spec-check') && roadmapEntrypoint.includes('audit') && roadmapEntrypoint.includes('promote') && roadmapEntrypoint.includes('accept') && roadmapEntrypoint.includes('roadmap-sync') && roadmapEntrypoint.includes('.drafts') && roadmapEntrypoint.includes('--dry-run'),
    'aif-roadmap must support adaptive fast-track discovery, spec-check/audit aliases, promote/accept/roadmap-sync subcommands, resumable .drafts checkpoints, --dry-run, and smart spec subcommand routing');
  assert.ok(roadmapEntrypoint.includes('Bash(ai-factory audit-artifacts *)')
    && roadmapEntrypoint.includes('Bash(ai-factory spec *)'),
    'aif-roadmap must authorize ai-factory audit-artifacts and spec CLI');
  assertSkillAuthorizesSpecTooling('aif-roadmap', roadmapEntrypoint, {
    readOnly: true,
    readOnlyCommands: ['check', 'hash', 'status', 'trace', 'impact', 'pin --check'],
  });
  assert.ok(roadmapEntrypoint.includes('is_active_spec') && roadmapEntrypoint.includes('Incremental checkpoint'),
    'aif-roadmap must define unified is_active_spec and U1 incremental draft checkpoints');
  assert.ok(roadmapEntrypoint.includes('ROADMAP.md` is the source of truth') && roadmapEntrypoint.includes('## Completed'),
    'aif-roadmap must preserve ROADMAP.md source-of-truth and Completed table rules');
  assert.ok(roadmapEntrypoint.includes('roadmap.mjs" route'),
    'aif-roadmap Step 1 must route via roadmap.mjs route');
  assert.ok(roadmapEntrypoint.includes('spec impact <target> --json'),
    'aif-roadmap must call ai-factory spec impact before Domino/Impact analysis');
  assert.ok(roadmapEntrypoint.includes('spec trace --strict --json'),
    'aif-roadmap Mode U4 must use ai-factory spec trace --strict --json');
  assert.ok(roadmapEntrypoint.includes('spec status --json'),
    'aif-roadmap must use ai-factory spec status --json for active spec detection and Mode U5');
  assert.ok(roadmapEntrypoint.includes('checkpoint validate'),
    'aif-roadmap must validate checkpoints with roadmap.mjs checkpoint validate');

  const specEars = read('skills/aif-roadmap/references/SPEC-EARS-AND-GWT.md');
  assert.ok(specEars.includes('SPEC-<CTX>-CAP-NNN') && specEars.includes('SPEC-APP-<KIND>-NNN'),
    'SPEC-EARS-AND-GWT.md must separate CAP from EXT and align cross-cutting IDs with the APP context');
  const specMethodology = read('skills/aif-roadmap/references/SPEC-METHODOLOGY.md');
  assert.ok(specMethodology.includes('Anti-Anchoring') && specMethodology.includes('Separate Facts from Setup Hypotheses') && specMethodology.includes('Fast-Track Discovery'),
    'SPEC-METHODOLOGY.md must document pre-spec benchmarking, hypothesis boundaries, and fast-track discovery');
  assert.ok(specMethodology.includes('Intent & Ambition Disambiguation')
    && specMethodology.includes('Delivery & Ownership Model')
    && specMethodology.includes('Deployment & Scaling Topology')
    && specMethodology.includes('Feasibility Check'),
    'SPEC-METHODOLOGY.md must separate delivery from scaling topology and enforce ops feasibility checks');
  const specTemplates = read('skills/aif-roadmap/references/SPEC-TEMPLATES.md');
  assert.ok(specTemplates.includes('Market Landscape & Competitor Pain-Point Matrix')
    && specTemplates.includes('System Requirements & Solution Options Matrix')
    && specTemplates.includes('**Research Sources:**'),
    'SPEC-TEMPLATES.md must include market pain-point, system solution options, and Research Sources fields in 00-overview.md');
  assert.ok(specMethodology.includes('Research Completeness Offer')
    && specMethodology.includes('1 to all')
    && specMethodology.includes('## Roadmap Handoff'),
    'SPEC-METHODOLOGY.md must document the research offer, 1-to-all variant selection, and Roadmap Handoff consumption');
  const researchHandoff = read('skills/aif-roadmap/references/SPEC-RESEARCH-HANDOFF.md');
  for (const heading of [
    '### Positioning & Boundaries',
    '### Market Landscape',
    '### Solution Options',
    '### Bounded Context Candidates',
    '### Glossary Candidates',
    '### Cross-Cutting Constraints',
    '### Architecture Conflicts',
    '### Open Questions & Risks',
  ]) {
    assert.ok(researchHandoff.includes(heading), `SPEC-RESEARCH-HANDOFF.md must define exact heading ${heading}`);
  }
  for (const lens of [
    'Market & solution archetypes',
    'Architecture & technology options',
    'Domain model & context boundaries',
    'Cross-cutting & operational constraints',
    'Actors, workflows & presets',
  ]) {
    assert.ok(researchHandoff.includes(lens), `SPEC-RESEARCH-HANDOFF.md must define optional research lens ${lens}`);
  }
  assert.ok(researchHandoff.includes('3–5 tailored, ready-to-send research prompt variants')
    && researchHandoff.includes('$ARGUMENTS')
    && researchHandoff.includes('Evidence & Hypothesis Audit')
    && researchHandoff.includes('Custom 1:')
    && researchHandoff.includes('refined prompt')
    && researchHandoff.includes('original wording')
    && researchHandoff.includes('Selecting 1 to All Variants')
    && researchHandoff.includes('--dry-run')
    && researchHandoff.includes('do not execute `/aif-explore`')
    && researchHandoff.includes('HANDOFF_MODE=1')
    && researchHandoff.includes('user-only')
    && researchHandoff.includes('ask the user to run it')
    && researchHandoff.includes('keep paths, markers, brief envelope labels (`Research for /aif-roadmap ultra (Mode U1).`, `Research variant:`, `Research topic:`, `Research prompt:`), and the exact headings unchanged')
    && researchHandoff.includes('**Privacy rule:**')
    && researchHandoff.includes('never include confidential product secrets, internal URLs, or proprietary user data')
    && researchHandoff.includes('Research Sources')
    && researchHandoff.includes('selected_prompts')
    && researchHandoff.includes('bundles'),
    'SPEC-RESEARCH-HANDOFF.md must define dynamic prompt generation, custom prompt refinement with confirmation, 1-to-all selection, dry-run/handoff boundaries, privacy rule, untranslated brief envelope, user-only fallback, and checkpoint fields');
  assert.ok(roadmapEntrypoint.includes('after each confirmed block (delegated research, positioning, glossary + contexts, cross-cutting requirements)'),
    'aif-roadmap Session checkpoint must include delegated research');
  const exploreSkill = read('skills/aif-explore/SKILL.md');
  const exploreUltraFormat = read('skills/aif-explore/references/ULTRA-RESEARCH-FORMAT.md');
  assert.ok(exploreSkill.includes('Ultra is strictly opt-in.')
    && exploreSkill.includes('delegated `/aif-roadmap` research brief')
    && exploreSkill.includes('Research for /aif-roadmap ultra (Mode U1).')
    && exploreSkill.includes('## Roadmap Handoff')
    && exploreSkill.includes('WebSearch') && exploreSkill.includes('WebFetch')
    && exploreSkill.includes('**Privacy rule:** never include confidential product secrets, internal URLs, or proprietary user data in external `WebSearch` or `WebFetch` queries.')
    && exploreSkill.includes('When the resolved mode is ultra (from the leading token, `workflow.explore_mode: ultra`, or a delegated `/aif-roadmap` research brief)'),
    'aif-explore must accept delegated /aif-roadmap briefs as explicit ultra opt-in, enforce WebSearch/WebFetch privacy, support Roadmap Handoff, and keep optional web lookup tools');
  assert.ok(exploreUltraFormat.includes('## Optional Roadmap Handoff')
    && exploreUltraFormat.includes('delegated `/aif-roadmap` research brief')
    && exploreUltraFormat.includes('outside both marker blocks')
    && exploreUltraFormat.includes('If a Roadmap Handoff was requested'),
    'ULTRA-RESEARCH-FORMAT.md must define the optional Roadmap Handoff placement and integrity gate');
  assert.ok(!specTemplates.includes('00-sequence.md') && !roadmapEntrypoint.includes('00-sequence.md'),
    'aif-roadmap ultra must drive ROADMAP.md directly without maintaining a separate 00-sequence.md');
  assert.ok(specTemplates.includes('Target Milestone') && specTemplates.includes('Linked Reqs') && specTemplates.includes('SPEC-<CTX>-CAP-001'),
    'SPEC-TEMPLATES.md must include Cap ID, Linked Reqs, and Target Milestone');
  for (const anchor of ['contexts-map', 'scope-register', 'changelog', 'extensions', 'acceptance-criteria', 'open-questions']) {
    assert.ok(specTemplates.includes(`<!-- aif:section:${anchor} -->`),
      `SPEC-TEMPLATES.md must include <!-- aif:section:${anchor} -->`);
  }
  assert.ok(specTemplates.includes('Template: `paths.roadmap` (`ROADMAP.md` in Ultra Mode)'),
    'SPEC-TEMPLATES.md must include canonical ROADMAP.md ultra template');
  const roadmapRegular = read('skills/aif-roadmap/references/ROADMAP-REGULAR.md');
  const roadmapFormat = read('skills/aif-roadmap/references/ROADMAP-FORMAT.md');
  assert.ok(roadmapRegular.includes('ROADMAP-FORMAT.md') && specTemplates.includes('ROADMAP-FORMAT.md') && roadmapFormat.includes('## Completed'),
    'regular and ultra roadmap references must share the canonical ROADMAP-FORMAT.md instead of duplicating the template');
  const specUpdate = read('skills/aif-roadmap/references/SPEC-UPDATE-AND-AUDIT.md');
  assert.ok(specUpdate.includes('Interactive Backlog Promotion (`promote`)')
    && specUpdate.includes('Dependency-closure check:')
    && specUpdate.includes('Dependency-closure rule')
    && specUpdate.includes('draft → accepted')
    && specUpdate.includes('Apply Update Atomically (Staging & Recovery)')
    && specUpdate.includes('Target Milestone')
    && specUpdate.includes('[Superseded by'),
    'SPEC-UPDATE-AND-AUDIT.md must document dependency closure across update/promote, lifecycle approval, atomic recovery, Target Milestone audit, and single-rule supersede');

  const refOwners = new Map();
  for (const dir of fs.readdirSync(path.join(ROOT_DIR, 'skills'))) {
    const refsDir = path.join(ROOT_DIR, 'skills', dir, 'references');
    if (!fs.existsSync(refsDir)) continue;
    for (const file of fs.readdirSync(refsDir)) {
      if (file.endsWith('.md')) {
        refOwners.set(file, [...(refOwners.get(file) ?? []), dir]);
      }
    }
  }
  for (const ref of ROADMAP_REFS) {
    assert.deepEqual(refOwners.get(ref), ['aif-roadmap'], `Reference ${ref} must be uniquely owned by aif-roadmap`);
  }

  // --- from 01-structure-and-contracts.mjs:173 ---
  // 2. CLI transformer metadata and Antigravity rules
  assert.ok(WORKFLOW_SKILLS.has('aif-roadmap'), 'WORKFLOW_SKILLS must include aif-roadmap');
  assert.ok(!WORKFLOW_SKILLS.has('aif-spec'), 'WORKFLOW_SKILLS must not include removed aif-spec');
  const hint = getSkillHint('aif-roadmap');
  assert.ok(hint && hint.includes('ultra'), `aif-roadmap hint must reflect roadmap & ultra specs (got: ${hint})`);
  assert.ok(getGuardrailsRuleContent().includes('/aif-roadmap ultra'), 'Antigravity guardrails rule must reference /aif-roadmap ultra');
  assert.ok(!getGuardrailsRuleContent().includes('/aif-spec'), 'Antigravity guardrails rule must not reference removed /aif-spec');
  assert.ok(getConventionsRuleContent().includes('aif-roadmap/'), 'Antigravity conventions rule must reference aif-roadmap/');
  assert.ok(!getConventionsRuleContent().includes('aif-spec/'), 'Antigravity conventions rule must not reference removed aif-spec/');

  // --- from 01-structure-and-contracts.mjs:183 ---
  // 3. Multi-agent installation and command rendering
  const agentExpectations = [
    { agentId: 'claude', skillPath: ['.claude', 'skills', 'aif-roadmap', 'SKILL.md'], refDir: ['.claude', 'skills', 'aif-roadmap', 'references'], prefix: '/aif-' },
    { agentId: 'antigravity', skillPath: ['.agents', 'skills', 'aif-roadmap', 'SKILL.md'], refDir: ['.agents', 'skills', 'aif-roadmap', 'references'], prefix: '/aif-' },
    { agentId: 'codex', skillPath: ['.codex', 'skills', 'aif-roadmap', 'SKILL.md'], refDir: ['.codex', 'skills', 'aif-roadmap', 'references'], prefix: '$aif-' },
    { agentId: 'kilocode', skillPath: ['.kilocode', 'workflows', 'aif-roadmap.md'], refDir: ['.kilocode', 'workflows', 'references'], prefix: '/aif:' },
    { agentId: 'qwen', skillPath: ['.qwen', 'skills', 'aif-roadmap', 'SKILL.md'], refDir: ['.qwen', 'skills', 'aif-roadmap', 'references'], prefix: '/skills aif-' },
  ];

  for (const { agentId, skillPath, refDir, prefix } of agentExpectations) {
    const agent = getAgentConfig(agentId);
    const projectDir = path.join(TEMP_DIR, `install-${agentId}`);
    const installed = await installSkills({
      projectDir,
      skillsDir: agent.skillsDir,
      skills: ['aif-roadmap'],
      agentId,
    });
    assert.deepEqual(installed, ['aif-roadmap'], `${agentId}: installSkills must report aif-roadmap`);
    const renderedSkill = fs.readFileSync(path.join(projectDir, ...skillPath), 'utf8');
    assert.ok(renderedSkill.includes(`${prefix}plan`), `${agentId}: rendered SKILL must rewrite skill prefixes to ${prefix}`);
    for (const ref of ROADMAP_REFS) {
      const targetRef = path.join(projectDir, ...refDir, ref);
      assert.ok(fs.existsSync(targetRef), `${agentId}: missing rendered reference ${ref}`);
      const refContent = fs.readFileSync(targetRef, 'utf8');
      if (agentId === 'codex' || agentId === 'kilocode' || agentId === 'qwen') {
        assert.ok(refContent.includes(`${prefix}plan`) || refContent.includes(`${prefix}roadmap`),
          `${agentId}: reference ${ref} must render ${prefix} command prefixes`);
      }
    }
  }

  // --- from 01-structure-and-contracts.mjs:215 ---
  // 4. Cross-skill contracts and gate schema stability
  const planSkill = read('skills/aif-plan/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-plan', planSkill);
  const planSpecGate = read('skills/aif-plan/references/PLAN-SPEC-GATE.md');
  assert.ok(planSkill.includes('workflow.spec_policy'), 'aif-plan must honor workflow.spec_policy');
  assert.ok(planSkill.includes('ERROR [spec-gap]'), 'aif-plan must enforce No-Silent-Assumptions Gate');
  assert.ok(planSkill.includes('blocked_external'), 'aif-plan must return blocked_external in HANDOFF_MODE=1 on spec gap');
  assert.ok(planSkill.includes('## Spec Context') && planSkill.includes('Deferred (Backlog):'),
    'aif-plan must emit ## Spec Context with Deferred (Backlog)');
  assert.ok(planSkill.includes('/aif-roadmap ultra') && planSkill.includes('references/PLAN-SPEC-GATE.md'),
    'aif-plan must route missing/gapped specs to /aif-roadmap ultra and load PLAN-SPEC-GATE.md');
  assert.ok(planSpecGate.includes('WARN [spec-draft]') && planSpecGate.includes('superseded') && planSpecGate.includes('depends_on'),
    'PLAN-SPEC-GATE.md must enforce draft/superseded gating and transitive depends_on');
  assert.ok(!planSpecGate.includes('spec-hash.mjs') && planSpecGate.includes('SHA256: unverified') && !planSpecGate.includes('normalize each file in memory'),
    'PLAN-SPEC-GATE.md must use the ai-factory hash CLI (SHA256: unverified fallback) without in-memory normalization');
  assert.ok(read('skills/aif-plan/references/TASK-FORMAT.md').includes('Deferred (Backlog):')
    && read('skills/aif-plan/references/ULTRA-FORMAT.md').includes('Deferred (Backlog):'),
    'Plan templates must include Deferred (Backlog) in ## Spec Context');

  const improveSkill = read('skills/aif-improve/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-improve', improveSkill);
  assert.ok(improveSkill.includes('## Spec Context') && improveSkill.includes('Deferred (Backlog):'),
    'aif-improve must preserve ## Spec Context including Deferred (Backlog)');
  assert.ok(improveSkill.includes('WARN [spec-drift]') && improveSkill.includes('WARN [spec-draft]'),
    'aif-improve must detect spec drift and draft specs');

  const implementDiscovery = read('skills/aif-implement/references/IMPLEMENT-DISCOVERY.md');
  const implementCompletion = read('skills/aif-implement/references/IMPLEMENT-COMPLETION.md');
  const implementTask = read('skills/aif-implement/references/IMPLEMENT-TASK.md');
  assert.ok(implementDiscovery.includes('WARN [spec-drift]') && implementDiscovery.includes('WARN [spec-draft]'),
    'aif-implement must check spec drift and draft specs');
  assert.ok(implementCompletion.includes('Keep `paths.specs` strictly read-only'),
    'aif-implement completion must keep paths.specs read-only');
  assert.ok(implementTask.includes('ERROR [spec-gap]') && implementTask.includes('blocked_external') && implementTask.includes('Deferred (Backlog)'),
    'aif-implement must halt with blocked_external on spec-gap or Backlog breach');
  assert.ok(implementTask.includes('/aif-roadmap ultra update'),
    'aif-implement must route spec gaps in manual mode to /aif-roadmap ultra update');

  const verifySkill = read('skills/aif-verify/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-verify', verifySkill, {
    readOnly: true,
    readOnlyCommands: ['check', 'pin --check', 'hash', 'trace', 'status'],
  });
  const verifyOwnership = read('skills/aif-verify/references/CONTEXT-GATES-AND-OWNERSHIP.md');
  const verifyConsistency = read('skills/aif-verify/references/VERIFY-CONSISTENCY.md');
  assert.ok(!verifyOwnership.includes('| `aif-spec`'), 'aif-verify ownership table must not list removed aif-spec');
  assert.ok(verifyOwnership.includes('Spec Gate') && verifyOwnership.includes('unpromoted `[Backlog]`'),
    'aif-verify context gates must define Spec Gate and reject unpromoted Backlog');
  assert.ok(verifySkill.includes('fast`/`fix') && verifyOwnership.includes('fast`/`fix'),
    'aif-verify strict spec_policy: required must exempt standalone fast/fix plans without ## Spec Context');
  assert.ok(verifyConsistency.includes('[Out of Scope]') && !verifyConsistency.includes('/aif-roadmap <update request>'),
    'aif-verify consistency must check [Out of Scope] and avoid /aif-roadmap <update request> collision');
  assert.ok(read('skills/aif-review/SKILL.md').includes('paths.specs') && read('skills/aif-review/SKILL.md').includes('WARN [spec-draft]'),
    'aif-review must check paths.specs and draft/Backlog boundaries in context gates');
  const fixSkill = read('skills/aif-fix/SKILL.md');
  assertSkillAuthorizesSpecTooling('aif-fix', fixSkill, {
    readOnly: true,
    readOnlyCommands: ['check', 'hash', 'status', 'trace', 'impact', 'pin --check'],
  });
  for (const sibling of [
    'skills/aif-qa/SKILL.md',
    'skills/aif-qa-check/SKILL.md',
    'skills/aif-explore/SKILL.md',
    'skills/aif-roadmap-next/SKILL.md',
    'skills/aif-plan-overview/SKILL.md',
    'skills/aif-security-checklist/SKILL.md',
  ]) {
    assert.ok(read(sibling).includes('paths.specs') || read(sibling).includes('## Spec Context'),
      `${sibling} must integrate paths.specs / Spec Context`);
  }
  assert.ok(verifyOwnership.includes('suggested_next.command: "/aif-roadmap"') && verifyConsistency.includes('suggested_next.command: "/aif-roadmap"'),
    'aif-verify must route spec-gate failures via /aif-roadmap in suggested_next.command');

  const gateContract = read('skills/aif-verify/references/GATE-RESULT-CONTRACT.md');
  assert.ok(!gateContract.includes('"/aif-spec"'), 'GATE-RESULT-CONTRACT allowlist must remain untouched');

  // --- from 01-structure-and-contracts.mjs:286 ---
  // 5. Subagent parity (Claude, Antigravity, Codex) for core spec-consuming workflows
  const specSubagents = [
    'subagents/claude/agents/plan-polisher.md',
    'subagents/claude/agents/plan-coordinator.md',
    'subagents/claude/agents/implement-coordinator.md',
    'subagents/claude/agents/implement-worker.md',
    'subagents/claude/agents/review-sidecar.md',
    'subagents/antigravity/agents/plan-polisher.md',
    'subagents/antigravity/agents/plan-coordinator.md',
    'subagents/antigravity/agents/implement-coordinator.md',
    'subagents/antigravity/agents/implement-worker.md',
    'subagents/antigravity/agents/review-sidecar.md',
    'subagents/codex/agents/plan-polisher.toml',
    'subagents/codex/agents/plan-coordinator.toml',
    'subagents/codex/agents/implement-coordinator.toml',
    'subagents/codex/agents/implement-worker.toml',
    'subagents/codex/agents/review-sidecar.toml',
  ];
  for (const rel of specSubagents) {
    assert.ok(read(rel).includes('paths.specs'), `${rel} must reference paths.specs`);
  }
  const claudePlanCoord = read('subagents/claude/agents/plan-coordinator.md');
  assert.ok(claudePlanCoord.includes('spec-gap') && claudePlanCoord.includes('spec-missing')
    && !claudePlanCoord.includes('```\nStatus: blocked_external\nBlocker: requirement-conflict\n```'),
    'claude plan-coordinator must propagate spec-gap and spec-missing blockers without literal requirement-conflict placeholder');
  assert.ok(read('subagents/antigravity/agents/plan-coordinator.md').includes('spec-gap')
    && read('subagents/antigravity/agents/plan-coordinator.md').includes('spec-missing'),
    'antigravity plan-coordinator must propagate spec-gap and spec-missing blockers');
  assert.ok(read('subagents/codex/agents/plan-coordinator.toml').includes('spec-gap')
    && read('subagents/codex/agents/plan-coordinator.toml').includes('spec-missing'),
    'codex plan-coordinator must propagate spec-gap and spec-missing blockers');
  assert.ok(read('subagents/claude/agents/implement-coordinator.md').includes('spec-gap'),
    'claude implement-coordinator must propagate spec-gap blocker');
  assert.ok(read('subagents/codex/agents/implement-coordinator.toml').includes('spec-gap'),
    'codex implement-coordinator must propagate spec-gap blocker');

  for (const planAgent of [
    'subagents/claude/agents/plan-coordinator.md',
    'subagents/claude/agents/plan-polisher.md',
    'subagents/antigravity/agents/plan-coordinator.md',
    'subagents/antigravity/agents/plan-polisher.md',
    'subagents/codex/agents/plan-coordinator.toml',
    'subagents/codex/agents/plan-polisher.toml',
  ]) {
    const content = read(planAgent);
    assert.ok(content.includes('requirement-conflict | spec-gap | spec-missing'),
      `${planAgent} must declare canonical planning blocker enum "requirement-conflict | spec-gap | spec-missing"`);
  }
  for (const implAgent of [
    'subagents/claude/agents/implement-coordinator.md',
    'subagents/claude/agents/implement-worker.md',
    'subagents/antigravity/agents/implement-coordinator.md',
    'subagents/antigravity/agents/implement-worker.md',
    'subagents/codex/agents/implement-coordinator.toml',
    'subagents/codex/agents/implement-worker.toml',
  ]) {
    const content = read(implAgent);
    assert.ok(content.includes('requirement-conflict | spec-gap'),
      `${implAgent} must declare canonical implementation blocker enum "requirement-conflict | spec-gap"`);
  }

  // --- from 01-structure-and-contracts.mjs:641 ---
  // 9. Golden template instantiation test: SPEC-TEMPLATES.md templates must pass spec check --strict
  const templateSections = specTemplates.split(/^## \d+\. Template: /m).slice(1);
  const findTemplate = (needle) => {
    const section = templateSections.find(s => s.split('\n')[0].includes(needle));
    assert.ok(section, `SPEC-TEMPLATES.md must contain a template section for ${needle}`);
    const block = section.match(/```markdown\r?\n([\s\S]*?)```/);
    assert.ok(block, `SPEC-TEMPLATES.md section for ${needle} must contain a markdown block`);
    return block[1];
  };
  const overviewTemplate = findTemplate('00-overview.md');
  const contextTemplate = findTemplate('<NN>-<context-slug>.md');
  const instantiateTemplate = (raw) => raw
    .replaceAll('<CTX>', 'CORE')
    .replaceAll('<context-slug>', 'core')
    .replaceAll('01-ctx.md', '01-core.md')
    .replaceAll('`CTX`', '`CORE`')
    .replaceAll('YYYY-MM-DD', '2026-12-05')
    .replaceAll('status: draft', 'status: accepted')
    .replaceAll('`draft`', '`accepted`')
    .replaceAll('[Milestone or TBD]', 'Core Milestone')
    .replace('- [None, or explicit unresolved items blocking `status: accepted`]', '- None');

  const goldenDir = path.join(TEMP_DIR, 'golden-template-fixture');
  ensureSpecsDir(goldenDir);
  // Only the overview links to the context; a context affecting itself is invalid.
  fs.writeFileSync(
    path.join(goldenDir, '.ai-factory/specs/00-overview.md'),
    instantiateTemplate(overviewTemplate).replaceAll('affects: []', 'affects: [spec-core]'),
  );
  fs.writeFileSync(
    path.join(goldenDir, '.ai-factory/specs/01-core.md'),
    `${instantiateTemplate(contextTemplate)}\n`,
  );
  fs.writeFileSync(
    path.join(goldenDir, '.ai-factory/ROADMAP.md'),
    '# Project Roadmap\n\n## Milestones\n\n- [ ] **Core Milestone** — Core\n',
  );
  const goldenCheck = JSON.parse(execFileSync(process.execPath, [cliPath, 'spec', 'check', '--strict', '--json'], {
    cwd: goldenDir,
    encoding: 'utf8',
  }));
  assert.equal(goldenCheck.status, 'pass',
    `Instantiated SPEC-TEMPLATES.md templates must pass spec check --strict: ${JSON.stringify(goldenCheck)}`);

  // The canonical template must also pass `spec trace --strict` with zero orphan ACs:
  // every template AC (incl. the NFR-verifying one) must be reachable from a Linked Reqs
  // chain, so CAP-001's Linked Reqs must include SPEC-CORE-NFR-001.
  const { traceSpecs: goldenTraceSpecs } = await import('../../dist/core/spec.js');
  fs.mkdirSync(path.join(goldenDir, '.ai-factory/plans'), { recursive: true });
  fs.writeFileSync(
    path.join(goldenDir, '.ai-factory/plans/core.md'),
    '# Plan\n\n## Tasks\n\n- [ ] Implement SPEC-CORE-REQ-001, SPEC-CORE-INV-001, SPEC-CORE-NFR-001, SPEC-CORE-AC-001, SPEC-CORE-AC-002, SPEC-CORE-AC-003\n',
  );
  const goldenTrace = await goldenTraceSpecs(goldenDir, undefined, { strict: true });
  assert.equal(goldenTrace.orphanAcs.length, 0,
    `Instantiated SPEC-TEMPLATES.md templates must produce zero orphan ACs under trace --strict: ${JSON.stringify(goldenTrace.orphanAcs)}`);
  assert.equal(goldenTrace.status, 'pass',
    `Instantiated SPEC-TEMPLATES.md templates must pass spec trace --strict: ${JSON.stringify(goldenTrace)}`);

}
