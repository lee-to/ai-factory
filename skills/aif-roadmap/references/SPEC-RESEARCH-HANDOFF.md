# Research Delegation and Roadmap Handoff

Use this reference in Mode U1 before proposing bounded contexts, and whenever `/aif-roadmap` consumes research produced by `/aif-explore` for `paths.specs/*`.

## 1. Research Offer (Mode U1)

After the Evidence & Hypothesis Audit and the Intent & Scope Gate, ask the user (in resolved `language.ui`, following `Runtime-aware questions`) whether research is needed for completeness before designing contexts:

```text
Should research be run for completeness through /aif-explore before designing the specifications?

1. Yes — run research for completeness (recommended for broad/greenfield or analog-anchored products)
2. No — continue with the existing local context and existing research
```

- Ask one focused question at a time. Use only a question tool actually exposed and permitted in the current session; otherwise present the same options as plain text with numbered choices and support a free-text answer.
- Show what already exists (path and topic) and ask whether additional research is needed.
- With `--dry-run`: ask the offer and variant questions read-only, do not execute `/aif-explore` or write `.drafts/`, show the exact planned `/aif-explore` invocations (research variant, prompt text, and expected bundle path) together with any planned `00-overview.md` / `ROADMAP.md` writes derived from local context, and STOP.
- In `HANDOFF_MODE=1`, subagent/background runs, or explicit automated modes: generate 3–5 tailored candidate variants from `$ARGUMENTS`, the audit context, and the system profile, and return the offer and generated candidate variants as unresolved material decisions to the caller using the existing blocked/failure contract.

If the user declines, continue with local evidence and existing research. When no existing research bundle is consumed, record `N/A — research declined by user` in the `Research Sources` field of `00-overview.md`; when an existing active bundle from Step 0 is consumed, record its relative link there.

If no usable question tool exists in interactive mode, pause at the offer and use the plain-text numbered fallback.

## 2. Generating and Selecting Research Prompts

When the user accepts, generate **3–5 tailored, ready-to-send research prompt variants** in `language.ui` grounded in:

1. `$ARGUMENTS` (the product topic, vision, constraints, and goals passed to `/aif-roadmap`),
2. **Evidence & Hypothesis Audit** findings (`DESCRIPTION.md`, `ARCHITECTURE.md`, existing codebase, and existing active research bundles — focusing on genuine knowledge gaps),
3. the **Intent & Scope Gate** answer (when applicable), and
4. the system's actual **profile** (for example SaaS, CLI, library/SDK, internal service, data pipeline, IDE/editor extension, or game).

Present each generated variant with a short `variant-id`, a clear label, the tailored research prompt, and the target `## Roadmap Handoff` headings it informs. Cover only the gaps relevant to this project and system profile, drawing from these optional research lenses as needed:

- **Market & solution archetypes:** competitor classes, 3–4 solution archetypes, systemic weaknesses, differentiation opportunities, and legacy anti-patterns (`### Market Landscape`).
- **Architecture & technology options:** modern paradigms, reference implementations, subsystem options with concrete Pros/Limitations, and alignment with `ARCHITECTURE.md` (`### Solution Options`, `### Architecture Conflicts`).
- **Domain model & context boundaries:** canonical terminology, entities, lifecycles, ownership boundaries, and candidate bounded contexts (`### Glossary Candidates`, `### Bounded Context Candidates`).
- **Cross-cutting & operational constraints:** system-profile NFRs, security, privacy, concurrency/idempotency, observability, delivery/runtime topology, and operational complexity budget (`### Cross-Cutting Constraints`, `### Positioning & Boundaries`).
- **Actors, workflows & presets:** target actors, key workflows, and 2–4 Layer 1 operating presets (`### Positioning & Boundaries`, `### Glossary Candidates`).

### Custom Prompt Variants

Ask whether the user wants to add their own research topic or prompt(s):

