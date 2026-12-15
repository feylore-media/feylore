# Federation implementation backlog

Status: proposed V2 initiative; all tasks unchecked. V1 work is limited to reviewing foundations and avoiding incompatible design. See FEDERATION.md and FEDERATION-ARCHITECTURE.md.

## Wave A — scope and repository foundation
- [ ] Reconcile existing social/Club, Work–Edition–Item, privacy, API and admin contracts; identify migrations and V1 dependencies.
- [ ] Create independent `feylore-federation` repository; decide license, package names, release/version policy, CI and SECURITY.md.
- [ ] Define hard security contract and threat model; establish import boundaries and typed adapter interfaces.
- [ ] Define stable instance/actor/resource IDs, authority, protocol/capability negotiation, schemas and OpenAPI.
- [ ] Resolve local-only membership behavior in federated Clubs, deletion semantics and quote/asset limits.
- [ ] Acceptance: package builds independently; no Feylore database/filesystem dependency; documented contracts reviewed.

## Wave B — secure transport and peer policy
- [ ] Implement verified HTTPS, trusted reverse proxy handling, canonical origin and no insecure production bypass.
- [ ] Implement signing/digests, key binding, rotation, replay protection and test vectors using reviewed standards.
- [ ] Implement SSRF controls, DNS/redirect checks, private-network exceptions, payload and rate limits.
- [ ] Implement whitelist/blacklist, wildcard normalization, emergency blocks and remote user bans.
- [ ] Report software/application/protocol versions; enforce compatibility and optional minimum/excluded versions. Defer relative release lag until release metadata design is ready.
- [ ] Acceptance: adversarial protocol suite passes; spoofed headers, invalid certificates, signatures, replays and blocked domains rejected.

## Wave C — Feylore integration and administration
- [ ] Import pinned package; wire narrow social adapters, distinct federation credential class and centralized authorization.
- [ ] Add admin enable/disable, creation defaults, domain rules, version policy, peer registry, diagnostics, audit and report queue.
- [ ] Add Private/Local/Federated user setting and Club federation toggle, editable while disabled; preserve existing preferences.
- [ ] Implement remote identities and separate remote projections; no automatic account matching.
- [ ] Implement transactional outbox/inbox, bounded pg-boss delivery, retries, expiry, deduplication, revisions and reconciliation.
- [ ] Implement revocation, queued reauthorization and cache invalidation; prevent historical replay on re-enable.
- [ ] Acceptance: local app works without federation; opted-out users cannot be discovered, contacted or published via any supported path.

## Wave D — Clubs first
- [ ] Implement public/private Club discovery and invitations, remote membership and authoritative host actions.
- [ ] Implement discussions, polls, schedules, check-ins, progress references and spoiler/access controls.
- [ ] Implement remote member removal/bans, user/instance reports and administrator block escalation.
- [ ] Implement bounded private Club caching and offline states.
- [ ] Acceptance: remote members can join authorized Clubs and interact; private/non-federated Clubs reject unauthorized access; bans revoke future access.

## Wave E — social expansion and independent integrations
- [ ] Extend typed capabilities to profiles, connections, recommendations, ratings, reviews, activity, invitations, social calendar, goals, achievements, challenges, shared Orders/Timelines and approved shelf/wishlist references.
- [ ] Preserve object audience and ownership; integrate authorized remote activity into existing social UI.
- [ ] Verify Hardcover API support for progress, ratings and quotes; implement or reconcile independently of federation.
- [ ] Test external sync for private/local/federated users; never write remote activity into local personal records or forward provider credentials.
- [ ] Acceptance: distinct users retain distinct records; unsupported provider operations are clearly reported; no implicit sharing.

## Wave F — static presentation assets
- [ ] Dedicated approved asset store and endpoints; PNG validation/re-encoding, quotas, digests, metadata stripping and cache authorization.
- [ ] Rights policy, moderation and cache expiration; defer arbitrary attachments.
- [ ] Acceptance: no library file, arbitrary path, proxy, streaming URL or generic binary access; invalid/disallowed assets rejected.

## Wave G — independent applications
- [ ] Publish stable protocol specification, schemas, signing vectors and capability dependency rules.
- [ ] Build minimal independent non-Feylore test peer with its own data model and partial capabilities.
- [ ] Add administrator software compatibility policy and explicit unsupported-operation UX.
- [ ] Publish conformance suite and examples; optional SDK only after need established.
- [ ] Keep ActivityPub adapter separate and deferred; no central registry or certification dependency.
- [ ] Acceptance: independent peer can participate in authorized supported features without importing Feylore; identical security checks apply.

## Wave H — production release gates
- [ ] Three independent instances/databases, one trusted reverse proxy, plus independent test peer; exercise real HTTPS and separate keys.
- [ ] Test disabled instance, opted-out sender/recipient, private Club, revoked membership, blocked domain, queued/in-flight races, stale caches and no backfill.
- [ ] Test ordinary API, integration tokens, worker paths and federation credentials against unauthorized social/media/admin operations; verify no identity existence leak.
- [ ] Test SSRF, DNS rebinding, malformed payloads, replay, forged authority, oversized assets, injection, queue exhaustion, version mismatch and key recovery.
- [ ] Test offline recovery, duplicate/out-of-order events, partial capability support, backup/restore and domain migration policy.
- [ ] Verify operation with GitHub, Hardcover and any central Feylore service unavailable; no mandatory telemetry.
- [ ] Document reverse proxy, Cloudflare Tunnel, private HTTPS, backup/rotation, privacy limitations and troubleshooting.
- [ ] Run independent security review, dependency audit, integration/load tests and reconcile release scope; no production federation until gates pass.

## Deferred / explicitly excluded
- [ ] Optional discovery directory, relay, relative version lag, cross-instance Club transfer, E2EE, process isolation and SDK: revisit after native stability.
- Media distribution, remote library inventory, central mandatory services and insecure transport are prohibited, not deferred features.

## Handoff
Record evidence and unresolved decisions per wave; do not mark complete without tests. This backlog is a proposal based on design discussion, not a repository audit. No tasks have been implemented or committed by preparing these documents.
