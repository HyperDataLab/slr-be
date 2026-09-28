# Old System Analysis: Systematic Literature Review System (SLR)

## 1. Existing Architecture
The old system is built using:
- **Framework:** ASP.NET Core (.NET 8 or 7 likely)
- **Language:** C#
- **Database:** PostgreSQL (with Npgsql and pgvector for embeddings)
- **ORM:** Entity Framework Core
- **Caching:** Redis
- **Auth:** JWT-based manual authentication
- **Pattern:** Repository + UnitOfWork + Service + Controller (N-Tier Monolithic approach)
- **Background Jobs:** Seems to use Hangfire or standard .NET background services/queues
- **Integrations:**
  - Semantic Scholar / OpenAlex / Crossref for citations and searching
  - GROBID for PDF extraction and metadata parsing
  - Supabase/pgvector for embeddings storage and RAG
  - LLMs (OpenAI, Gemini, OpenRouter)
  - Redis for caching and likely distributed locking/signaling

## 2. Main Modules
- **IAM / Auth:** User, JWT, Project Member, Invitation, Role management
- **Project Management:** SystematicReviewProject, CoreGovern, Notifications
- **Protocol / Planning:** ResearchQuestion, PicocElement (Population, Intervention, Comparison, Outcome, Context), Inclusion/Exclusion Criteria, SearchStrategy
- **Identification:** ImportBatch, PaperSourceMetadata, MasterSearchSources, IdentificationProcess
- **Deduplication:** DeduplicationResult, CandidatePaper
- **Study Selection / Screening:** TitleAbstractScreening, FullTextScreening, StudySelectionProcess, StudySelectionChecklist, AI Screening Results, ScreeningDecision, ScreeningResolution
- **Quality Assessment:** QualityChecklist, QualityAssessmentStrategy, QualityAssessmentProcess
- **Data Extraction:** DataExtractionProcess, ExtractionTemplate, ExtractionField, ExtractedDataValue, ExtractionPaperTask
- **Synthesis:** SynthesisProcess, SynthesisTheme, ThemeEvidence, DataSynthesisStrategy
- **Paper Processing / Storage:** Paper, PaperPdf, PaperFullText, PaperChunk, PaperEmbedding, GROBID extraction headers, Reference Classification
- **PRISMA:** PrismaReport, PrismaStage, PrismaFlowRecord
- **Audit Logging:** AuditLog, ExtractedDataAuditLog

## 3. Important Entities
1. **User / ProjectMember:** Handles global auth and project-level roles.
2. **SystematicReviewProject:** The root aggregate for any review.
3. **Paper:** The central piece of data. Has many relations (source metadata, PDFs, embeddings, citations).
4. **CandidatePaper & IdentificationProcessPaper:** Papers going through the import and deduplication pipeline.
5. **StudySelectionProcessPaper:** Papers tracked during the screening phases.
6. **ScreeningDecision:** Reviewer decisions (Include/Exclude/Uncertain).
7. **ExtractionTemplate & ExtractionPaperTask:** Configured forms for extracting data from papers, and the tasks assigned to reviewers.
8. **PrismaReport:** Snapshots and states of the PRISMA workflow counts.

## 4. Main Workflows
1. **Project Setup:** Define Title, Review Objectives, PICO, Research Questions, and Inclusion/Exclusion criteria.
2. **Identification (Search):** Query sources (Semantic Scholar, manual upload). Create an `ImportBatch`. Download paper metadata.
3. **Deduplication:** Compare new papers against existing to merge or discard duplicates.
4. **Screening (Study Selection):**
   - **Title/Abstract Screening:** Reviewers vote Include/Exclude/Uncertain. Conflicts resolved by a 3rd reviewer.
   - **Full-Text Screening:** Reviewers vote on the full text. Conflicts resolved. Excluded papers get an `ExclusionReason`.
5. **Quality Assessment:** Assessing paper quality using predefined criteria/checklists.
6. **Data Extraction:** Reviewers fill out templates (columns/fields) for included papers.
7. **Data Synthesis:** Consolidating extracted data into themes/findings mapped to Research Questions.
8. **Reporting (PRISMA):** Generate flowcharts tracking the number of papers at each stage.
9. **AI Integration:** AI assists with screening (StudySelectionAIResult), answering extraction queries, or RAG over full texts.

## 5. Technical Debt & Redundancies in the Old System
- **Massive relational complexity:** Heavy use of join tables and foreign keys (e.g., `IdentificationProcessPaper`, `StudySelectionProcessPaper`) that make querying complex and slow.
- **Over-engineered abstractions:** The Repository + UnitOfWork pattern on top of EF Core (which is already a UnitOfWork/Repository) leads to bloated code.
- **Complex state machines:** Many separate entities just to track the status of a paper (e.g., CandidatePaper, IdentificationProcessPaper, StudySelectionProcessPaper). This can be flattened.
- **Authentication:** Custom JWT management requires token refresh endpoints, secret management, and manual validation. Firebase Auth will eliminate this completely.

## 6. Features Worth Preserving
- **Rich PRISMA tracking:** The meticulous tracking of why papers are excluded and at what stage is critical for Systematic Reviews.
- **Conflict Resolution:** The double-blind screening and conflict resolution mechanism.
- **PICO & Criteria:** The structured methodology for review protocol.
- **Deduplication logic:** The core rules for matching DOIs, Titles, and Authors.
- **GROBID & AI Pipelines:** Using GROBID to parse PDFs into TEI/XML and extracting chunks for AI RAG.

## 7. Features That Should Be Redesigned
- **State Tracking:** Instead of having 5 tables representing a paper at different stages, a single `Paper` document with a `status` field and historical `decisions` subcollections is more NoSQL-friendly.
- **Checklists & Templates:** Relational tables for ChecklistTemplate, Section, Item, Option can be squashed into a single JSON/NoSQL document structure.
- **Roles & Permissions:** Use Firebase Custom Claims for global roles and a `members` subcollection for project-level roles (RBAC).
- **PRISMA:** Instead of complex SQL aggregates, Prisma reports can be computed live using Firestore `count()` queries or maintained via incremental counters (Firebase transactions).
- **PDF Storage:** Migrate from Database/Local storage to Firebase Storage.
