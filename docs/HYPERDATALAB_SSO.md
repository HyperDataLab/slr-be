# HyperDataLab Google Workspace SSO for SLR

SLR uses the ResearchPulse OAuth Worker as a Public OAuth client. The browser completes Authorization Code + PKCE; the SLR backend validates the resulting bearer token with `/oauth/userinfo` and exchanges the verified identity for a Firebase custom token in the SLR Firebase project. The SLR API continues to receive Firebase ID tokens.

## ResearchPulse client setup

In ResearchPulse, an administrator opens **Admin users → Connected applications** and registers the SLR frontend as a **Public** client. Request these scopes:

- `email`
- `profile`
- `hyperdatalab_profile`

Register the callback URL exactly, including scheme, host, port, path, and trailing slash:

- Local Vite: `http://localhost:5173/auth/sso/callback`
- Production: `https://<frontend-domain>/auth/sso/callback`

Copy the generated client ID. Do not create or expose a client secret for this SPA. The Worker must have its SSO D1 migration applied and be deployed. Eligible ResearchPulse profiles must be approved, active, and linked to a Google Workspace email.

## Environment configuration

Set the following in the frontend environment:

```env
VITE_FIREBASE_API_KEY=<SLR Firebase Web API key>
VITE_HYPERDATALAB_SSO_BASE_URL=https://rpr-grobid-gateway.hpl-storage.workers.dev
VITE_HYPERDATALAB_SSO_CLIENT_ID=<Public client ID from ResearchPulse>
```

Set the backend environment to the same Worker URL:

```env
HYPERDATALAB_SSO_BASE_URL=https://rpr-grobid-gateway.hpl-storage.workers.dev
```

`VITE_FIREBASE_CUSTOM_TOKEN_URL` defaults to Firebase Identity Toolkit's `accounts:signInWithCustomToken` endpoint. For a local Worker, set both Worker URL variables to `http://localhost:8787` and register the exact local callback above.

## Account linking and authorization

On the first successful sign-in, SLR links the stable ResearchPulse `sub` to an existing SLR account with the same verified email when available. This keeps that account's SLR UID, project memberships, and SLR role. Otherwise SLR creates its local profile using `sub` as the UID. ResearchPulse role and student attributes are not used to grant SLR permissions; existing SLR global role data remains authoritative.

The SSO access token is held only during the callback, sent to the SLR backend for userinfo verification, and revoked by the frontend after exchange. The PKCE verifier and state are held in `sessionStorage` for the callback round trip. The SSO provider does not issue refresh tokens, so a later sign-in starts a new authorization flow.