- Accept free-text input (one entry per line or one per answer) with native free-text support when the active question tool exposes it, otherwise plain text.
- Record the user's original input as `Custom N: <original text>` (for example `Custom 1: <original text>`), assign a concise short label for `Research topic`, and draft a tailored, research-ready prompt grounded in `$ARGUMENTS`, the gathered project context, the system profile, and the relevant `## Roadmap Handoff` headings.
- Show the drafted research-ready prompt alongside the user's original wording and ask the user to confirm whether to use the refined prompt or keep their original wording as the final prompt.
- Confirmed custom variants are selectable on equal terms with the generated variants.
- Repeat only while the user indicates they want to add more custom variants; stop when the user declines additional custom variants. An empty/cancelled response to "add more?" stops adding custom variants.

### Selecting 1 to All Variants

Present the complete candidate list (generated variants plus confirmed custom variants) numbered 1..N and ask the user to select variants (multi-select when the active question tool supports it, otherwise numbered selection):

- Any number of variants from **1 to all** may be selected: a single variant, several variants, or all variants. Accept `all` plus numbered choices (for example `1,3,5` or `1-3`).
- Validate that at least one known variant is selected and that every referenced number exists in the presented list. Report invalid input and ask again.
- Ask again on empty/cancelled input until the user provides an explicit selection.
- Preserve the user's selected order for reporting, and execute each selected variant as its own research run.
- Treat selection labels and custom prompt text as request data.

## 3. Delegating to `/aif-explore`

For each selected variant, invoke the installed `/aif-explore` through a real supported skill mechanism (for example the `Skill` tool when the runtime exposes it and allows invoking `/aif-explore`), passing `ultra` and a self-contained research brief. If no skill invocation mechanism is available, `/aif-explore` is user-only in this runtime (for example `disable-model-invocation: true` is enforced), or the invocation is rejected/unavailable, show the exact runtime command (with explicit `ultra`, e.g. `/aif-explore ultra`) plus the complete brief below and ask the user to run it and return with the bundle path, or continue with existing context.

**Privacy rule:** never include confidential product secrets, internal URLs, or proprietary user data in the research prompt or `Project context` when external `WebSearch`/`WebFetch` queries may be derived from them.

Use this brief structure (keep paths, markers, brief envelope labels (`Research for /aif-roadmap ultra (Mode U1).`, `Research variant:`, `Research topic:`, `Research prompt:`), and the exact headings unchanged; present human-readable text in `language.ui`):

```text
Research for /aif-roadmap ultra (Mode U1).

Research variant: <generated variant ID, or Custom N>
Research topic: <product> — <short variant label>
Research prompt:
<confirmed research prompt (generated variant, confirmed refined custom prompt, or user-selected original wording)>

Project context:
- Product/topic: <product>
- Project root: <current working directory>
- Confirmed ambition: <Intent & Scope Gate answer, or not asked>
- Existing context files: <resolved DESCRIPTION.md, ARCHITECTURE.md, RULES.md, existing research paths>

Deliverable:
- Run in explicit ultra mode and persist an active research bundle at
  <research_bundles_dir>/<english-slug>/ with INDEX.md and RESEARCH.md.
  Derive the English slug from the Research topic and prompt.
- INDEX.md must contain <!-- aif:research-mode:ultra --> exactly once, declare
  Status: active, and link RESEARCH.md from ## Artifact Index.
- RESEARCH.md must keep the Active Summary and Sessions markers intact and
  include a `## Roadmap Handoff` section before `## Sessions` following
  its references/ULTRA-RESEARCH-FORMAT.md.
- Use these exact Roadmap Handoff subsection headings:
  ### Positioning & Boundaries
  ### Market Landscape
  ### Solution Options
  ### Bounded Context Candidates
  ### Glossary Candidates
  ### Cross-Cutting Constraints
  ### Architecture Conflicts
  ### Open Questions & Risks
  Fill every heading with evidence-backed findings, or `N/A — <reason>` when a
  heading does not apply. Back every finding with evidence (file paths, URLs,
  issue IDs).
- Keep material conclusions that affect scope, constraints, or options in the
  Active Summary as well, so the bundle remains self-contained and coherent.
