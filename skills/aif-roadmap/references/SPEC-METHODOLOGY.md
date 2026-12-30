# Domain-Driven Specification Methodology

Use this methodology in `/aif-roadmap ultra init` and `/aif-roadmap ultra context <slug>`.
The goal is to eliminate guesswork for downstream planning and autonomous execution without requiring deep domain-engineering expertise from the user.

## Communication Principles

- **Plain language first:** Explain every domain or technical concept (idempotency, soft delete, optimistic locking, cursor pagination, event port) in plain terms tied to concrete business consequences before asking the user to decide.
- **One decision at a time:** Follow the Runtime-aware questions contract. Never dump a 20-question form on the user.
- **Surface trade-offs explicitly:** Every option must state what the user gains, what it limits, and how it affects other contexts.
- **Never guess product behavior:** If the user is unsure, propose a concrete safe default with its consequences and get explicit confirmation.

## 0. Pre-Spec Discovery, Benchmarking, and Anti-Anchoring Protocol

Never jump directly from a brief prompt or early setup drafts into decomposing bounded contexts:

1. **Separate Facts from Setup Hypotheses:** `DESCRIPTION.md` captures only an initial brief, and `ARCHITECTURE.md` (often generated during `/aif` setup before product discovery) frequently contains speculative example folders or starter-template assumptions. Audit what actually exists:
   - **Verified facts:** real domain models, workflows, and constraints already implemented in code or confirmed by the user.
   - **Unverified hypotheses:** example directory trees in `ARCHITECTURE.md`, framework boilerplate, and high-level guesses in `DESCRIPTION.md`.
   Never promote unverified example folders into product bounded contexts. The declared pattern, variant, module boundaries, and dependency rules remain authoritative: if confirmed positioning cannot fit them, surface the conflict and ask the user to either constrain the specification or explicitly re-run `/aif-architecture`; never rewrite architecture from the roadmap skill.
2. **Intent & Ambition Disambiguation (Before Benchmarking):**
   - Whenever the user's prompt is broad, multi-interpretable, or references a famous incumbent (e.g., *"a competitor to WordPress"*), ask **1 focused clarifying question first** before running deep market research along the wrong axis:
     - **Modern-stack replacement:** preserve the incumbent's deployment/UX ergonomics (e.g., easy self-hosting, low friction) on a cleaner modern stack;
     - **Category-wide next-gen platform:** compete against multiple classes of tools in the category (e.g., traditional monoliths + headless + composable/distributed platforms);
     - **Vertical / niche solution:** optimize deeply for one specific workflow or industry.
3. **Research Completeness Offer & Delegated Research:** After intent disambiguation, ask the user whether research is needed for completeness before designing contexts (show any existing topic-matching research as context). On acceptance, generate 3–5 tailored research prompt variants from `$ARGUMENTS`, the Evidence & Hypothesis Audit, the Intent & Scope Gate answer, and the system profile, plus allow user-supplied custom prompts (draft a research-ready refinement aligned with the project context and confirm with the user whether to run the refined prompt or keep their original wording), and let the user select **1 to all** variants. Delegate each selected variant to installed `/aif-explore ultra` through a real supported skill mechanism, then validate and read each returned bundle's Active Summary and `## Roadmap Handoff`. If the user declines, use local evidence and existing research, record any consumed Step 0 bundle links in `Research Sources` (or `N/A — research declined by user` when no research bundle was consumed), and perform structured comparative analysis offline when needed. Surface conflicting bundles to the user and ask which position wins.
4. **Adaptive Domain Benchmarking & Anti-Anchoring Analysis:**
   - **Full Benchmarking (broad/greenfield or analog-anchored products):** Use evidence from delegated or existing active research bundles (`## Roadmap Handoff` and Active Summary) or offline structured comparison when research was declined or unavailable. Evaluate the **problem space independently** of any single legacy incumbent. Compare **3–4 distinct architectural/product archetypes** and competitor classes relevant to the clarified intent in a **Market Landscape & Pain-Point Matrix**, then synthesize a **System Requirements & Solution Options Matrix** (2–3 options with concrete **Pros** and **Limitations**).
   - **Fast-Track Discovery (focused/internal/pre-researched scope):** When the user supplies detailed functional requirements, existing or delegated research already resolved system options, or the project is a focused internal tool / CLI / library without competitive positioning, skip the 3–4 archetype market matrix (record `N/A — focused/user-specified scope` in `00-overview.md`), confirm only unresolved constraints and technical options, and move directly to bounded contexts and glossary.
5. **Clarify Positioning Axes & Operational Feasibility Before Context Design:** Resolve only positioning axes not already settled by `$ARGUMENTS` or confirmed research via `Runtime-aware questions` (batch independent axes only when the exposed question tool supports it):
   - **Audience & Differentiator:** primary user persona and which competitor pain points from the benchmark matrix become core product advantages;
   - **Delivery & Ownership Model:** how the software is packaged and operated (one-click self-hosted vs. managed multi-tenant Cloud SaaS vs. hybrid);
   - **Deployment & Scaling Topology:** how the runtime scales (modular monolith vs. API + async workers vs. microservices / edge-distributed);
   - **Core & Extensibility Boundary:** how customization, integrations, or third-party extensions work safely without corrupting core invariants;
   - **Data, Scale & Operational Complexity Budget:** tenancy model, consistency/latency needs, localization, team size, DevOps capacity, and acceptable onboarding friction.
   - **Feasibility Check:** If the requested topology contradicts the delivery model or ops budget (e.g., full microservices + zero-DevOps shared-hosting install), stop and highlight the conflict explicitly, offering pragmatic middle-ground options (such as a modular monolith with clean async ports and extractable workers).

