# Domain Model for New SLR System

## 1. Core Domains

The Systematic Literature Review (SLR) system is divided into several bounded contexts (domains):

1. **Identity & Access Management (IAM)**
2. **Project Management & Protocol**
3. **Search & Identification**
4. **Deduplication**
5. **Study Selection (Screening)**
6. **Quality Assessment**
7. **Data Extraction**
8. **Synthesis**
9. **Reporting (PRISMA)**
10. **Paper Processing & AI**

---

## 2. Domain Models & Use Cases

### 2.1 Identity & Access Management (IAM)
- **Entities:** User, ProjectMember, Invitation
- **Use Cases:**
  - Login/Logout (Handled by Firebase Auth).
  - Sync Firebase User to Firestore `users` collection.
  - Invite user to project via email.
  - Manage project roles (Project Owner, Admin, Reviewer).

### 2.2 Project Management & Protocol
- **Entities:** Project, ResearchQuestion, PICO (Population, Intervention, Comparison, Outcome, Context), Criteria (Inclusion/Exclusion)
- **Use Cases:**
  - Create/Update/Delete project.
  - Define research protocol (Questions, PICO, Criteria).
  - Track project progression (Planning -> Identification -> Screening -> Extraction -> Synthesis -> Completed).

### 2.3 Search & Identification
- **Entities:** SearchSource, SearchStrategy, ImportBatch
- **Use Cases:**
  - Define search strategies per source (e.g., Semantic Scholar search string).
  - Execute API search or manual file upload.
  - Create ImportBatch to track records brought in.

### 2.4 Deduplication
- **Entities:** DeduplicationTask, DeduplicationResult
- **Use Cases:**
  - Compare incoming papers with existing ones.
  - Merge metadata.
  - Mark papers as duplicates to exclude them from screening.

### 2.5 Study Selection (Screening)
- **Entities:** ScreeningDecision, ExclusionReason
- **Use Cases:**
  - Title/Abstract Screening: Reviewers vote on papers.
  - Full-Text Screening: Reviewers read the PDF and vote.
  - Conflict Resolution: A lead reviewer resolves tie votes.
  - Assign exclusion reasons for excluded papers.

### 2.6 Quality Assessment
- **Entities:** QualityTemplate, QualityAssessment
- **Use Cases:**
  - Create quality checklists (e.g., risk of bias).
  - Reviewers fill out the checklist for a given paper.

### 2.7 Data Extraction
- **Entities:** ExtractionTemplate, ExtractionRecord
- **Use Cases:**
  - Define extraction form fields (Text, Number, Single Choice, Multiple Choice).
  - Reviewers extract data from the paper into the form.
  - Export extracted data to CSV.

### 2.8 Synthesis
- **Entities:** Theme, Evidence
- **Use Cases:**
  - Map extracted data to Research Questions.
  - Group evidence into themes.

### 2.9 Reporting (PRISMA)
- **Entities:** PrismaSnapshot
- **Use Cases:**
  - Calculate live PRISMA flowchart numbers.
  - Save PRISMA snapshot for publication.

### 2.10 Paper Processing & AI
- **Entities:** Paper, PaperPDF, PaperChunk, ProcessingJob
- **Use Cases:**
  - Upload PDF to Firebase Storage.
  - Extract text/metadata via GROBID.
  - Chunk and embed text for RAG (Retrieval-Augmented Generation).
  - AI Screening & AI Extraction assistance.

## 3. The Central Entity: The Paper

In this new design, the `Paper` entity acts as the aggregate root for all literature data. Instead of scattering paper states across multiple relational tables, the `Paper` document holds its core metadata, and its lifecycle is tracked via an internal `status` field:

**Paper Statuses:**
- `IMPORTED`: Just imported, pending deduplication.
- `DUPLICATE`: Identified as a duplicate.
- `SCREENING_TITLE_ABSTRACT`: Currently in Title/Abstract screening.
- `SCREENING_FULL_TEXT`: Currently in Full-Text screening.
- `EXCLUDED`: Excluded during screening.
- `INCLUDED`: Included for Extraction/Quality Assessment.

**Paper Sub-resources:**
- `screeningDecisions`
- `qualityAssessments`
- `extractionRecords`
