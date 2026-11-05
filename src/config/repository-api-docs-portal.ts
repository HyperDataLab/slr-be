export const repositoryApiDocsHtml = String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#f8fafc">
  <meta name="description" content="Developer guide and interactive API reference for the SLR Research Repository.">
  <title>Repository API · SLR Docs</title>
  <link rel="stylesheet" href="/repository-api-docs-ui.css">
</head>
<body>
  <header class="topbar">
    <button class="icon-button mobile-menu" id="menuToggle" type="button" aria-label="Open navigation" aria-expanded="false">☰</button>
    <a class="brand" href="#overview" aria-label="SLR Repository API home">
      <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M5 5.5h5v5H5zM14 5.5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z" stroke="currentColor" stroke-width="1.7"/><path d="M10 8h4M8 10v4m8-4v4m-2 2h-4" stroke="currentColor" stroke-width="1.5"/></svg></span>
      <span class="brand-text">SLR <span>Repository API</span></span>
    </a>
    <nav class="topnav" aria-label="Main navigation">
      <a href="#overview">Guide</a><a href="#reference">API reference</a><a href="#authentication">Authentication</a>
    </nav>
    <div class="top-actions"><span class="version-pill" id="versionPill">API</span><a class="openapi-link" href="/repository-api-docs.json" target="_blank" rel="noreferrer">OpenAPI JSON ↗</a><button class="primary-button" id="authorizeButton" type="button">Set API key</button></div>
  </header>
  <div class="mobile-scrim" id="mobileScrim" hidden></div>
  <aside class="sidebar" id="sidebar" aria-label="API reference navigation">
    <label class="searchbox"><span aria-hidden="true">⌕</span><input id="searchInput" type="search" placeholder="Search endpoints" aria-label="Search endpoints"><kbd>/</kbd></label>
    <p class="sidebar-label">Repository API</p>
    <nav id="featureNav" class="feature-nav" aria-label="API features"></nav>
    <div class="sidebar-bottom"><span class="status-dot"></span><span><strong>API contract</strong><br>Generated from the live OpenAPI spec</span></div>
  </aside>
  <main class="main" id="mainContent">
    <div class="loading-state" role="status">Loading Repository API reference…</div>
  </main>
  <dialog class="auth-dialog" id="authDialog" aria-labelledby="authTitle">
    <form method="dialog" id="authForm">
      <div class="dialog-heading"><div><p class="eyebrow">Credentials</p><h2 id="authTitle">Connect to the API</h2></div><button class="icon-button" value="cancel" aria-label="Close">×</button></div>
      <p class="dialog-copy">The key stays in memory in this page and is sent as <code>X-API-Key</code> when you try a request. Close this page to clear it. <a href="__FRONTEND_URL__/profile/api-keys" target="_blank" rel="noreferrer">Create or manage a key</a>.</p>
      <label class="field-label" for="baseUrlInput">API base URL</label><input class="text-input" id="baseUrlInput" type="url" autocomplete="url" spellcheck="false">
      <label class="field-label" for="apiKeyInput">Repository API key</label><input class="text-input" id="apiKeyInput" type="password" autocomplete="off" placeholder="Paste your API client key">
      <div class="dialog-actions"><button class="secondary-button" id="clearCredentials" type="button">Clear key</button><button class="secondary-button" value="cancel">Cancel</button><button class="primary-button" id="saveCredentials" value="default">Save key</button></div>
    </form>
  </dialog>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>
  <script src="/repository-api-docs-ui.js" defer></script>