## 1. Domain Decomposition & Glossary (`init`)

1. **Identify Bounded Contexts:** Derive subsystems strictly from the **confirmed positioning, chosen paradigm, and verified domain responsibilities** (for example: `identity`, `core-catalog`, `workflow-engine`, `billing`, `extensibility`, `audit`), rather than copying an analog's legacy structure or technical layers (`controllers`, `database`). Split by business responsibility and owned data.
2. **Define Context Boundaries:** For each context, state:
   - What entities and business rules it **owns**;
   - What it explicitly **does not own** (delegated to sibling contexts);
   - Which external actors or systems interact with it.
3. **Build the Unified Glossary (`00-overview.md`):**
   - Every ambiguous term (e.g., "Order", "Draft", "Customer", "Workspace", "Active") gets one canonical name, one crisp definition, one owning context, and a list of forbidden synonyms so plans and code never drift into naming ambiguity.

## 2. Three-Layer Breakdown Per Context (`context <slug>`)

Allocate new context filenames via `roadmap.mjs context allocate <paths.specs> <slug>`: `<NN>` is the next unused zero-padded sequence number (never reuse numbers of `superseded` files), slugs must match lowercase `[a-z0-9-]` with case-insensitive uniqueness across filenames and `id: spec-<slug>`, and context codes must be uppercase ASCII (`[A-Z][A-Z0-9]*`). Both `app` and `APP` are reserved for global requirements (`SPEC-APP-*`). Context codes must also be unique across specs: the allocator derives a code from the slug (or an explicit `--context-code`) and fails on collision with a code already used by an existing spec's `SPEC-<CTX>-*` IDs — resolve by choosing a different slug or passing a distinct explicit code.

Walk through each context in three explicit layers:

### Layer 1: Work Model and Presets (Business Modes)
Present 2–4 coherent operating presets ordered from simplest to most feature-rich:
- **Basic / Minimal preset:** smallest viable operating model (e.g., single-tenant, single currency, email/password only).
- **Standard preset:** typical production operating model (e.g., multi-role, verification, audit trail).
- **Advanced / Enterprise preset:** strict compliance or multi-org workflows (e.g., approval chains, quotas, SSO).

Record the chosen preset and any explicit per-dimension overrides.

### Layer 2: Core Functionality (Mandatory Components)
Identify the non-negotiable components required for the context to work at all. For each core component:
1. Present 2–3 realistic implementation approaches.
2. List **Pros**, **Constraints/Limitations**, and **Domino Effect** on other contexts.
   - Example domino effect: Choosing "immutable order snapshots at checkout" in `orders` requires `catalog` to preserve historical SKU prices/names (or store snapshots in `orders`) and affects `billing` refunds.
3. Record the agreed decision and propagate domino impacts into `00-overview.md` and affected sibling contexts.

### Layer 3: Extensible Functionality (Scope Triage)
Enumerate secondary, growth, or edge capabilities for the context and classify **every** item into exactly one of four statuses:

| Status Tag | Meaning | Planning / Implementation Rule |
|---|---|---|
| `[MVP]` | Active scope for the current delivery wave (initial release or promoted wave) | Must have EARS requirements and ACs; scheduled into `ROADMAP.md` milestones (`Target Milestone` tracks the release/wave) by `/aif-roadmap` and executed via `/aif-plan`. |
| `[Backlog + extension point]` | Deferred feature, but MVP must reserve a clean seam | **Must** specify the exact MVP extension contract (e.g., interface/port name, domain event, nullable DB column, reserved enum value, config hook) so future work does not require breaking rewrites. |
| `[Backlog]` | Deferred feature with no MVP work | Explicitly excluded from MVP tasks; no stubs or speculative abstractions allowed in MVP code. |
| `[Out of Scope]` | Explicitly forbidden/excluded from the project boundaries | Downstream `/aif-plan`, `/aif-implement`, `/aif-verify`, and `/aif-review` MUST reject attempts to implement it as scope creep. |

## 3. Cross-Context Contradiction Check

Before finalizing `00-overview.md` or any `<NN>-<context>.md`, explicitly verify:
1. **Authority & Ownership:** No two contexts claim write ownership of the same entity or state transition.
2. **Lifecycle Alignment:** If Context A archives or deletes Entity X, Context B (which references X) defines matching behavior (snapshot copy, cascade, restrict, or tombstone).
3. **Preset Consistency:** Choices in Layer 2/3 do not contradict the Layer 1 preset or Cross-Cutting NFRs (e.g., choosing anonymous checkout while NFR requires strict per-user audit attribution).
4. **Extension Seam Integrity:** Every `[Backlog + extension point]` names a real boundary compatible with `ARCHITECTURE.md`.

Resolve any contradiction with the user before setting `status: accepted`.
