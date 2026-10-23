# SLR artifacts A1–A10

**Scope.** A1–A10 are this application's artifact framework for presenting a systematic review. They are not an official SLR standard. A3 uses this project's **AIF-inspired application profile**; it is not an official AIF serialization, and interoperability with any AIF tool (OVA, AIFdb, …) has **not** been verified. Exchanging graphs with such a tool needs an explicit, tested mapping.

Code: `src/modules/slr-artifacts/`. Routes: `/api/projects/:projectId/synthesis/artifacts`. Tests: `tests/slr-artifacts.*.test.ts`.

## Invariants

- Every artifact is generated from **one corpus** built from stored data. No artifact re-extracts or restates a fact differently; artifacts refer to corpus records by id.
- Nothing is invented. Values are the completed extraction consensus, quotes and locations are the reviewers' stored evidence, citations are the stored paper metadata. Missing data stays missing (`null`, empty arrays, `is_not_reported`) and data that cannot be interpreted is listed in `corpus.issues`.
- Source text is kept apart from interpretation: `quote` / `source_quote` are verbatim paper text; `value_text` is the reviewers' extracted value; theme summaries are marked `researcher`; model output is marked `model`; agenda questions are marked `origin: template`.
- No artifact rates certainty automatically. A3 never carries quality or certainty ratings; it links to A4.
- A3 graphs are validated but never repaired. An invalid graph is stored with its provenance and marked invalid; it cannot be approved.

## Data flow

```text
Firestore (included papers, consensus, reviewer evidence, QA, themes + theme evidence, protocol)
  -> buildArtifactCorpus()            slr-artifacts.corpus.ts      (pure)
  -> generateArtifactBundle()         slr-artifacts.generate.ts    (pure, A3 model call injected)
       A3 (rules or AI) -> A1, A2, A4, A5, A6, A8 -> A7 (A3, A4) -> A9 (A1, A4, A7, A8) -> A10 (all)
  -> SlrArtifactsService.generateRun() stores corpus + A1-A10 as one run
```

| File | Purpose |
| --- | --- |
| `slr-artifacts.types.ts` | Shared models: ids, corpus, envelope, A1–A10 output models |
| `slr-artifacts.corpus.ts` | Builds the corpus from raw stored data |
| `slr-artifacts.field-roles.ts` | Maps template fields to synthesis roles |
| `slr-artifacts.dimensions.ts` | Classification dimensions shared by A2 and A8 |
| `schemas/a3-aif-profile.v1.schema.json` | Versioned A3 JSON Schema (Draft 2020-12) |
| `slr-artifacts.a3.validation.ts` | Layer A (JSON Schema, ajv) and Layer B (semantic) validation |
| `slr-artifacts.a3.builder.ts` | Rule-based A3 builder |
| `slr-artifacts.a3.ai.ts` | Model-based A3 generator (Gemini, same provider settings as extraction AI) |
| `slr-artifacts.generators.ts` | A1, A2, A4, A5, A6, A8 |
| `slr-artifacts.analysis.ts` | A7, A9 |
| `slr-artifacts.traceability.ts` | A10 |
| `slr-artifacts.service.ts` / `.routes.ts` / `.schemas.ts` | Firestore I/O, HTTP API, request validation |

## Shared ids and provenance

| Id | Value | Source |
| --- | --- | --- |
| `study_id` | the included paper id | `projects/{p}/papers/{paperId}` |
| `document_id` | full-text Markdown asset id | evidence `sourceAssetId` (= `paper.metadataFile.publicId`) |
| `finding_id` | `F:{paperId}:{fieldId}`; matrix cells `F:{paperId}:{fieldId}:{columnId}:{row or -}` | one completed consensus value |
| `evidence_id` | `E:` + 20 hex of SHA-256(paper, field, asset, revision, offsets, quote) | one reviewer evidence quote; identical quotes of both reviewers merge |
| `claim_id` | the synthesis theme id | `projects/{p}/synthesisThemes/{themeId}` |
| `item_id` | the theme evidence document id | `projects/{p}/synthesisThemes/{themeId}/evidence/{evidenceId}` |
| `artifact_id` | `{runId}-{A1..A10}` | one generation run |

