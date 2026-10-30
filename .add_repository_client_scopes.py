from pathlib import Path

path = Path(r"E:\Project SWP\slr-system\slr-fe\src\pages\admin\RepositoryApiClientsPage.tsx")
text = path.read_text(encoding="utf-8")

replacements = [
    (
        'type Scope = "repository:read" | "analysis:read" | "artifacts:download";',
        'type Scope = "repository:read" | "repository:write" | "project:read" | "project:write" | "analysis:read" | "analysis:write" | "artifacts:download";',
    ),
    (
        'const SCOPE_OPTIONS: { value: Scope; label: string; description: string }[] = [\n  { value: "repository:read", label: "Read repository", description: "Search works and read metadata, taxonomy, and artifact manifests." },\n  { value: "analysis:read", label: "Read analyses", description: "List analysis runs and their saved metadata." },\n  { value: "artifacts:download", label: "Download artifacts", description: "Download PDFs and analysis files. Requires the corresponding read scope." },\n];',
        'const SCOPE_OPTIONS: { value: Scope; label: string; description: string }[] = [\n  { value: "repository:read", label: "Read repository", description: "Search works and read metadata, taxonomy, and artifact manifests." },\n  { value: "repository:write", label: "Import to shared repository", description: "Upload a paper directly to the system-wide repository without linking it to a project." },\n  { value: "project:read", label: "List projects", description: "List only the projects selected below." },\n  { value: "project:write", label: "Upload to projects", description: "Upload PDFs only to the projects selected below." },\n  { value: "analysis:read", label: "Read analyses", description: "List analysis runs and their saved metadata." },\n  { value: "analysis:write", label: "Upload project analyses", description: "Submit Paper Fetcher analysis runs only to the projects selected below." },\n  { value: "artifacts:download", label: "Download artifacts", description: "Download PDFs and analysis files. Requires the corresponding read scope." },\n];',
    ),
    (
        'Choose which project-scoped works this client can read. Restricted works still require an explicit project grant.',
        'Project permissions apply to project listing, PDF upload, and analysis upload. Project-scoped reads are limited to these projects; restricted works still require an explicit project grant.',
    ),
    (
        'No projects selected means access to system-wide works only.',
        'No projects selected means project scopes cannot access project records; system-wide repository works remain available under repository scopes.',
    ),
]

for old, new in replacements:
    count = text.count(old)
    if count != 1:
        raise RuntimeError(f"Expected one source anchor, found {count}: {old[:80]!r}")
    text = text.replace(old, new, 1)

path.write_text(text, encoding="utf-8", newline="")
print("Added project upload, project listing, analysis upload, and shared repository scopes to the admin client editor.")
