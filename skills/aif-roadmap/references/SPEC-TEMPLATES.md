# Specification File Templates

Use these canonical templates when creating `00-overview.md` and `<NN>-<context>.md` in `paths.specs`.
Adapt human-readable headings, table captions, and prose to `language.artifacts` and `language.technical_terms`.
**Keep exact compatibility tokens unchanged:**
- `<!-- aif:spec-mode:modular -->`
- Section anchors (`<!-- aif:section:contexts-map -->`, `<!-- aif:section:scope-register -->`, `<!-- aif:section:changelog -->`, `<!-- aif:section:extensions -->`, `<!-- aif:section:acceptance-criteria -->`, `<!-- aif:section:open-questions -->`, `<!-- aif:section:references -->`)
- YAML frontmatter keys (`id`, `type`, `status`, `owners`, `version`, `updated`, `depends_on`, `affects`, `supersedes`, `overrides`)
- Requirement/AC IDs (`SPEC-*`)
- Anchor table column order (CLI reads localized headers positionally): Master Scope Register — 7 columns, Layer 3 — 6 columns, Acceptance Criteria — 5 columns; Bounded Contexts Map starts with `#`, `Context ID`, `Spec File`
- Status tags (`[MVP]`, `[Backlog + extension point]`, `[Backlog]`, `[Out of Scope]`)
- EARS keywords (`THE SYSTEM SHALL`, `WHEN`, `IF`, `THEN`, `WHILE`, `WHERE`) and `Given` / `When` / `Then`

> **Artifact graph (`ai-factory audit-artifacts`):** Spec files carry `type: spec` frontmatter (`id`, `depends_on`, `affects`). Once context files `<NN>-<slug>.md` with `id: spec-<slug>` exist, list them in `00-overview.md`'s `affects:` field (as synced by `/aif-roadmap ultra context`) so `00-overview.md` has explicit outgoing links; leave `affects: []` for plan/doc targets unless those artifacts also carry frontmatter `id:` values (standard plan templates omit YAML frontmatter by default, and unknown target IDs fail `audit-artifacts`). If you run `audit-artifacts --strict`, add `implements:` / `documents:` frontmatter on linked plans or docs to clear unreferenced-spec warnings.

---

## 1. Template: `<paths.specs>/00-overview.md`