`source_location` is `{ page, section, paragraph, table_or_figure, char_start?, char_end? }`, copied from evidence (`pdfPage`, `section`, `paragraph`, offsets). `paragraph` is the **0-based** index of the GROBID Markdown coordinate map, exactly as stored; it is not converted. Evidence never records a table or figure, so `table_or_figure` is always `null` in generated data.

A "finding" in the corpus is any extracted consensus value; its `role` says whether it is a result (`finding`, `conclusion`) or a study attribute (`outcome`, `population_context`, …).

## Corpus (`slr-artifact-corpus-v2`)

```jsonc
{
  "corpus_version": "slr-artifact-corpus-v2",
  "project_id": "…", "corpus_hash": "sha256 of the content (not of built_at)", "built_at": "ISO",
  "research_questions": [{ "rq_id", "code", "question" }],
  "picoc": { "population": [], "intervention": [], "comparison": [], "outcome": [], "context": [] },
  "studies": [{ "study_id", "title", "authors", "year", "doi", "venue", "keywords",
                "extraction": { "status": "COMPLETED|NOT_COMPLETED", "template_id", "template_version", "consensus_version", "completed_at" },
                "document_ids": [] }],
  "documents": [{ "document_id", "study_id", "kind": "fulltext_markdown", "source_revisions", "source_hashes" }],
  "findings": [{ "finding_id", "study_id", "field_id", "field_name", "section_name", "role", "role_source",
                 "value_text", "values", "option_ids", "is_not_reported", "matrix", "evidence_ids" }],
  "evidence": [{ "evidence_id", "study_id", "field_id", "finding_ids", "document_id", "source_revision", "source_hash",
                 "source_location", "quote", "quote_hash", "quote_hash_verified", "reviewer_ids", "consensus_value_match" }],
  "claims": [{ "claim_id", "origin": "researcher_theme", "title", "description", "research_question_id",
               "items": [{ "item_id", "extracted_data_value_id", "link_status": "resolved|resolved_not_reported|unresolved",
                           "unresolved_reason": "missing_value_id|ambiguous_id|study_not_included|extraction_not_completed|matrix_not_citable|value_missing|unknown_reference|null",
                           "finding_id", "study_id", "value_drift": "unchanged|changed|unknown", "notes",
                           "cited_snapshot": { "paper_id", "paper_title", "field_id", "field_name", "display_value", "string_value", "numeric_value", "boolean_value", "option_id" },
                           "created_by", "created_at" }] }],
  "quality": [{ "study_id", "status": "RESOLVED|UNRESOLVED|NOT_ASSESSED", "final_decision": "HIGH|LOW|null", "final_score", "method", "resolved_by", "resolved_at", "resolution_notes", "assessments": [] }],
  "quality_instruments": [{ "strategy_id", "description", "criteria": [] }],
  "extraction_decisions": [{ "decision_id", "study_id", "field_id", "kind", "status", "reason", "reviewer_values", "resolution" }],
  "field_roles": [{ "template_id", "template_version", "field_id", "field_name", "section_name", "field_type", "role", "source", "options" }],
  "issues": [{ "code", "message", "study_id?", "claim_id?" }]
}
```

Rules: only INCLUDED papers; findings only from a consensus with `status: COMPLETED` and an available template snapshot (other studies are listed with `extraction.status: NOT_COMPLETED`); `quote_hash_verified` is true only when `quoteHash` = SHA-256(`quote`); `consensus_value_match` compares the citing reviewer's value with the consensus.

### Theme evidence (claim items)

Synthesis stores one evidence document per cited value in `synthesisThemes/{themeId}/evidence`, with `extractedDataValueId`, the researcher's `notes`, and `source`, a snapshot of the value when it was cited. Theme names come from `name` (falling back to `title`).

- **Linking.** Every (study, field) pair of the corpus is registered under `buildSourceValueId(paperId, fieldId)` from `synthesis-ids.ts`, the same helper Synthesis uses. An evidence id is looked up in that table and never split on `__`. An id produced by two different pairs is `ambiguous_id`.
- **Statuses.** `resolved` links to the non-matrix finding `F:{paperId}:{fieldId}`. `resolved_not_reported` links to a value the study did not report: it keeps its provenance but is never counted as support. `unresolved` carries a reason and no `finding_id`. When the id names no corpus field, the reason comes from the snapshot's paper: `study_not_included`, `extraction_not_completed` or `value_missing`. Without a snapshot the reason is `unknown_reference`.
- **Snapshot.** `cited_snapshot` is history kept for audit. It never replaces the current consensus value. `value_drift` compares it with the current value on typed fields (`stringValue`, `numericValue`, `booleanValue`, `optionId`; joined labels for multi-select). A snapshot naming another paper or field than its id gives `unknown` and an issue.
- **Duplicates.** Two citations of one value in one theme keep the earliest (`createdAt`, then id). One value cited by several themes is allowed.
- **Order.** Themes are sorted by id and evidence by `createdAt`, then id, so the corpus hash does not depend on read order.
- **Legacy data.** Evidence embedded in the theme document (the pre-v2 `evidence`/`evidences` arrays) is ignored, as it is in Synthesis.

