# Project role model

## Roles

| Role | Scope | Responsibilities |
| --- | --- | --- |
| `ADMIN` | System | Manages the system and receives owner-level access in every project. |
| `OWNER` | Project | The current project leader. Manages project settings, members, and workflow configuration. |
| `LECTURER` | Project | Searches literature, imports papers, uploads full text, and contributes extraction and synthesis work. |
| `REVIEWER` | Project | Reviews papers and submits screening or quality decisions, including accept/reject votes. |

All project roles can read project data. Owner and system Admin have all project permissions. Lecturer and Reviewer permissions are separate; neither role inherits the other's write access.

Any authenticated researcher can create a project. The creator is stored as `ownerId` and receives the `OWNER` project membership. A project owner can transfer leadership to an existing member; the new leader becomes `ownerId` and the previous owner is moved to `REVIEWER`. The active owner cannot be demoted or removed until leadership is transferred.

## Existing project data

- Legacy project role `ADMIN` is interpreted as `OWNER`.
- `REVIEWER` remains `REVIEWER`.
- Unknown role values are denied by the backend. Project owners can assign existing members as Lecturer or Reviewer from the project members screen.
- A legacy `VIEWER` must be reassigned by the project owner before it can use project APIs.

The backend is authoritative for permissions. The frontend only hides actions and routes that the current role cannot use.