```markdown
---
id: spec-overview
type: spec
status: draft
owners: [product]
version: 1.0.0
updated: YYYY-MM-DD
affects: []
---
<!-- aif:spec-mode:modular -->

# Technical Specification Overview: [Project Name]

## 1. Product Goal, Market Positioning, and Boundaries
- **Goal:** [Concise statement of what the system solves]
- **Product Ambition:** [Modern replacement of incumbent / Category-wide next-gen platform / Vertical niche]
- **Target Actors:** [Roles / user groups / external systems]
- **Delivery & Tenancy Model:** [Self-hosted single-tenant / Managed multi-tenant SaaS / Hybrid]
- **Scaling Topology & Ops Feasibility:** [Modular monolith / API + workers / Microservices or Edge; confirmed fit with team & ops budget]
- **Chosen Paradigm & Positioning:** [Selected architectural/product paradigm and primary differentiator vs incumbents]
- **Rejected Legacy Patterns:** [Specific anti-patterns from named competitors/legacy systems explicitly avoided]
- **Architecture Alignment Note:** [Matches `ARCHITECTURE.md` / Suggests updating `/aif-architecture` for updated contexts]
- **Early Security Gate Trigger:** [Yes/No — contexts with user input, UI, uploads, or auth requiring `/aif-security-checklist` on first delivery milestones]
- **Research Sources:** [Relative markdown links to consumed `/aif-explore` research bundles, or `N/A — research declined by user` / `N/A — focused/user-specified scope`]

### Market Landscape & Competitor Pain-Point Matrix
<!-- For internal tools, CLIs, or user-supplied specs where competitive analysis does not apply, record "N/A — focused/user-specified scope". -->
| Class / Analog | Strengths | Systemic Weaknesses | Our Stance (Adopt / Reject / Differentiate) |
|---|---|---|---|
| [Incumbent / Archetype] | [What works well] | [Structural pain points] | [What we keep, avoid, or beat] |

### System Requirements & Solution Options Matrix
| System Requirement / Subsystem | Options Considered | Pros & Limitations | Selected Approach |
|---|---|---|---|
| [Key capability, e.g. Content Model / Extensibility / Scaling] | [Opt A vs Opt B vs Opt C] | [Concrete trade-offs] | [Chosen option + rationale] |

## 2. Domain Glossary
| Term | Definition (Plain Language) | Owning Context | Forbidden Synonyms |
|---|---|---|---|
| [Term] | [Clear definition] | [context-slug] | [synonyms to avoid] |

## 3. Bounded Contexts Map
<!-- aif:section:contexts-map -->
<!-- APP is reserved for global requirements and must not appear as a bounded context. -->
| # | Context ID | Spec File | Responsibility | Chosen Preset (Layer 1) | Status |
|---|---|---|---|---|---|
| 01 | `CTX` | [01-ctx.md](01-ctx.md) | [Core responsibility] | [Preset name] | `draft` |

## 4. Cross-Context Interactions & Domino Effects
| Source Context / Decision | Affected Context | Domino Impact & Required Contract |
|---|---|---|
| [01-ctx: Core choice] | [02-other] | [What must be stored/exposed/preserved] |

## 5. Master Scope Register
<!-- aif:section:scope-register -->
<!-- `[MVP]` marks items scheduled in the active delivery wave (initial release or promoted wave); distinguish waves via `Target Milestone`. -->
| Cap ID | Context | Item | Status | Linked Reqs | Extension Contract (if `[Backlog + extension point]`) | Target Milestone |
|---|---|---|---|---|---|---|
| `SPEC-<CTX>-CAP-001` | `CTX` | [Capability] | `[MVP]` | `SPEC-<CTX>-REQ-001, SPEC-<CTX>-INV-001, SPEC-<CTX>-NFR-001, SPEC-<CTX>-AC-001` | `—` | [Milestone or TBD] |
| `SPEC-<CTX>-CAP-002` | `CTX` | [Deferred hook] | `[Backlog + extension point]` | `SPEC-<CTX>-EXT-001, SPEC-<CTX>-AC-004` | `AuthPort` | `Backlog` |
| `SPEC-<CTX>-CAP-003` | `CTX` | [Deferred item] | `[Backlog]` | `—` | `—` | `Backlog` |
| `SPEC-<CTX>-CAP-004` | `CTX` | [Excluded item] | `[Out of Scope]` | `—` | `—` | `Excluded` |

## 6. Cross-Cutting Requirements (EARS)
<!-- Global requirements use the APP (whole application) context: SPEC-APP-<KIND>-NNN.
     NFR is the baseline kind. Every context follows them unless its own spec overrides them. -->
- `SPEC-APP-NFR-001` [MVP]: [Auth/session/ownership rule]
- `SPEC-APP-NFR-002` [MVP]: [Input validation, secret/PII redaction, client-safe errors]
- `SPEC-APP-NFR-003` [MVP]: [Rate limiting & abuse protection]
- `SPEC-APP-NFR-004` [MVP]: THE SYSTEM SHALL paginate all list/search endpoints and UI tables with default limit `<N>`, hard maximum `<M>`, and deterministic sorting.
- `SPEC-APP-NFR-005` [MVP]: [Default deletion/archiving/snapshot policy]
- `SPEC-APP-NFR-006` [MVP]: [Concurrency/idempotency policy]
- `SPEC-APP-NFR-007` [MVP]: [Structured logging & audit trail]

## 7. Cross-Cutting Acceptance Criteria (Given / When / Then)
<!-- The APP context owns ACs for its global requirements, exactly like any other context. -->
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| `SPEC-APP-AC-001` | `SPEC-APP-NFR-001, SPEC-APP-NFR-002` | `Security` | **Given** a request without a session **When** it reaches any context **Then** it is rejected and secrets are redacted | `integration` |
| `SPEC-APP-AC-002` | `SPEC-APP-NFR-003, SPEC-APP-NFR-006` | `Concurrency` | **Given** repeated concurrent calls **When** the rate limit is exceeded **Then** the response is an idempotent `429` | `integration` |
| `SPEC-APP-AC-003` | `SPEC-APP-NFR-004, SPEC-APP-NFR-005, SPEC-APP-NFR-007` | `Boundary` | **Given** a list endpoint **When** no limit is supplied **Then** the default limit applies and deletion/audit follow policy | `e2e` |

## 8. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes | Affected Downstream Artifacts |
|---|---|---|---|---|
| 1.0.0 | YYYY-MM-DD | `/aif-roadmap ultra init` | Initial overview, NFR baseline, and `ROADMAP.md` sequence | `—` |
```

---

## 2. Template: `<paths.specs>/<NN>-<context-slug>.md`