| Issue code | Meaning |
| --- | --- |
| `THEME_EVIDENCE_UNRESOLVED` | the citation does not resolve; the message names the reason |
| `THEME_EVIDENCE_WITHOUT_VALUE_ID` | the evidence document has no `extractedDataValueId` |
| `SOURCE_VALUE_ID_AMBIGUOUS` | the id is produced by more than one (study, field) pair |
| `THEME_EVIDENCE_NOT_REPORTED` | the cited value is "not reported" |
| `THEME_EVIDENCE_VALUE_CHANGED` | the value changed after it was cited |
| `THEME_EVIDENCE_SNAPSHOT_MISMATCH` | the snapshot names another paper or field than the id |
| `THEME_EVIDENCE_DUPLICATE` | a later citation of the same value in the same theme was ignored |
| `LEGACY_THEME_EVIDENCE_IGNORED` | evidence embedded in the theme document was ignored |

### Corpus versions

Generation always builds v2. Runs stored with a v1 corpus stay readable: `GET …/runs/:runId/artifacts/corpus` returns the stored snapshot unchanged, and `POST /a3/validate` with that `runId` validates against it. A v1 snapshot matched researcher excerpts and has no extracted-value links, so its claim items are left out of the in-memory validation view instead of being converted. Validation needs only claim ids. Other versions are rejected with 409 `CORPUS_VERSION_UNSUPPORTED`.

### Field roles

Templates are user-defined, so each field's meaning is resolved and recorded with its source, in this order:

1. `explicit` — the `fieldRoles` option (`null` excludes a field).
2. `preset` — built-in preset keys (`main_findings` → `finding`, `outcomes_metrics` → `outcome`, `study_type` → `study_design`, …). Reviewer-typed `evidence_quote`/`evidence_location` fields are never used as evidence.
3. `picoc_section` — field names in a PICOC section.
4. `name_heuristic` — field-name patterns (e.g. "Effect direction", "Intervention", "Proposed mechanism").
5. `unmapped`.

Roles: `finding, conclusion, outcome, limitation, population_context, intervention, comparator, context, study_design, publication_year, implementation_condition, mechanism, moderator, effect_direction, topic`. Heuristics can be wrong; A10 lists every binding so a researcher can correct it with `fieldRoles`.

## Common envelope

Every artifact has:

```json
{
  "artifact_id": "run-20261001000000-abc123-A1",
  "artifact_type": "A1",
  "schema_version": "1.0.0",
  "title": "Knowledge Synthesis Matrix",
  "metadata": {
    "project_id": "…", "run_id": "…", "generated_at": "ISO",
    "corpus": { "corpus_version": "slr-artifact-corpus-v2", "corpus_hash": "…" },
    "generator": { "kind": "deterministic|ai", "name": "…", "version": "1.0.0", "provider?": "…", "model?": "…", "post_processing?": [] },
    "review_status": "unreviewed|needs_human_review|approved|rejected",
    "validation_status": "valid|invalid|not_applicable",
    "limitations": ["…"],
    "related_artifacts": ["run-…-A3", "…"]
  }
}
```

`FindingRef` (used throughout) is `{ finding_id, study_id, field_id, field_name, role, text, is_not_reported, evidence_ids }`.

## Output models

TypeScript models are in `slr-artifacts.types.ts`; the JSON below shows each artifact's body (envelope omitted).

### A1 Knowledge Synthesis Matrix (table)

One row per researcher synthesis theme. No synthesized finding is generated automatically.

