# Migration Mapping

| Old C# / PostgreSQL Component | New Node.js / Firebase Component | Rationale / Transformation |
| :--- | :--- | :--- |
| **ASP.NET Core API** | **Express.js** | Lightweight, high performance, massive ecosystem |
| **Entity Framework Core** | **Firebase Admin SDK (Firestore)** | Native NoSQL document store, eliminates ORM complexity and migrations |
| **PostgreSQL + Npgsql** | **Cloud Firestore** | Document model fits systematic reviews, automatic scaling, real-time listeners |
| **PostgreSQL File Blobs** | **Firebase Storage** | Dedicated object storage for PDFs and exported reports |
| **Custom JWT Auth** | **Firebase Authentication** | Secure token generation, social logins, password reset handled out of the box |
| **Redis Cache** | **Firestore / In-Memory Cache** | Most queries are indexed and fast; Redis is unnecessary overhead |
| **Repository & UnitOfWork** | **Domain Services + Firestore Batches** | No artificial ORM abstraction; atomic transactions handled directly |
| **EF Core Migrations** | **Firestore Indexes (`firestore.indexes.json`)** | Schema-less documents with explicit composite index configuration |
| **DTOs & AutoMapper** | **Zod Schemas & TypeScript Types** | Runtime validation and static type safety without reflection overhead |
| **Hangfire / BackgroundQueue**| **Asynchronous Promises / Cloud Functions** | Fire-and-forget or task queue for background GROBID and AI parsing |
| **SignalR** | **Firestore Real-time Snapshots (`onSnapshot`)** | Native real-time subscriptions without WebSockets server maintenance |
| **AuditLog Table** | **`projects/{projectId}/auditLogs`** | Append-only subcollection for compliance and history tracking |
| **PrismaReport Table** | **`projects/{projectId}/prismaReports`** | PRISMA 2020 live calculation + immutable snapshot documents |
| **CandidatePaper / ProcessPaper** | **`Paper` with `status` field** | Flattened state machine replacing 4 join tables |
| **Checklist / Extraction Tables** | **JSON Schema in `templates`** | Dynamic form definitions without 10 relational tables |
