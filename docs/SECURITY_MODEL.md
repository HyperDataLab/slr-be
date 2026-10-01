# Security Model

## 1. Authentication
- **Provider:** Firebase Authentication (handles Email/Password, OAuth, Password Reset, Email Verification).
- **Backend Token Validation:** The Express.js backend validates Firebase ID Tokens using `firebase-admin/auth`.
- **Header:** `Authorization: Bearer <ID_TOKEN>`.

## 2. Authorization (RBAC)

### Global Roles (Custom Claims)
- `ADMIN`: Full access across the entire system.
- `USER`: Regular user.

### Project-Level Roles

- `OWNER`: current project leader; manages project settings, membership, and workflow configuration.
- `LECTURER`: searches and imports research papers, uploads full text, and contributes extraction/synthesis data.
- `REVIEWER`: reviews imported papers and submits screening/quality decisions, including accept or reject votes.
- `ADMIN` is a global system role with owner-level access across projects. Any authenticated researcher can create a project; its creator becomes the initial `OWNER`.

New project membership records use only `OWNER`, `LECTURER`, or `REVIEWER`. Legacy project `ADMIN` records are treated as `OWNER`; unrecognized role values are denied.
- `OWNER`: Full control over the project, including deletion and member management.
- `ADMIN`: Can modify project settings, criteria, templates, and resolve screening conflicts.
- `REVIEWER`: Can screen papers, perform quality assessments, and extract data.
- `VIEWER`: Read-only access to the project data.

## 3. Storage Security
- Papers (PDFs) stored at `projects/{projectId}/papers/{paperId}/...` can only be read/written by members of `projectId`.