```jsonc
{ "rows": [{ "row_id": "A1:{claim_id}",
    "synthesis_group": { "claim_id", "title", "research_question_id" },
    "synthesized_finding": { "text", "origin": "researcher", "claim_id" },
    "supporting_findings": [{ "item_id", "study_id", "cited_finding": FindingRef, "value_drift", "notes", "cited_snapshot", "related_findings": [FindingRef] }],
    "not_reported_items": [{ "item_id", "study_id", "cited_finding": FindingRef, "notes", "cited_snapshot" }],
    "unresolved_items": [{ "item_id", "extracted_data_value_id", "unresolved_reason", "study_id", "notes", "cited_snapshot" }],
    "outcomes": [FindingRef], "limitations": [FindingRef], "study_ids": [], "citations": [{ "study_id", "title", "authors", "year", "doi", "venue" }] }],
  "unsynthesized_findings": [FindingRef] }
```

### A2 Research Landscape & Taxonomy (tree + statistics)

Dimensions are every select field plus fields mapped to `study_design`/`topic`. Bibliographic distributions cover all included studies; dimensions cover studies with completed extraction.

```jsonc
{ "total_included_studies": 3, "synthesized_study_ids": [],
  "dimensions": [{ "dimension_id": "field:{fieldId}|role:{role}", "name", "source": { "kind": "select_field|text_field|role", "field_ids", "role" },
                   "categories": [{ "category_id", "label", "study_count", "study_ids", "finding_ids" }],
                   "not_reported_study_ids": [], "missing_study_ids": [] }],
  "taxonomy": { "node_id": "T:root", "level": "root", "children": [{ "level": "dimension", "children": [{ "level": "category" }] }] },
  "distributions": { "by_year": [{ "key", "label", "study_count", "study_ids" }], "by_venue": [], "by_keyword": [], "by_context": [], "by_research_question": [] } }
```

### A3 Scientific Argument Graph (directed graph)