</body>
</html>`;

export const repositoryApiDocsCss = String.raw`
:root{font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#172033;background:#fff;font-synthesis:none;text-rendering:optimizeLegibility;--ink:#172033;--muted:#667085;--line:#e5e9f0;--soft:#f7f8fb;--accent:#4f46e5;--accent-soft:#eef2ff;--sidebar:260px}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:84px}body{margin:0;font-size:14px}.topbar{height:64px;position:sticky;z-index:30;top:0;display:flex;align-items:center;padding:0 30px;gap:34px;border-bottom:1px solid var(--line);background:rgba(255,255,255,.96);backdrop-filter:blur(12px)}a{color:inherit}.brand{display:flex;align-items:center;gap:10px;text-decoration:none;white-space:nowrap}.brand-mark{display:grid;place-items:center;width:32px;height:32px;border-radius:9px;color:white;background:#4f46e5}.brand-mark svg{width:18px}.brand-text{font-size:15px;font-weight:750;letter-spacing:-.025em}.brand-text span{color:#64748b;font-weight:500}.topnav{display:flex;align-items:center;gap:25px;height:100%}.topnav a,.openapi-link{color:#566176;text-decoration:none;font-size:12px;font-weight:550}.topnav a:hover,.openapi-link:hover{color:var(--accent)}.top-actions{display:flex;align-items:center;gap:17px;margin-left:auto}.version-pill{padding:4px 7px;border:1px solid var(--line);border-radius:5px;color:#596579;font-size:10px}.primary-button,.secondary-button,.icon-button{font:inherit;cursor:pointer}.primary-button{padding:9px 13px;border:1px solid var(--accent);border-radius:6px;color:#fff;background:var(--accent);font-size:11px;font-weight:650}.primary-button:hover{background:#4338ca}.secondary-button{padding:9px 13px;border:1px solid var(--line);border-radius:6px;color:#344054;background:#fff;font-size:11px}.icon-button{width:34px;height:34px;border:0;border-radius:6px;color:#475467;background:transparent;font-size:19px}.mobile-menu{display:none}
.sidebar{position:fixed;z-index:15;top:64px;bottom:0;left:0;width:var(--sidebar);display:flex;flex-direction:column;overflow:auto;padding:22px 15px 16px;border-right:1px solid var(--line);background:#fbfcfe}.searchbox{height:37px;display:flex;align-items:center;gap:8px;padding:0 8px;border:1px solid #e1e5ed;border-radius:6px;background:#fff;color:#8a94a6}.searchbox>span{font-size:19px}.searchbox input{min-width:0;flex:1;border:0;outline:0;color:var(--ink);background:transparent;font:inherit;font-size:11px}.searchbox kbd{padding:2px 5px;border:1px solid var(--line);border-radius:4px;font:10px ui-monospace,monospace}.sidebar-label{margin:25px 8px 9px;color:#8791a2;font-size:9px;font-weight:750;letter-spacing:.11em;text-transform:uppercase}.feature-nav{display:grid;gap:3px}.feature-link{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 9px;border-radius:5px;color:#485367;text-decoration:none;font-size:11px;font-weight:550}.feature-link:hover,.feature-link.active{color:#4338ca;background:var(--accent-soft)}.feature-count{min-width:21px;padding:3px 4px;border:1px solid #e7e9ef;border-radius:4px;color:#7c8798;background:#fff;text-align:center;font:10px ui-monospace,monospace}.sidebar-bottom{display:flex;align-items:flex-start;gap:9px;margin-top:auto;padding:14px 8px 2px;border-top:1px solid var(--line);color:#748095;font-size:10px;line-height:1.6}.sidebar-bottom strong{color:#344054;font-size:10px}.status-dot{width:7px;height:7px;margin-top:4px;border-radius:50%;background:#10b981;box-shadow:0 0 0 3px #d1fae5}
.main{margin-left:var(--sidebar);padding:38px clamp(20px,4.5vw,62px) 70px}.content{width:min(100%,1060px);margin:0 auto}.hero{display:grid;grid-template-columns:minmax(0,1.06fr) minmax(280px,.94fr);align-items:center;gap:40px;padding:3px 0 28px}.eyebrow{margin:0 0 9px;color:var(--accent);font-size:9px;font-weight:750;letter-spacing:.11em;text-transform:uppercase}.hero h1{max-width:620px;margin:0;color:#182236;font-size:38px;font-weight:700;letter-spacing:-.045em;line-height:1.12;text-wrap:balance}.hero-copy{max-width:60ch;margin:14px 0 0;color:#5e6b80;font-size:13px;line-height:1.75}.hero-tags{display:flex;flex-wrap:wrap;gap:7px;margin-top:17px}.tag-pill{padding:5px 8px;border:1px solid var(--line);border-radius:5px;color:#596579;background:#fff;font-size:10px;font-weight:600}.tag-pill.green{border-color:#c9f0df;color:#08784f;background:#f0fdf7}.code-card{overflow:hidden;border:1px solid #273247;border-radius:9px;background:#111827;box-shadow:0 12px 28px rgba(16,24,40,.12)}.code-head{display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border-bottom:1px solid #2e394b;color:#c4ccda;font-size:9px;font-weight:700;letter-spacing:.06em}.copy-button{padding:5px 8px;border:1px solid #465165;border-radius:5px;color:#dbe3f1;background:transparent;cursor:pointer;font:inherit;font-size:9px}.code-card pre{margin:0;padding:14px;overflow:auto;color:#e7edf6;font:10px/1.85 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre}.callout{margin:0;padding:12px 14px;border-left:3px solid var(--accent);border-radius:0 5px 5px 0;color:#536176;background:var(--accent-soft);font-size:11px;line-height:1.7}.callout strong{color:#202b41}.reference-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:15px;margin:41px 0 18px;padding-bottom:13px;border-bottom:1px solid var(--line);scroll-margin-top:82px}.reference-heading h2{margin:0;color:#1c273b;font-size:21px;letter-spacing:-.025em}.reference-heading p{margin:6px 0 0;color:var(--muted);font-size:11px}.reference-heading .eyebrow{margin-bottom:6px}.endpoint-total{padding:6px 8px;border:1px solid var(--line);border-radius:5px;color:#667085;background:#fff;font-size:10px;white-space:nowrap}
.feature-section{margin:24px 0 33px;scroll-margin-top:81px}.feature-title{display:flex;align-items:baseline;gap:11px;margin:0 0 4px;font-size:16px;letter-spacing:-.02em}.feature-description{margin:0 0 12px;color:#697589;font-size:11px;line-height:1.6}.operation{margin:8px 0;border:1px solid var(--line);border-radius:7px;background:#fff;overflow:hidden}.operation.open{box-shadow:0 7px 20px rgba(24,34,54,.05)}.operation-summary{width:100%;display:flex;align-items:center;gap:10px;padding:10px 12px;border:0;background:#fff;text-align:left;cursor:pointer}.operation-summary:hover{background:#fbfcff}.method{min-width:54px;padding:5px 6px;border-radius:4px;text-align:center;color:white;font:750 9px ui-monospace,monospace;letter-spacing:.02em}.method.get{background:#16815f}.method.post{background:#bd7610}.method.put,.method.patch{background:#5162c9}.method.delete{background:#c43d4d}.op-path{overflow-wrap:anywhere;color:#263247;font:600 11px ui-monospace,SFMono-Regular,Menlo,monospace}.op-summary{margin-left:auto;color:#697589;font-size:10px;text-align:right}.chevron{margin-left:9px;color:#98a2b3;font-size:12px}.operation-body{display:none;border-top:1px solid var(--line)}.operation.open .operation-body{display:block}.operation-layout{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(290px,.85fr)}.operation-doc{padding:16px 17px;border-right:1px solid var(--line)}.operation-doc>p{margin:0 0 13px;color:#5b687c;font-size:11px;line-height:1.7}.meta-row{display:flex;align-items:center;gap:7px;margin:0 0 14px;color:#697589;font-size:10px}.scope{padding:3px 6px;border:1px solid #dfe4ed;border-radius:4px;color:#596579;background:#f9fafc;font:10px ui-monospace,monospace}.detail-label{margin:18px 0 8px;color:#374258;font-size:10px;font-weight:750}.param-table{width:100%;border-collapse:collapse;font-size:10px}.param-table th{padding:7px 6px;border-bottom:1px solid var(--line);color:#7a8596;text-align:left;font-size:9px;font-weight:650}.param-table td{padding:8px 6px;border-bottom:1px solid #eff1f5;color:#566277;vertical-align:top}.param-name{color:#273348;font:600 10px ui-monospace,monospace}.required{color:#c2414b;font-size:9px}.type-label{color:#7b8494;font:9px ui-monospace,monospace}.responses{display:grid;gap:7px}.response{border:1px solid #e8ebf1;border-radius:5px;overflow:hidden}.response summary{display:flex;gap:9px;align-items:center;padding:8px 9px;cursor:pointer;color:#526075;font-size:10px}.response-status{min-width:32px;color:#167350;font:700 10px ui-monospace,monospace}.response-status.error{color:#b83d4b}.response-content{padding:0 9px 10px}.response-content p{margin:4px 0 8px;color:#758094;font-size:10px}.response-content pre{max-height:300px;margin:0;padding:10px;overflow:auto;border-radius:5px;background:#111827;color:#dfe7f3;font:9px/1.6 ui-monospace,monospace}
.try-panel{padding:16px;background:#fafbfc}.try-title{margin:0 0 13px;color:#253147;font-size:12px;font-weight:700}.input-group{display:grid;gap:5px;margin:10px 0}.input-group label{color:#637086;font-size:9px;font-weight:650}.input-group small{color:#7a8698;font-size:9px;line-height:1.5}.control{width:100%;min-height:32px;padding:7px 8px;border:1px solid #dfe4ed;border-radius:5px;outline:0;color:#29354a;background:white;font:10px ui-monospace,monospace}.control:focus{border-color:#7773ee;box-shadow:0 0 0 3px #4f46e51a}.control.textarea{min-height:88px;resize:vertical}.try-actions{display:flex;align-items:center;gap:8px;margin:13px 0 0}.send-button{padding:8px 11px;border:0;border-radius:5px;color:white;background:#4f46e5;cursor:pointer;font:650 10px inherit}.send-button:hover{background:#4338ca}.send-button:disabled{opacity:.55;cursor:wait}.clear-button{padding:7px 9px;border:1px solid var(--line);border-radius:5px;color:#657187;background:white;cursor:pointer;font:10px inherit}.request-output{display:none;margin-top:12px;border:1px solid var(--line);border-radius:5px;background:#fff;overflow:hidden}.request-output.visible{display:block}.output-meta{padding:7px 8px;border-bottom:1px solid var(--line);color:#5e6b80;font:9px ui-monospace,monospace}.request-output pre{max-height:300px;margin:0;padding:9px;overflow:auto;color:#364258;font:9px/1.6 ui-monospace,monospace;white-space:pre-wrap;word-break:break-word}.notice{color:#738094;font-size:10px;line-height:1.6}.empty{padding:28px 12px;text-align:center;color:#8791a2;font-size:11px}.footer{margin-top:40px;padding-top:15px;border-top:1px solid var(--line);color:#788397;font-size:10px;line-height:1.7}.footer a{color:#4f46e5;text-decoration:none}.hidden{display:none!important}
.auth-dialog{width:min(450px,calc(100% - 28px));padding:0;border:1px solid var(--line);border-radius:11px;color:var(--ink);box-shadow:0 22px 80px #10182833}.auth-dialog::backdrop{background:#17203370;backdrop-filter:blur(2px)}.auth-dialog form{padding:21px}.dialog-heading{display:flex;justify-content:space-between;align-items:flex-start}.dialog-heading h2{margin:0;font-size:21px;letter-spacing:-.03em}.dialog-heading .eyebrow{margin:0 0 6px}.dialog-copy{margin:12px 0 19px;color:#68758a;font-size:11px;line-height:1.7}.field-label{display:block;margin:12px 0 6px;color:#435066;font-size:10px;font-weight:700}.text-input{width:100%;height:38px;padding:0 10px;border:1px solid #dfe4ed;border-radius:6px;outline:0;font:11px ui-monospace,monospace}.text-input:focus{border-color:#7773ee;box-shadow:0 0 0 3px #4f46e51a}.dialog-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:20px}.toast{position:fixed;z-index:60;right:20px;bottom:20px;padding:10px 13px;border-radius:6px;color:#fff;background:#1f2937;box-shadow:0 6px 25px #10182822;font-size:11px;opacity:0;transform:translateY(8px);pointer-events:none;transition:.18s}.toast.show{opacity:1;transform:translateY(0)}.loading-state{max-width:1000px;margin:40px auto;color:#667085;font-size:12px}button:focus-visible,a:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #8582ff;outline-offset:2px}
@media(max-width:1050px){:root{--sidebar:225px}.topbar{gap:21px;padding:0 20px}.topnav{gap:16px}.main{padding-right:28px;padding-left:28px}.hero{gap:25px}}
@media(max-width:760px){html{scroll-padding-top:70px}.topbar{height:58px;padding:0 12px;gap:8px}.mobile-menu{display:block}.brand{gap:7px}.brand-text{font-size:13px}.brand-mark{width:29px;height:29px}.topnav,.version-pill{display:none}.top-actions{gap:10px}.openapi-link{font-size:10px}.primary-button{padding:8px 10px;font-size:10px}.sidebar{top:58px;width:min(82vw,290px);transform:translateX(-105%);transition:transform .18s ease;box-shadow:12px 0 30px #1018281c}.sidebar.open{transform:translateX(0)}.mobile-scrim:not([hidden]){position:fixed;z-index:12;inset:58px 0 0;background:#10182855}.main{margin-left:0;padding:25px 15px 48px}.hero{grid-template-columns:1fr;gap:19px}.hero h1{font-size:31px}.hero-copy{font-size:12px}.reference-heading{margin-top:32px;align-items:flex-start}.reference-heading h2{font-size:19px}.operation-layout{grid-template-columns:1fr}.operation-doc{border-right:0;border-bottom:1px solid var(--line)}.op-summary{display:none}.operation-summary{gap:8px;padding:9px}.method{min-width:48px}.operation-doc,.try-panel{padding:13px}.feature-title{font-size:15px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*::before,*::after{transition-duration:.01ms!important;animation-duration:.01ms!important;animation-iteration-count:1!important}}
`;

export const repositoryApiDocsJs = String.raw`
(() => {
  "use strict";
  const SPEC_URL = "/repository-api-docs.json";
  const METHODS = ["get", "post", "put", "patch", "delete", "options", "head"];
  const state = { spec: null, groups: [], operations: [], query: "", key: "", baseUrl: location.origin + "/api" };
  const $ = (selector, root = document) => root.querySelector(selector);
  const escapeHtml = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const pretty = (value) => JSON.stringify(value, null, 2);
  const methodClass = (method) => String(method).toLowerCase();
  const notify = (message) => { const toast = $("#toast"); toast.textContent = message; toast.classList.add("show"); setTimeout(() => toast.classList.remove("show"), 1800); };
  const resolveRef = (ref) => {
    if (!ref || !state.spec) return null;
    return ref.split("/").slice(1).reduce((node, part) => node && node[part.replace(/~1/g, "/").replace(/~0/g, "~")], state.spec);
  };
  const deref = (schema, seen = new Set()) => {
    if (!schema || typeof schema !== "object") return schema || {};
    if (!schema.$ref) return schema;
    if (seen.has(schema.$ref)) return { type: "object", description: "Recursive schema" };
    seen.add(schema.$ref);
    return deref(resolveRef(schema.$ref), seen);
  };
  const exampleFor = (schema, depth = 0) => {
    schema = deref(schema);
    if (depth > 5) return null;
    if (schema.example !== undefined) return schema.example;
    if (schema.default !== undefined) return schema.default;
    if (schema.enum && schema.enum.length) return schema.enum[0];
    if (schema.oneOf && schema.oneOf.length) return exampleFor(schema.oneOf[0], depth + 1);
    if (schema.allOf && schema.allOf.length) return Object.assign({}, ...schema.allOf.map((part) => exampleFor(part, depth + 1) || {}));
    if (schema.type === "array") return schema.items ? [exampleFor(schema.items, depth + 1)] : [];
    if (schema.type === "object" || schema.properties) {
      const out = {};
      Object.entries(schema.properties || {}).forEach(([key, value]) => { out[key] = exampleFor(value, depth + 1); });
      return out;
    }
    if (schema.type === "integer" || schema.type === "number") return schema.minimum || 1;
    if (schema.type === "boolean") return false;
    if (schema.type === "string") return schema.format === "date-time" ? "2026-01-01T00:00:00.000Z" : schema.format === "binary" ? null : "string";
    return null;
  };
  const schemaDescription = (schema) => {
    schema = deref(schema);
    if (schema.oneOf) return schema.oneOf.map(schemaDescription).join(" | ");
    if (schema.anyOf) return schema.anyOf.map(schemaDescription).join(" | ");
    if (schema.type === "array") return "array<" + schemaDescription(schema.items) + ">";
    return schema.format ? schema.type + " (" + schema.format + ")" : schema.type || "object";
  };
  const responseExample = (response) => {
    const content = response && response.content || {};
    const json = content["application/json"] || content["application/problem+json"];
    if (json && json.example !== undefined) return json.example;
    if (json && json.examples) {
      const first = Object.values(json.examples)[0];
      if (first && first.value !== undefined) return first.value;
    }
    return json && json.schema ? exampleFor(json.schema) : null;
  };
  const collectOperations = () => {
    const tagInfo = new Map((state.spec.tags || []).map((tag) => [tag.name, tag]));
    const tags = new Map();
    Object.entries(state.spec.paths || {}).forEach(([path, pathItem]) => {
      METHODS.forEach((method) => {
        const op = pathItem && pathItem[method];
        if (!op) return;
        const entry = { path, method: method.toUpperCase(), op, pathItem };
        state.operations.push(entry);
        const names = op.tags && op.tags.length ? op.tags : ["Other"];
        names.forEach((name) => {
          if (!tags.has(name)) tags.set(name, { name, description: (tagInfo.get(name) || {}).description || "", operations: [] });
          tags.get(name).operations.push(entry);
        });
      });
    });
    state.groups = [...tags.values()];
  };
  const authScopes = (op) => {
    const scheme = state.spec.components && state.spec.components.securitySchemes || {};
    const security = op.security || state.spec.security || [];
    const names = [];
    security.forEach((item) => Object.entries(item).forEach(([key, scopes]) => {
      const def = scheme[key];
      names.push(def && def.type === "apiKey" ? "X-API-Key" : key);
      (scopes || []).forEach((scope) => names.push(scope));
    }));
    return [...new Set(names)];
  };
  const renderNav = () => {
    $("#featureNav").innerHTML = state.groups.map((group, i) => '<a class="feature-link' + (i === 0 ? " active" : "") + '" href="#feature-' + encodeURIComponent(group.name) + '" data-feature="' + escapeHtml(group.name) + '" data-search="' + escapeHtml((group.name + " " + group.description + " " + group.operations.map((x) => x.method + " " + x.path + " " + (x.op.summary || "")).join(" ")).toLowerCase()) + '"><span>' + escapeHtml(group.name) + '</span><span class="feature-count">' + group.operations.length + "</span></a>").join("");
  };
  const renderParamRows = (params) => {
    if (!params.length) return '<p class="notice">This operation has no path, query, or header parameters.</p>';
    return '<table class="param-table"><thead><tr><th>Name</th><th>Location</th><th>Type</th><th>Required</th><th>Description</th></tr></thead><tbody>' + params.map((p) => '<tr><td><span class="param-name">' + escapeHtml(p.name) + "</span></td><td>" + escapeHtml(p.in) + "</td><td><span class=\"type-label\">" + escapeHtml(schemaDescription(p.schema)) + "</span></td><td>" + (p.required ? '<span class="required">required</span>' : "optional") + "</td><td>" + escapeHtml(p.description || "") + "</td></tr>").join("") + "</tbody></table>";
  };
  const renderResponses = (responses) => Object.entries(responses || {}).map(([status, response]) => {
    const body = responseExample(response);
    const error = !/^2/.test(status);
    return '<details class="response"><summary><span class="response-status' + (error ? " error" : "") + '">' + escapeHtml(status) + '</span><span>' + escapeHtml(response.description || "Response") + '</span><span class="chevron">⌄</span></summary><div class="response-content">' + (body !== null ? "<p>Example response</p><pre>" + escapeHtml(pretty(body)) + "</pre>" : '<p>No response body documented.</p>') + "</div></details>";
  }).join("");
  const renderRequestFields = (entry) => {
    const params = [...(entry.pathItem.parameters || []), ...(entry.op.parameters || [])];
    const unique = new Map(params.map((p) => [p.in + ":" + p.name, p]));
    let html = [...unique.values()].map((p) => {
      const id = fieldId(p.in + "-" + p.name);
      const placeholder = p.example !== undefined ? String(p.example) : p.schema && p.schema.example !== undefined ? String(p.schema.example) : "";
      return '<div class="input-group"><label for="' + id + '">' + escapeHtml(p.name) + (p.required ? ' <span class="required">required</span>' : "") + " · " + escapeHtml(p.in) + '</label><input class="control request-param" id="' + id + '" data-in="' + escapeHtml(p.in) + '" data-name="' + escapeHtml(p.name) + '" ' + (p.required ? "required " : "") + 'placeholder="' + escapeHtml(placeholder || (p.required ? "Required value" : "Optional")) + '"><small>' + escapeHtml(p.description || "") + "</small></div>";
    }).join("");
    const body = entry.op.requestBody;
    if (body) {
      const bodySchema = deref(body.content && (body.content["application/json"] || body.content["application/*+json"] || body.content["multipart/form-data"] || body.content["application/x-www-form-urlencoded"])?.schema);
      const contentType = body.content && Object.keys(body.content)[0] || "application/json";
      if (contentType === "multipart/form-data" || contentType === "application/x-www-form-urlencoded") {
        const props = bodySchema.properties || {};
        html += Object.entries(props).map(([name, schema]) => {
          schema = deref(schema);
          const id = fieldId("body-" + name);
          if (schema.format === "binary") return '<div class="input-group"><label for="' + id + '">' + escapeHtml(name) + '</label><input class="control multipart-file" id="' + id + '" type="file" data-name="' + escapeHtml(name) + '"><small>' + escapeHtml(schema.description || "") + "</small></div>";
          return '<div class="input-group"><label for="' + id + '">' + escapeHtml(name) + (bodySchema.required && bodySchema.required.includes(name) ? ' <span class="required">required</span>' : "") + '</label><textarea class="control textarea multipart-value" id="' + id + '" data-name="' + escapeHtml(name) + '" placeholder="' + escapeHtml(schemaDescription(schema)) + '">' + (schema.example !== undefined ? escapeHtml(typeof schema.example === "string" ? schema.example : pretty(schema.example)) : "") + "</textarea></div>";
        }).join("");
      } else {
        const example = exampleFor(bodySchema);
        html += '<div class="input-group"><label for="body-' + escapeHtml(entry.method + "-" + entry.path) + '">Request body · ' + escapeHtml(contentType) + (body.required ? ' <span class="required">required</span>' : "") + '</label><textarea class="control textarea json-body" id="body-' + escapeHtml(entry.method + "-" + entry.path) + '" spellcheck="false">' + escapeHtml(pretty(example || {})) + "</textarea></div>";
      }
    }
    return { html: html || '<p class="notice">No parameters or request body required.</p>', params: [...unique.values()], contentType: body && body.content ? Object.keys(body.content)[0] : null };
  };
  const fieldId = (value) => "f-" + Array.from(String(value)).map((c) => /[a-z0-9]/i.test(c) ? c : "-").join("").slice(0, 65);
  const renderOperation = (entry) => {
    const params = [...(entry.pathItem.parameters || []), ...(entry.op.parameters || [])];
    const fields = renderRequestFields(entry);
    const summary = entry.op.summary || entry.op.operationId || "API operation";
    const id = "op-" + fieldId(entry.method + "-" + entry.path);
    return '<article class="operation" id="' + id + '" data-content-type="' + escapeHtml(fields.contentType || "") + '" data-search="' + escapeHtml((entry.method + " " + entry.path + " " + summary + " " + (entry.op.description || "")).toLowerCase()) + '"><button class="operation-summary" type="button" aria-expanded="false"><span class="method ' + methodClass(entry.method) + '">' + escapeHtml(entry.method) + '</span><span class="op-path">' + escapeHtml(entry.path) + '</span><span class="op-summary">' + escapeHtml(summary) + '</span><span class="chevron">⌄</span></button><div class="operation-body"><div class="operation-layout"><div class="operation-doc"><p>' + escapeHtml(entry.op.description || summary) + '</p><div class="meta-row">Access ' + authScopes(entry.op).map((scope) => '<code class="scope">' + escapeHtml(scope) + "</code>").join(" ") + '</div><h4 class="detail-label">Parameters</h4>' + renderParamRows(params) + (entry.op.requestBody ? '<h4 class="detail-label">Request body</h4><p>' + escapeHtml(entry.op.requestBody.description || "See the interactive request form.") + "</p>" : "") + '<h4 class="detail-label">Responses</h4><div class="responses">' + renderResponses(entry.op.responses) + '</div></div><div class="try-panel"><h3 class="try-title">Try this request</h3>' + fields.html + '<div class="try-actions"><button type="button" class="send-button">Send request</button><button type="button" class="clear-button">Reset</button></div><div class="request-output" aria-live="polite"><div class="output-meta"></div><pre></pre></div></div></div></div></article>';
  };
  const renderMain = () => {
    const info = state.spec.info || {};
    const total = state.operations.length;
    const server = "/api";
    const groupsHtml = state.groups.map((group) => '<section class="feature-section" id="feature-' + encodeURIComponent(group.name) + '" data-feature-section="' + escapeHtml(group.name) + '"><h3 class="feature-title">' + escapeHtml(group.name) + '<span class="feature-count">' + group.operations.length + "</span></h3><p class=\"feature-description\">" + escapeHtml(group.description) + "</p>" + group.operations.map(renderOperation).join("") + "</section>").join("");
    $("#mainContent").innerHTML = '<div class="content"><section class="hero" id="overview"><div><p class="eyebrow">Developer guide · OpenAPI ' + escapeHtml(state.spec.openapi || "") + '</p><h1>' + escapeHtml(info.title || "Research Repository API") + '</h1><p class="hero-copy">' + escapeHtml(info.description || "Search and integrate research works, analysis, and artifacts.") + '</p><div class="hero-tags"><span class="tag-pill green">● Interactive API</span><span class="tag-pill">' + state.groups.length + " feature groups</span><span class=\"tag-pill\">" + total + " operations</span></div></div><div class=\"code-card\"><div class=\"code-head\"><span>QUICK START · cURL</span><button class=\"copy-button\" id=\"copyCurl\" type=\"button\">Copy</button></div><pre><code>curl -H \"X-API-Key: $SLR_API_KEY\" \\\\\\n  \"$SLR_API_BASE" + escapeHtml(server) + '/public/v1/repository/works?limit=20"</code></pre></div></section><p class="callout" id="authentication"><strong>Authentication</strong> · Create an API key from Account → API Keys and grant only the read scopes you need. Use <em>Set API key</em> to authorize requests from this page. Your key stays in page memory and is cleared when this page closes.</p><section class="reference-heading" id="reference"><div><p class="eyebrow">Browse and try</p><h2>API reference</h2><p>Open a feature and endpoint to inspect its contract, examples, and status responses.</p></div><span class="endpoint-total">' + total + " endpoints</span></section>" + groupsHtml + '<footer class="footer">Contract source: <a href="/repository-api-docs.json" target="_blank" rel="noreferrer">OpenAPI JSON</a>. API base URL: <code>' + escapeHtml(state.baseUrl) + "</code>.</footer></div>";
  };
  const operationHash = (entry) => "#operation=" + encodeURIComponent(entry.method + " " + entry.path);
  const showOperation = (entry) => {
    const article = $("#op-" + fieldId(entry.method + "-" + entry.path));
    if (!article) return;
    article.classList.add("open");
    $(".operation-summary", article).setAttribute("aria-expanded", "true");
    article.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const runRequest = async (article, entry) => {
    const button = $(".send-button", article);
    const output = $(".request-output", article);
    const meta = $(".output-meta", output);
    const pre = $("pre", output);
    if (!state.key) { $("#authDialog").showModal(); notify("Add your API key before sending a request."); return; }
    button.disabled = true; button.textContent = "Sending…";
    try {
      let path = entry.path;
      const query = new URLSearchParams();
      const headers = { Accept: "application/json", "X-API-Key": state.key };
      article.querySelectorAll(".request-param").forEach((input) => {
        const value = input.value.trim();
        const name = input.dataset.name;
        if (input.dataset.in === "path") path = path.replace("{" + name + "}", encodeURIComponent(value));
        else if (value && input.dataset.in === "query") query.set(name, value);
        else if (value && input.dataset.in === "header") headers[name] = value;
      });
      if (/\{[^}]+\}/.test(path)) throw new Error("Fill in all required path parameters.");
      const base = state.baseUrl.replace(/\/+$/, "");
      const normalizedPath = path.startsWith("/") ? path : "/" + path;
      let url = base + normalizedPath;
      const queryString = query.toString();
      if (queryString) url += (url.includes("?") ? "&" : "?") + queryString;
      const options = { method: entry.method, headers };
      if (entry.op.requestBody) {
        const contentType = article.dataset.contentType || "";
        if (contentType === "multipart/form-data" || contentType === "application/x-www-form-urlencoded") {
          const form = new FormData();
          article.querySelectorAll(".multipart-value").forEach((field) => { if (field.value.trim()) form.append(field.dataset.name, field.value); });
          article.querySelectorAll(".multipart-file").forEach((field) => { if (field.files && field.files[0]) form.append(field.dataset.name, field.files[0]); });
          if (contentType === "application/x-www-form-urlencoded") { headers["Content-Type"] = contentType; options.body = new URLSearchParams([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : v.name])); }
          else options.body = form;
        } else {
          headers["Content-Type"] = contentType || "application/json";
          const bodyInput = $(".json-body", article);
          if (bodyInput && bodyInput.value.trim()) { options.body = bodyInput.value; JSON.parse(bodyInput.value); }
        }
      }
      const start = performance.now();
      const response = await fetch(url, options);
      const elapsed = Math.round(performance.now() - start);
      const contentType = response.headers.get("content-type") || "";
      const data = contentType.includes("json") ? await response.json() : await response.text();
      output.classList.add("visible");
      meta.textContent = response.status + " " + response.statusText + " · " + elapsed + " ms" + (response.headers.get("x-request-id") ? " · request " + response.headers.get("x-request-id") : "");
      pre.textContent = typeof data === "string" ? data : pretty(data);
    } catch (error) {
      output.classList.add("visible");
      meta.textContent = "Request error";
      pre.textContent = error instanceof SyntaxError ? "Request body is not valid JSON." : (error instanceof TypeError ? "Could not connect to " + state.baseUrl + ". Check the API URL and CORS configuration." : error.message || "Could not send request.");
    } finally { button.disabled = false; button.textContent = "Send request"; }
  };
  const bindMain = () => {
    $("#mainContent").addEventListener("click", (event) => {
      const summary = event.target.closest(".operation-summary");
      if (summary) {
        const article = summary.closest(".operation");
        const open = article.classList.toggle("open");
        summary.setAttribute("aria-expanded", String(open));
        const entry = state.operations.find((op) => "op-" + fieldId(op.method + "-" + op.path) === article.id);
        if (open && entry) history.replaceState(null, "", operationHash(entry));
      }
      const send = event.target.closest(".send-button");
      if (send) {
        const article = send.closest(".operation");
        const entry = state.operations.find((op) => "op-" + fieldId(op.method + "-" + op.path) === article.id);
        if (entry) runRequest(article, entry);
      }
      const clear = event.target.closest(".clear-button");
      if (clear) {
        const article = clear.closest(".operation");
        article.querySelectorAll(".request-param,.multipart-value").forEach((input) => { input.value = ""; });
        article.querySelectorAll(".multipart-file").forEach((input) => { input.value = ""; });
        article.querySelectorAll(".json-body").forEach((input) => { input.value = "{}"; });
        $(".request-output", article).classList.remove("visible");
      }
      if (event.target.closest("#copyCurl")) {
        const base = state.baseUrl.replace(/\/+$/, "");
        const first = state.operations.find((op) => op.path.includes("/works") && op.method === "GET");
        const route = first ? first.path : "/public/v1/repository/works";
        navigator.clipboard.writeText('curl -H "X-API-Key: $SLR_API_KEY" "' + base + route + '"').then(() => notify("cURL command copied.")).catch(() => notify("Clipboard access is unavailable."));
      }
    });
    $("#mainContent").addEventListener("change", (event) => {
      const article = event.target.closest(".operation");
      if (article) article.dataset.contentType = article.querySelector(".json-body") ? "application/json" : article.querySelector(".multipart-file") ? "multipart/form-data" : "";
    });
  };
  const bindNav = () => {
    const sidebar = $("#sidebar");
    const scrim = $("#mobileScrim");
    const closeNav = () => { sidebar.classList.remove("open"); scrim.hidden = true; $("#menuToggle").setAttribute("aria-expanded", "false"); };
    $("#menuToggle").addEventListener("click", () => {
      const open = sidebar.classList.toggle("open");
      scrim.hidden = !open;
      $("#menuToggle").setAttribute("aria-expanded", String(open));
      $("#menuToggle").setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
    });
    scrim.addEventListener("click", closeNav);
    $("#featureNav").addEventListener("click", (event) => {
      const link = event.target.closest(".feature-link");
      if (!link) return;
      $("#featureNav .active")?.classList.remove("active");
      link.classList.add("active");
      closeNav();
    });
    $("#searchInput").addEventListener("input", (event) => {
      state.query = event.target.value.trim().toLowerCase();
      let visible = 0;
      state.groups.forEach((group) => {
        const section = document.getElementById("feature-" + encodeURIComponent(group.name));
        if (!section) return;
        let inGroup = 0;
        section.querySelectorAll(".operation").forEach((op) => {
          const show = !state.query || op.dataset.search.includes(state.query) || group.name.toLowerCase().includes(state.query);
          op.classList.toggle("hidden", !show);
          if (show) inGroup++;
        });
        section.classList.toggle("hidden", !inGroup);
        const nav = [...$("#featureNav").children].find((node) => node.dataset.feature === group.name);
        if (nav) nav.classList.toggle("hidden", !inGroup);
        visible += inGroup;
      });
      if (!state.query) $("#featureNav .active")?.classList.add("active");
    });
    $("#authorizeButton").addEventListener("click", () => {
      $("#baseUrlInput").value = state.baseUrl;
      $("#apiKeyInput").value = state.key;
      $("#authDialog").showModal();
    });
    $("#authForm").addEventListener("submit", (event) => {
      if (event.submitter && event.submitter.id !== "saveCredentials") return;
      event.preventDefault();
      const base = $("#baseUrlInput").value.trim().replace(/\/+$/, "");
      if (!base) { notify("Enter a valid API base URL."); return; }
      state.baseUrl = base;
      state.key = $("#apiKeyInput").value.trim();
      $("#authDialog").close();
      notify(state.key ? "API key held in page memory." : "API key cleared.");
      $("#authorizeButton").textContent = state.key ? "API key set" : "Set API key";
    });
    $("#clearCredentials").addEventListener("click", () => {
      state.key = "";
      $("#apiKeyInput").value = "";
      $("#authorizeButton").textContent = "Set API key";
      $("#authDialog").close();
      notify("API key cleared from this page.");
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) { event.preventDefault(); $("#searchInput").focus(); }
      if (event.key === "Escape") closeNav();
    });
    window.addEventListener("hashchange", () => {
      const match = decodeURIComponent(location.hash.slice(1)).match(/^operation=(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (.+)$/);
      if (match) { const entry = state.operations.find((op) => op.method === match[1] && op.path === match[2]); if (entry) showOperation(entry); }
    });
  };
  const boot = async () => {
    try {
      const response = await fetch(SPEC_URL, { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("Could not load the OpenAPI contract.");
      state.spec = await response.json();
      collectOperations();
      $("#versionPill").textContent = "v" + ((state.spec.info || {}).version || "1.0.0");
      renderNav();
      renderMain();
      $("#authentication").insertAdjacentHTML("afterend", '<section style="max-width:900px;margin:20px auto;padding:22px;border:1px solid #e5e9f0;border-radius:14px;background:#fff"><h2>Quickstart and integration guide</h2><p>Read these docs without signing in. To try a request, <a href="__FRONTEND_URL__/auth/signin">sign in</a> and <a href="__FRONTEND_URL__/profile/api-keys">create an API key</a>. Send the secret in the <code>X-API-Key</code> header; it is kept in this page memory and cleared when the page closes. Keys support read scopes and optional <code>artifacts:download</code>.</p><p>List operations use an opaque cursor for pagination. Pass the returned cursor unchanged to fetch the next page, and restart when changing filters. The limit is 120 requests per minute per client and IP. On <code>429</code>, wait for <code>Retry-After</code>; <code>401</code> means the key is invalid or revoked, and <code>403</code> means a required scope is missing. Retry transient network and <code>5xx</code> failures with backoff; avoid replaying non-idempotent imports.</p><h3>JavaScript</h3><pre><code>const API_BASE = process.env.SLR_API_BASE || "http://localhost:3000/api";\nconst API_KEY = process.env.SLR_API_KEY;\nconst response = await fetch(API_BASE + "/public/v1/repository/works?limit=20", { headers: { "X-API-Key": API_KEY } });\nconst result = await response.json();</code></pre><h3>Python</h3><pre><code>import os\nimport requests\nAPI_BASE = os.getenv("SLR_API_BASE", "http://localhost:3000/api")\nAPI_KEY = os.environ["SLR_API_KEY"]\nresponse = requests.get(f"{API_BASE}/public/v1/repository/works", params={"limit": 20}, headers={"X-API-Key": API_KEY}, timeout=30)\nresponse.raise_for_status()\nresult = response.json()</code></pre></section>');
      bindMain();
      bindNav();
      $("#authorizeButton").textContent = state.key ? "API key set" : "Set API key";
      const hash = decodeURIComponent(location.hash.slice(1)).match(/^operation=(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (.+)$/);
      if (hash) { const entry = state.operations.find((op) => op.method === hash[1] && op.path === hash[2]); if (entry) setTimeout(() => showOperation(entry), 50); }
    } catch (error) {
      $("#mainContent").innerHTML = '<div class="content"><h1>Could not load the API reference</h1><p class="notice">' + escapeHtml(error.message || "Check that /repository-api-docs.json is reachable.") + '</p><p><a href="/repository-api-docs.json">Open the OpenAPI document</a></p></div>';
    }
  };
  boot();
})();
`;

