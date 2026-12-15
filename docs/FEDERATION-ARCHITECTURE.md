# Feylore Social Federation — proposed architecture

Status: proposed technical design, not implemented or audited. Product contract: FEDERATION.md.

## Repository and dependency boundary
Create `feylore-federation` as an independent repository, imported as pinned packages by `feylore`. Start with protocol, security, transport and conformance modules; publish SDK separately only when useful. Keep language-independent schemas, OpenAPI, security policy and test vectors. No dependency on Feylore UI, database schema, filesystem or pg-boss. Decide package license and publishing/release process before release.

```mermaid
flowchart LR
 H[Hardcover API] <--> I[External integration adapter A]
 I <--> U[Local user records A]
 U --> S[Authorized social services A]
 C[Local UI / scoped API client] --> S
 S <--> G[Restricted federation adapter A]
 G <--> P[Federation package A]
 P <-->|Signed HTTPS| B[Federation package B]
 P <-->|Signed HTTPS| X[Compatible non-Feylore server]
 B <--> BS[Social services B]
 X <--> XS[Independent social model]
 M[Private media services A] --- U
```
The diagram is conceptual: private media services have no federation adapter interface. The package receives only typed social DTOs and narrow persistence, policy, key and delivery interfaces. Never pass a general API client, filesystem access, database connection, integration secrets or arbitrary command dispatcher. Use import-boundary tests and dependency auditing. Same-process execution is not isolation against malicious package code; optional process isolation is a later hardening decision.

## Authority and identities
Persistent instance ID bound to verified HTTPS origin and signing keys; actor IDs scoped to authoritative instance; resource IDs scoped to authoritative host. Never match identities by email or display name. Users own their personal records on their home server. Club host owns membership, moderation, polls, discussions and schedule state; remote actions are authenticated requests evaluated by the host. Store remote social projections separately from local personal records. Portable Work and Edition references use provider IDs and descriptive metadata; no local file identifiers or ownership flags. Reading schedules may require edition-specific locators.

## Protocol surface (proposed)
Dedicated `/api/federation/v1/` routes: identity/capabilities, inbox, authorized resource retrieval, Club actions, and presentation assets. No generic RPC or forwarding. Identity document contains instance ID, canonical HTTPS origin, reported software and application version, supported protocol versions, capability versions and public signing keys. Authenticate discovery/key binding using verified origin; pin identity and handle unexpected key changes explicitly. Public bootstrap response exposes minimal server metadata only when enabled, never user inventory.

Event envelope: event ID, type/version, actor ID, authoritative instance, resource ID/revision, intended destination/audience reference, timestamp and typed payload. Do not include provider-specific provenance unless a concrete protocol need emerges. Validate authority per event type. Unknown types, unsupported versions and unexpected fields fail closed. Separate commands (e.g. vote request) from authoritative events (poll updated). Use idempotency and revisions; reject stale updates and preserve tombstones as needed. No transitive trust or indiscriminate forwarding.

## Interoperability
Native peers and independent implementations negotiate mutually supported protocol and capability versions. A third-party reading app could implement identity, Clubs, discussions and progress without implementing achievements. Define mandatory core capabilities and dependencies before stabilizing protocol. Unsupported actions return explicit errors; UI does not promise unavailable features. Software identification is informational; initial official support Feylore-only, future selected/all compatible implementations subject to admin policy. A signed version claim is not attestation. Publish schemas, conformance vectors, example peer and compatibility matrix; no central certification service required.

Ordinary API clients act with local user credentials and scopes, never federation credentials. External integrations such as Hardcover push/pull only supported fields for their connected user. ActivityPub may be a separately authorized translation adapter. Neither external integration is native federation or can bypass audience checks. Do not automatically bridge remote social objects into external accounts.

## Authorization and revocation
Effective permission = instance enabled AND permitted authenticated peer AND eligible actor/recipient AND eligible resource AND audience/membership AND moderation AND permitted operation/schema. Apply on both ends and at read/write/delivery boundaries. Remote actors cannot acquire local user/admin roles. Local API, workers and adapters use the same domain policy. Do not disclose opted-out user existence. Private Clubs require invitation/membership checks even on whitelisted domains. Local-only users in a federated Club may access local-only content only if isolation can be guaranteed; otherwise deny remote-origin content and participation (resolve UX before release).