See [A3 profile](#a3-aif-inspired-profile).

### A4 Evidence Quality & Confidence Matrix (assessment table)

Study-level verdicts come from the QA phase (a quality checklist; a formal risk-of-bias tool only if the checklist was designed as one). Certainty per claim is `not_assessed`: no GRADE/CERQual method is recorded and none is applied automatically. `evidence_profile` only counts quality verdicts.

```jsonc
{ "instruments": [{ "strategy_id", "criteria": [] }],
  "study_assessments": [{ "study_id", "citation", "assessment_type": "quality_checklist", "status", "final_decision", "final_score", "max_score", "method",
                          "rationale": { "resolution_notes", "criterion_comments": [], "reviewer_notes": [], "available": true }, "reviewer_count" }],
  "certainty": [{ "target": { "kind": "claim", "claim_id", "title" }, "method": null, "rating": null, "status": "not_assessed", "reason",
                  "evidence_profile": { "supporting_study_ids", "high_quality_study_ids", "low_quality_study_ids", "unresolved_or_not_assessed_study_ids" } }],
  "summary": { "high", "low", "unresolved", "not_assessed" } }
```

### A5 Context–Conditions–Outcomes Matrix (grouped table)

Studies grouped by the normalized values of `contextGroupBy` (default `outcome`). Boundary conditions are the observed scope, not a moderator analysis.

```jsonc
{ "group_by": "outcome",
  "groups": [{ "group_id": "G:outcome:{normalized}", "label", "study_ids",
               "rows": [{ "study_id", "population_context", "context", "intervention", "comparator", "implementation_conditions", "outcomes", "findings", "limitations" }],
               "boundary_conditions": { "basis": "observed_scope", "observed_populations", "observed_contexts", "observed_interventions", "reported_limitations" } }],
  "ungrouped_study_ids": [] }
```

### A6 Mechanism & Moderator Map (graph + table)

Needs fields mapped to `mechanism`/`moderator`. Edges are co-occurrences within one study (`basis: co_reported_in_study`): intervention `acts_through` mechanism, mechanism `leads_to` outcome, moderator `moderates` mechanism (or outcome).

```jsonc
{ "graph": { "nodes": [{ "node_id": "mechanism-2", "kind": "intervention|mechanism|moderator|outcome", "label", "study_ids", "finding_ids" }],
             "edges": [{ "edge_id", "source", "target", "relation", "basis": "co_reported_in_study", "study_ids" }] },
  "table": [{ "study_id", "interventions", "mechanisms", "moderators", "outcomes", "evidence_status": "quote_supported|extracted_without_quote" }],
  "mechanisms": [{ "node_id", "label", "study_ids", "evidence_status": "reported_in_single_study|reported_in_multiple_studies", "quote_supported_study_ids" }] }
```

### A7 Contradiction & Uncertainty Register (structured list)

| `category` | `register_type` | Source |
| --- | --- | --- |
| `candidate_contradiction` | contradiction | same outcome value, different `effect_direction` values; always `unverified` |
| `argument_conflict` | contradiction | CA nodes of a **valid** A3 graph |
| `extraction_disagreement` | uncertainty | consensus `VALUE_DISAGREEMENT` / `MISSING_REQUIRED` |
| `missing_data` | uncertainty | `finding`/`outcome` values marked not reported |
| `evidence_quality` | uncertainty | claims citing LOW or unresolved studies (A4) |

```jsonc
{ "entries": [{ "entry_id": "U1", "register_type", "category", "status": "unverified|open|resolved", "description",
                "positions": [{ "study_id", "finding_ids", "value" }],
                "comparability": { "population_context|intervention|outcome|study_design|context": "same|different|unknown" },
                "possible_explanations": [], "sources": { "study_ids", "finding_ids", "claim_ids", "a3_node_ids" } }],
  "summary": { "contradictions", "uncertainties" } }
```

Comparability is textual: `different` means the recorded values differ and may hide synonyms. It is a prompt for review, not a verdict.

### A8 Evidence Gap Map (matrix / heatmap data)

Axes default to `intervention` × `outcome` roles, else the first two select fields; override with `gapMap`. Empty = 0 studies, sparse = 1..`sparseThreshold`. Free-text axes only know observed values (`categories_complete: false`).

```jsonc
{ "rows": { "dimension": { "name", "field_ids", "role" }, "categories": [{ "category_id", "label" }], "categories_complete": true },
  "columns": { "…": "…" },
  "cells": [{ "cell_id": "C:{row}|{column}", "row_category_id", "column_category_id", "study_count", "study_ids",
              "quality": { "high", "low", "unresolved_or_not_assessed" }, "status": "empty|sparse|covered" }],
  "sparse_threshold": 1, "summary": { "empty", "sparse", "covered" } }
```

### A9 Research Agenda (prioritized list)

Items come from A8 cells, unverified A7 contradictions, single-study A1 claims and A4 claims without high-quality support. Questions are filled-in templates. Priority rules are fixed (listed in A10 rule `A9.priority`); feasibility is never rated.

```jsonc
{ "items": [{ "agenda_item_id": "AG1", "rank": 1,
              "gap": { "gap_type": "unverified_contradiction|empty_cell|single_study_claim|low_quality_evidence|sparse_cell", "description", "source_refs": [{ "artifact_type": "A8", "ref_id": "C:…" }] },
              "proposed_question": { "text", "origin": "template" }, "rationale",
              "supporting_evidence": { "study_ids", "finding_ids" },
              "priority": "high|medium|low", "priority_rationale",
              "feasibility": { "rating": null, "rationale", "indicators": {} } }] }
```

### A10 Traceability & Reproducibility Package (metadata bundle)

```jsonc
{ "protocol": { "research_questions", "picoc", "inclusion_criteria", "exclusion_criteria", "updated_at" },
  "search_strategy": { "sources": [{ "source_id", "…stored fields" }] },
  "selection": { "criteria_groups": [], "prisma": { "report_id", "statistics": {} } },
  "selected_studies": [{ "study_id", "citation", "extraction", "quality_status" }],
  "extraction_data": { "corpus_version", "corpus_hash", "templates": [{ "template_id", "template_version", "study_ids" }], "field_roles", "finding_count", "evidence_count", "verified_evidence_count", "corpus_issues" },
  "synthesis_rules": [{ "rule_id", "artifact_type", "description", "parameters" }],
  "versions": { "artifact_schema_version", "a3_schema_id", "generator_version", "corpus_version" },
  "artifact_manifest": [{ "artifact_id", "artifact_type", "schema_version", "content_hash", "review_status", "validation_status" }],
  "decision_log": [{ "at", "actor_id", "kind": "extraction_audit|extraction_consensus_decision|quality_resolution|artifact_review", "ref", "detail" }],
  "change_log": [{ "run_id", "generated_at", "generated_by", "corpus_hash", "artifact_ids" }] }
```

The manifest hashes A1–A9 (`contentHash` = SHA-256 of key-sorted JSON); A10 cannot contain its own hash. The run record keeps every artifact's hash, A10 included. The full corpus snapshot of each run is stored with it, so a run can be re-validated and reproduced.

## A3 AIF-inspired profile

Schema: `src/modules/slr-artifacts/schemas/a3-aif-profile.v1.schema.json`, `$id` `urn:researchpulse:slr-artifacts:a3-aif-profile:1`, served at `GET …/artifacts/schemas/a3`. `schema_version` must match `1.x.y`.

- **I-node** (`type: "I"`, `node_id` `I<n>`): a proposition with `content_kind` `finding | claim | premise | conclusion | definition | assumption | observation` and at least one provenance entry (`source_type` `paper | synthesis | researcher | model`).
- **S-node** (`type: "S"`, `node_id` `S<n>`): an application of a scheme, `scheme_type` `RA` (inference), `CA` (conflict) or `PA` (preference).

Adaptations of the task's proposed schema, all deliberate:

| Change | Reason |
| --- | --- |
| Root `metadata` allowed | Server-owned envelope shared by all artifacts; not AIF core |
| Provenance `claim_id`, `evidence_id` | Link to researcher themes and to the exact evidence quote |
| `source_location.paragraph` minimum 0, `char_start`/`char_end` | Stored GROBID paragraph indices are 0-based; offsets pinpoint the quote |
| Edge role `attacked_information` | A CA can rebut or undermine a proposition, not only undercut an inference |
| `attacked_scheme` goes CA → RA | See conventions below; the task example's `S1 -> S2` (RA → CA) is rejected |

### Edge conventions

Edges follow the AIF flow of support and attack: from the supporting or attacking element towards what it supports or attacks.

| Role | Source → target | Meaning |
| --- | --- | --- |
| `premise` | I → RA | the proposition is a premise of the inference |
| `conclusion` | RA → I | the inference concludes the proposition (exactly one per RA) |
| `attacking_information` | I → CA | the proposition attacks (at least one per CA) |
| `attacked_information` | CA → I | rebuttal/undermining of a proposition |
| `attacked_scheme` | CA → RA | undercut of an inference |
| `preferred` | I or RA → PA | the preferred element |
| `dispreferred` | PA → I or RA | the dispreferred element (same node type as the preferred side) |

I → I edges are never allowed. A CA has exactly one attacked element.

### Generation

- **Deterministic** (`a3Mode: "deterministic"`, default):
  - Every reported `finding`/`conclusion` value becomes a `finding` I-node with paper provenance (finding id, evidence id, document id, location, verbatim quote).
  - Each researcher theme with at least one `resolved` citation becomes an RA. Its premises are the cited values and its conclusion is the theme `claim` (researcher provenance).
  - A cited value that is a reported finding is the existing finding node with the same `finding_id`. Any other cited value (an outcome, a mechanism, …) becomes one `premise` I-node with the same paper provenance, shared by every theme that cites it. Values are never merged because their text is equal.
  - Researcher notes and value drift are kept in the RA's `extensions.cited_items`, apart from the propositions.
  - Citations that are `resolved_not_reported` or `unresolved` are never premises; they are listed in `extensions.omitted_items`.
  - No CA or PA is ever generated by rules.
- **AI** (`a3Mode: "ai"`): needs `AI_API_KEY` and `AI_PROVIDER=gemini` (503 otherwise; no placeholder graph). The prompt contains the generation requirements of the task, the edge conventions, the schema, and only corpus data of synthesized studies (quotes cut to a verbatim prefix of 1 200 characters). Only `artifact_id` and `metadata` are set afterwards, both recorded in `metadata.generator.post_processing`. A reply that is not a JSON object fails with 502; anything else is stored as returned and validated.

A3 is always `review_status: needs_human_review`.

The unmerged `hao/feature/phase4-AIF` branch contains a researcher-authored, per-paper graph workflow with editable drafts, submission/approval, and cross-paper links under `/argument-graphs` and `/argument-web`. A3 in this package is a generated project-level graph tied to the synthesis corpus, stored in artifact runs under `/synthesis/artifacts`. The two designs have different scope and lifecycle; this branch was inspected but not merged or cherry-picked, and only the artifact-run A3 generator is present on `dev`.

### Validation

`validateA3(payload, corpus)` returns `{ status, layer_a, layer_b, needs_human_review, error_count, warning_count }`. Layer B runs only when Layer A passes (`layer_b.skipped`). Errors make the graph invalid; warnings flag it for review.

| Layer | Errors | Warnings |
| --- | --- | --- |
| A | `INVALID_JSON`, `SCHEMA_*` (ajv keyword) | |
| B structure | `DUPLICATE_NODE_ID`, `DUPLICATE_EDGE_ID`, `EDGE_SOURCE_MISSING`, `EDGE_TARGET_MISSING`, `EDGE_SELF_LOOP`, `I_TO_I_EDGE`, `EDGE_ROLE_INVALID`, `RA_WITHOUT_PREMISE`, `RA_WITHOUT_CONCLUSION`, `RA_MULTIPLE_CONCLUSIONS`, `RA_CIRCULAR`, `CA_WITHOUT_ATTACKER`, `CA_WITHOUT_TARGET`, `CA_MULTIPLE_TARGETS`, `PA_WITHOUT_PREFERRED`, `PA_WITHOUT_DISPREFERRED`, `PA_MIXED_ENDPOINTS` | `DUPLICATE_EDGE`, `EMPTY_GRAPH` |
| B provenance | `UNKNOWN_STUDY_ID`, `UNKNOWN_FINDING_ID`, `UNKNOWN_CLAIM_ID`, `UNKNOWN_DOCUMENT_ID`, `UNKNOWN_EVIDENCE_ID`, `FINDING_STUDY_MISMATCH`, `DOCUMENT_STUDY_MISMATCH`, `EVIDENCE_STUDY_MISMATCH`, `EVIDENCE_FINDING_MISMATCH`, `PAPER_PROVENANCE_WITHOUT_STUDY`, `MISSING_PAPER_PROVENANCE`, `MODEL_ORIGINATED_FINDING`, `FINDING_WITHOUT_FINDING_ID`, `PLACEHOLDER_CONTENT`, `PLACEHOLDER_QUOTE`, `QUOTE_WITHOUT_STUDY`, `QUOTE_NOT_IN_SOURCE`, `LOCATION_MISMATCH`, `LOCATION_UNVERIFIABLE`, `A3_CONTAINS_QUALITY_RATING` | `MODEL_GENERATED_PROPOSITION`, `FINDING_CONTENT_DIFFERS`, `QUOTE_HASH_UNVERIFIED`, `EVIDENCE_VALUE_MISMATCH`, `SYNTHESIS_PROVENANCE_UNANCHORED` |
| B inference | | `RA_CONCLUDES_FINDING`, `UNIVERSAL_GENERALIZATION`, `SINGLE_STUDY_GENERALIZATION`, `CA_COMPARABILITY_UNVERIFIED`, `PA_WITHOUT_RATIONALE` |

A `source_quote` must be a verbatim substring of an evidence quote of the cited study (narrowed by `evidence_id`, `finding_id` and `document_id` when given). A location must match that evidence (page, section, paragraph, and either the evidence offsets or the exact offsets of the quoted substring). Placeholders such as `[Replace with exact verified source text]` never pass.

### Rendering and links

Nodes and edges render directly in a graph library (e.g. one node per `node_id`, styled by `type`/`scheme_type`, one edge per edge with `role` as label). `extensions.a1_synthesis_ref`, `a4_assessment_ref` and `a10_traceability_ref` are the artifact ids of the same run; `study_id`, `finding_id`, `claim_id`, `evidence_id` and `document_id` in provenance resolve to the same records in A1, A4, A10 and the corpus.

## API

All under `/api/projects/:projectId/synthesis/artifacts`, authenticated.

| Method and path | Role | Purpose |
| --- | --- | --- |
| `GET /schemas/a3` | member | A3 JSON Schema |
| `GET /corpus` | member | live corpus (default field roles) |
| `POST /a3/validate` | member | `{ graph, runId? }`: validate a graph against a run's corpus snapshot, or the live corpus |
| `POST /runs` | owner | generate and store A1–A10; returns `{ run, artifacts }` (201) |
| `GET /runs` | member | runs, newest first |
| `GET /runs/:runId` | member | run record (artifact ids, hashes, review and validation status, reviews) |
| `GET /runs/:runId/artifacts/:type` | member | one artifact (`A1`…`A10`) or `corpus` |
| `POST /runs/:runId/artifacts/:type/review` | owner | `{ decision: APPROVED|REJECTED, note? }`; an invalid artifact cannot be approved (409 `ARTIFACT_INVALID`) |

`POST /runs` body (all optional, unknown keys rejected):

```json
{
  "a3Mode": "deterministic",
  "fieldRoles": { "fld_effect": "effect_direction", "fld_notes": null },
  "researchQuestionId": "rq1",
  "contextGroupBy": "outcome",
  "gapMap": { "rows": { "field_id": "fld_study_type" }, "columns": { "role": "outcome" } },
  "sparseThreshold": 1
}
```

Unknown field ids in `fieldRoles`/`gapMap` and an unknown `researchQuestionId` return 400 before anything is stored.

## Storage

```text
projects/{p}/slrArtifactRuns/{runId}                          run record (written last)
projects/{p}/slrArtifactRuns/{runId}/payloads/{A1..A10|corpus} { key, content_hash, chunk_count, length }
projects/{p}/slrArtifactRuns/{runId}/payloads/{key}/chunks/{0000..} { index, data }  JSON split in 200 000-character chunks
```

Payloads are immutable. Reads check the chunk count and the content hash (409 `ARTIFACT_INCOMPLETE` / `ARTIFACT_HASH_MISMATCH`). Review state lives in the run record and is shown in `metadata.review_status` / `metadata.reviews` on read, so the hash still covers the artifact as generated.

## Assumptions and limitations

- Theme evidence links depend on Synthesis' `buildSourceValueId`. `value_drift` also depends on the display strings `SynthesisSourceDataService` writes into snapshots ("Not reported", labels joined by ", "). If those change, drift reads `changed` or `unknown`; links are unaffected.
- Matrix values are not citable in Synthesis, so a citation of a matrix field is `matrix_not_citable`.
- The corpus uses the same included-study rule as `SynthesisSourceDataService`: `status == INCLUDED` and `isDuplicate !== true`. A stale `INCLUDED` status does not make a record explicitly flagged as a duplicate citable.
- Research-question findings (`synthesisFindings`, one researcher-authored answer per question) are not part of the corpus. A1–A10 preserve primary-study findings and researcher theme claims as distinct sources; feeding the final answer back into those generators would mix derived synthesis with primary evidence and can create circular support. Including these answers later should use a separate versioned field with researcher provenance.

- Field semantics depend on role mapping; heuristics can mis-assign roles. A10 lists every binding and its source.
- Evidence is field-level: a quote supports every finding of its field, including all cells of a matrix field. A5 combines values per study; matrix rows are not aligned across fields.
- Free-text categories are grouped by normalized exact text (case, spacing, Unicode form); synonyms are not merged.
- Candidate contradictions need a field mapped to `effect_direction`; mechanisms and moderators need fields mapped to those roles. Without them, A7/A6 say so in `limitations`.
- A run whose write fails part-way may leave payload documents without a run record; such payloads are never listed or read.
- AI mode sends the corpus (findings and evidence quotes of synthesized studies) to the configured Gemini model.
- There is no endpoint yet to store a researcher-edited A3 graph as a new version; edited graphs can be validated with `POST /a3/validate`.
- The frontend provides read-only views for A1/A3/A8 and payload details for A2/A4–A7/A9/A10. A3 can be validated but not saved as a researcher-edited graph because the backend has no versioned edit endpoint.

## Tests

```bash
npx vitest run tests/slr-artifacts.a3-validation.test.ts tests/slr-artifacts.corpus.test.ts tests/slr-artifacts.theme-evidence.test.ts \
  tests/slr-artifacts.generators.test.ts tests/slr-artifacts.a3-ai.test.ts \
  tests/slr-artifacts.service.test.ts tests/slr-artifacts.routes.test.ts
npm test            # full suite
npm run typecheck
```

Fixtures (`tests/fixtures/slr-artifacts/`) are synthetic and labelled "Fixture"; they describe no real publication. `a3-argument-graph.valid.json` is the reference A3 payload for the fixture corpus. Fixture theme evidence ids are built with Synthesis' `buildSourceValueId`, so a change of that format fails the tests. `corpus-v1.snapshot.json` is a v1 corpus built by the pre-v2 code from the earlier fixture, used to check that stored v1 runs stay readable.