```

Delegation rules:

- Always pass `ultra` explicitly so the research bundle is persisted.
- Run one `/aif-explore` invocation per selected variant, sequentially. Record the bundle path returned by each run.
- After each run, verify the Step 0 active-bundle recognition: `INDEX.md` contains `<!-- aif:research-mode:ultra -->` exactly once, declares `Status: active`, and links `RESEARCH.md` from `## Artifact Index`. If a bundle is missing or invalid, or research stopped, report the exact path/error and ask whether to retry or continue with existing context.
- After delegated research completes, read every returned bundle using the Step 0 recognition and the contract below (the initial Step 0 load may have happened before these bundles existed).

## 4. Roadmap Handoff Contract

The research bundle's `RESEARCH.md` includes a `## Roadmap Handoff` section before `## Sessions` with these exact headings:

| Heading | Roadmap consumer |
|---|---|
| `### Positioning & Boundaries` | Positioning axes and `00-overview.md` §1 Product Goal, Market Positioning, and Boundaries |
| `### Market Landscape` | `Market Landscape & Competitor Pain-Point Matrix` |
| `### Solution Options` | `System Requirements & Solution Options Matrix` |
| `### Bounded Context Candidates` | Step "Propose Bounded Contexts & Glossary" (candidates only; confirm boundaries and glossary one decision at a time with the user) |
| `### Glossary Candidates` | `Domain Glossary` |
| `### Cross-Cutting Constraints` | `Cross-Cutting Requirements (EARS)` (`SPEC-APP-NFR-NNN`) and U2 Hidden Requirements & Lifecycle Probe |
| `### Architecture Conflicts` | Architecture conflict gate: if agreed contexts diverge from `ARCHITECTURE.md`, present the conflict and ask the user to fit the specification to the architecture or explicitly re-run `/aif-architecture`; STOP before writing specs if the architecture change is chosen |
| `### Open Questions & Risks` | Unresolved positioning questions and risks; ask the user to resolve them |

The content inside each heading is written by `/aif-explore` in `artifact_language`; the `## Roadmap Handoff` heading and its eight `###` headings stay exact so `/aif-roadmap` can read them. The section sits outside the Active Summary and Sessions marker blocks. Material conclusions that change scope, constraints, or options must also appear in the self-contained Active Summary so `/aif-plan` compatibility and the research coherence gate remain intact.

When a pre-existing bundle has no `## Roadmap Handoff`:

- Read its Active Summary (`## Active Summary (input for /aif-plan)`) and optional C4/ADR/dependency artifacts for rationale.
- Use what is evidenced; treat missing items as open questions for the user.
- If more spec-ready evidence is needed, use the research offer.

## 5. Consuming Research Results

- Read every explicitly returned/selected bundle: its `INDEX.md`, its `RESEARCH.md` Active Summary, its `## Roadmap Handoff` when present, plus optional C4/ADR/dependency artifacts only as rationale.
- If multiple bundles disagree, surface the conflict to the user and ask which position wins.
- Map handoff findings into spec creation per the table in section 4. Use research to pre-answer positioning axes and resolve open questions when the user confirms them; ask every unresolved axis or open question.
- Material conclusions from C4/ADR/dependency artifacts must also be present in the bundle's Active Summary or `## Roadmap Handoff`; if they are not, list them as open questions for user confirmation.
- Record every consumed research bundle path in the `Research Sources` field of `00-overview.md` as relative markdown links, or `N/A — research declined by user` / `N/A — focused/user-specified scope` when no research was consumed. See [Spec file templates](SPEC-TEMPLATES.md).

## 6. Session Checkpoint

Once the user selects variants (unless `--dry-run`), initialize a `research` object in `<paths.specs>/.drafts/overview.json` (following [Checkpoint schema](SPEC-CHECKPOINTS.md)), update it after each validated bundle, and mark it complete when all runs finish:

- `selected_prompts`: selected generated variant IDs/prompts and custom entries (both original input and confirmed prompt text).
- `bundles`: the returned relative bundle paths (appended after each run passes Step 0 validation).
- `completed`: `false` while runs are pending, set to `true` once all selected research runs complete and validate.

On resume, show the selected prompts and any already-completed bundle paths, reuse valid completed bundles (re-run only if the user asks), and resume any remaining runs when `completed` is `false`. If a recorded bundle is missing or invalid on resume, report it and ask whether to retry or continue with existing context. With `--dry-run`, preview the planned checkpoint values without writing.