On opt-out or block, atomically advance authorization revision, invalidate access and cancel pending deliveries; workers recheck immediately before send and receiver rechecks on acceptance. In-flight or previously received data cannot be recalled. No replay of cancelled historical events on re-enable. Define minimal revocation/deletion control messages and whether they may be sent before shutdown; no ordinary traffic after disable. Retain local history according to policy; remote deletion is best effort.

## Transport and security
Require verified HTTPS; reject localhost, HTTP, downgrade redirects and invalid certificates. Support TLS termination at explicitly trusted reverse proxies; ignore spoofed forwarding headers and validate canonical origin. Private HTTPS networks require explicit administrator policy and trusted certificates. Prefer standard HTTP Message Signatures (RFC 9421), Content-Digest (RFC 9530), SHA-256 and Ed25519, subject to interoperability review. Sign method, target, digest, identity and freshness fields; enforce nonce/replay window, clock tolerance and key binding. Hashing is not encryption. Protect private keys, rotate with authenticated continuity, back up securely; recovery/migration needs explicit design.

SSRF defense applies to discovery, keys, redirects and assets: validate scheme, host, DNS resolution and actual connected address; block loopback, link-local, metadata and private ranges by default; explicit constrained private-network exceptions only. Prevent DNS rebinding. Limit body size, decompression, parsing, request rate, concurrent connections, storage and delivery budgets. Sanitize text, prevent injection, redact logs. Domain matching uses normalized hostnames, exact or label-boundary wildcard; `*.example.com` excludes apex. Block rules override allow rules. Define IDNA/port handling and reject ambiguous rules. Minimum app version and explicit excluded versions first; relative release lag later using optional local release metadata. Protocol compatibility always mandatory.

## Delivery and persistence
Use existing PostgreSQL and pg-boss in Feylore via adapters. Transactional outbox with social mutation; durable inbox deduplication and bounded per-peer dispatch; exponential backoff with jitter, expiry, dead-letter diagnostics and fair quotas. Recheck permissions before retries. No unbounded fanout. Prefer authoritative retrieval and limited authorized cache for private Club data; push minimal notifications. Offline peers show unavailable/stale state. Define reconciliation, ordering, cache invalidation and retention contracts. Package provides interfaces, not required infrastructure.

## Presentation assets
Dedicated export store for approved covers, avatars and Club banners. Decode, bound dimensions/pixels/bytes, strip metadata, re-encode static PNG, hash and deduplicate; validate on receive. No SVG, animation, arbitrary attachment, URL proxy, library file endpoint, or base64 media field. Authorize asset access against its audience; hash is not an access token. Cache server-side so browsers do not contact peers directly. Proposed initial limits: 2048x2048 and 5 MB, configurable downward or within safe caps. Rights and moderation remain necessary; no perfect detection of disguised content.

## Deployment and operations
Separate internal listener, application URL and canonical federation HTTPS URL. Reverse proxy may expose only federation routes. Setup: configure origin and trusted proxy, verify TLS and peer reachability, set domain policy/defaults, enable. No central verifier required. Admin registry shows reported versions, negotiated capabilities, key status, delivery health, blocks and reports. Audit changes and moderation without storing unnecessary private payloads. No telemetry or mandatory release lookup.

## Threat model and release gates
Assume malicious or compromised peers, modified clients, replay, forged identity, SSRF, injection, resource exhaustion and accidental disclosure. Test protocol independently and full application paths with three separate instances/databases, one behind proxy, plus a minimal independent peer. Include opt-out races, API credential confusion, blocked domains, invalid TLS/signatures, key rotation, unauthorized assets, unknown capabilities, duplicate events and offline recovery. Verify no media access via any federation route and no dependency on external services. Security review is mandatory before production enablement.

## Open technical decisions
Wire schemas, exact signing profile, key recovery/domain migration, retention and tombstone durations, quote limits, private CA support, local-only member UX in federated Clubs, third-party licensing and support policy, and precise deletion control semantics remain unresolved. Hardcover field support must be verified separately. No claim of current implementation readiness.
