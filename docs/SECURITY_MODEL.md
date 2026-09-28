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
- `OWNER`: Full control over the project, including deletion and member management.
- `ADMIN`: Can modify project settings, criteria, templates, and resolve screening conflicts.
- `REVIEWER`: Can screen papers, perform quality assessments, and extract data.
- `VIEWER`: Read-only access to the project data.

## 3. Storage Security
- Papers (PDFs) stored at `projects/{projectId}/papers/{paperId}/...` can only be read/written by members of `projectId`.
