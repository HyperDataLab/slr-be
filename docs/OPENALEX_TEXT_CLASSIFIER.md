# OpenAlex text classifier operations

The PICOC Wizard backend client uses `OPENALEX_API_KEY` as a server-side secret and sends it in an Authorization bearer header. Configure `OPENALEX_BASE_URL`, `OPENALEX_TEXT_TIMEOUT_MS`, `OPENALEX_TEXT_MAX_WAIT_MS`, and `OPENALEX_TEXT_MAX_RETRIES` through the deployment environment. Never put the API key in a checked-in environment file.

The client pins `/text?version=2`, uses a shared Firestore rate-slot document to allow at most one outbound request start per second across backend instances, and stores successful normalized results in `openalexTextCache/{sha256}` for 24 hours. The cache key is the SHA-256 of normalized title, abstract, and classifier version; raw title and abstract are not written to Firestore. Cache hits do not acquire a rate slot. Failed responses are not cached.

Configure a Firestore TTL policy for the `expiresAt` field in the `openalexTextCache` collection. Application reads also check the expiry timestamp, so TTL deletion is only storage cleanup and is not relied on for correctness. The `systemRateLimits/openalexText` document is coordination state and must not be subject to TTL deletion.

The global rate gate fails closed if Firestore coordination is unavailable. Contending callers wait and compete again after the current slot becomes available; they do not reserve future slots. The configured max wait bounds both limiter waiting and provider retry delays. Each 429 or retryable 5xx retry must acquire another slot.