```markdown
---
id: spec-<context-slug>
type: spec
status: draft
owners: [product]
version: 1.0.0
updated: YYYY-MM-DD
depends_on: [spec-overview]
affects: []
overrides: []
---
<!-- aif:spec-mode:modular -->

# Context Specification: [Context Name] (`<CTX>`)

## 1. Purpose and Boundaries
- **Owns:** [Entities, workflows, and invariants owned by this context]
- **Does NOT Own:** [Responsibilities explicitly delegated to sibling contexts]
- **Glossary Anchors:** [Key terms from 00-overview.md]

## 2. Layer 1 — Work Model and Presets
- **Evaluated Presets:**
  1. [Basic preset — description]
  2. [Standard preset — description]
  3. [Advanced preset — description]
- **Selected Preset:** [Chosen preset + rationale]

## 3. Layer 2 — Core Functionality & Domino Effects
| Component | Options Considered | Pros / Limitations | Chosen Option | Domino Effect on Other Contexts |
|---|---|---|---|---|
| [Core item] | [Opt A vs Opt B] | [Trade-offs] | [Opt A] | [Impact or none] |

## 4. Layer 3 — Extensions & Scope Triage
<!-- aif:section:extensions -->
| Cap ID | Capability | Status | Linked Reqs | Extension Point Contract (if applicable) | Rationale |
|---|---|---|---|---|---|
| `SPEC-<CTX>-CAP-001` | [Feature] | `[MVP]` | `SPEC-<CTX>-REQ-001, SPEC-<CTX>-INV-001, SPEC-<CTX>-NFR-001, SPEC-<CTX>-AC-001` | `—` | [Why MVP] |
| `SPEC-<CTX>-CAP-002` | [Feature] | `[Backlog + extension point]` | `SPEC-<CTX>-EXT-001, SPEC-<CTX>-AC-004` | `AuthPort` | [Why seam reserved] |
| `SPEC-<CTX>-CAP-003` | [Feature] | `[Backlog]` | `—` | `—` | [Deferred without seam] |
| `SPEC-<CTX>-CAP-004` | [Feature] | `[Out of Scope]` | `—` | `—` | [Explicitly excluded] |

## 5. Entity Lifecycles (State Machines)
### [Entity Name]
- **States:** `Draft`, `Active`, `Archived` (example)
- **Allowed Transitions:**
  | From | To | Trigger | Guard / Precondition | Side Effects & Snapshot Rules |
  |---|---|---|---|---|
  | `Draft` | `Active` | [Action] | [Condition] | [Persisted changes / events] |
- **Forbidden Transitions:**
  - `Archived → Active`: MUST fail with `[ERROR_CODE]` (`HTTP 409`).
- **Deletion, Archiving & Concurrency Policy:** [Soft/hard delete, cascade/restrict, optimistic lock / idempotency]

## 6. Behavioral Requirements (EARS)
- `SPEC-<CTX>-REQ-001` [MVP]: WHEN [trigger], THE SYSTEM SHALL [response].
- `SPEC-<CTX>-INV-001` [MVP]: THE SYSTEM SHALL [invariant].
- `SPEC-<CTX>-NFR-001` [MVP]: [Context-specific pagination/limits/security rule].
- `SPEC-<CTX>-EXT-001` [Backlog + extension point]: THE SYSTEM SHALL expose `AuthPort` without active implementation in MVP.

## 7. Acceptance Criteria (`Given / When / Then`)
<!-- aif:section:acceptance-criteria -->
| AC ID | Linked Req(s) | Category | Given / When / Then | Verification Method |
|---|---|---|---|---|
| `SPEC-<CTX>-AC-001` | `SPEC-<CTX>-REQ-001` | `Positive` | **Given** ... **When** ... **Then** ... | `integration` |
| `SPEC-<CTX>-AC-002` | `SPEC-<CTX>-INV-001` | `Negative` | **Given** ... **When** ... **Then** ... | `unit` |
| `SPEC-<CTX>-AC-003` | `SPEC-<CTX>-NFR-001` | `Boundary` | **Given** ... **When** ... **Then** ... | `integration` |
| `SPEC-<CTX>-AC-004` | `SPEC-<CTX>-EXT-001` | `Extension-Contract` | **Given** ... **When** ... **Then** ... | `unit` |

## 8. Open Questions / Blockers
<!-- aif:section:open-questions -->
- [None, or explicit unresolved items blocking `status: accepted`]

## 9. Spec Changelog
<!-- aif:section:changelog -->
| Version | Date | Author / Session | Summary of Changes |
|---|---|---|---|
| 1.0.0 | YYYY-MM-DD | `/aif-roadmap ultra init` | Initial context specification |
```

---

## 3. Template: `paths.roadmap` (`ROADMAP.md` in Ultra Mode)

Use the canonical template and authoring/preservation rules in [ROADMAP-FORMAT.md](ROADMAP-FORMAT.md). Ultra mode specifics:
- Append ``(Specs: `SPEC-<CTX>-CAP-001`, `SPEC-<CTX>-EXT-001`)`` to every milestone.
- Order `- [ ]` milestones from `[MVP]` capabilities, cross-context domino dependencies, `[Backlog + extension point]` seams, and early `/aif-security-checklist` notes.
- Read existing `paths.roadmap` first; preserve all `[x]` checkboxes and `## Completed` rows.
- Never place `[Out of Scope]` or unpromoted `[Backlog]` items into active `- [ ]` milestones.

