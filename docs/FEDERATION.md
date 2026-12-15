# Feylore Social Federation

Status: agreed product direction; implementation proposed for V2. Companion documents: FEDERATION-ARCHITECTURE.md and todo_federation.md.

## Purpose
Connect independently hosted communities across all supported social features without a central Feylore service. Clubs are the first delivery target, not the limit of the system. A standalone installation remains fully functional offline. Federation is not library replication, account synchronization, or media distribution.

## Product requirements
- Federation is disabled by factory default. Administrators enable or disable it and configure creation defaults for users and Clubs, including administrator-provisioned accounts. Defaults never retroactively change existing preferences. Show provisioned privacy preferences clearly to users; allow changes at any time, including while federation is disabled.
- User social visibility is Private (personal only), Local (local social participation), or Federated (eligible for local and remote social participation). No per-module federation switches are required for users. Federated does not mean public; existing audience, membership and object permissions still apply.
- Clubs have an independent federation on/off preference and existing public/private visibility. Private federated Clubs use authorized invitations and membership, not domain trust alone. Club owners/moderators can remove or ban remote members without approval from their home instance.
- Administrators control whitelist or blacklist mode, domain rules with wildcards, emergency blocks, remote identity bans, reports, discovery, resource limits and optional software/version restrictions. Users can report remote users or instances; moderators can recommend an instance block. Reports stay local unless explicitly forwarded by an administrator.
- All authorized social features should eventually be eligible: profiles, connections, recommendations, ratings, reviews, progress/check-ins, Clubs, buddy reads, discussions, polls, invitations, social calendar, goals, achievements, challenges, shared Orders and Timelines, and explicitly shared shelf/wishlist references. Chat or messaging only if implemented separately. No automatic publication of historical activity.
- Local user identities and remote identities remain distinct. A rating or progress update belongs to its author; a Club object belongs to its authoritative host. Remote social objects are never imported into another user's personal records.
- External integrations are independent. A user may synchronize their own reading progress, ratings and quotes with Hardcover where its API permits, regardless of federation preference. Reconciled local activity may appear in a local or federated Club only under its existing audience and authorization rules. No provider credentials or account identifiers are federated. ActivityPub is a potential future adapter, not a dependency or a promise of full synchronization.

## Hard security contract
No supported API, administrator action, queue, integration or remote peer may bypass these rules:
1. No ordinary federation communication when disabled; no remote interactions with or disclosure of opted-out users; no remote participation in opted-out Clubs. Enforce on reads, writes, discovery, notifications, asset requests and queued delivery. Unknown authorization fails closed.
2. No media files, playback, downloads, private library inventory, storage paths, credentials, journals or arbitrary application operations through federation. Portable Work/Edition references do not imply ownership. No generic proxy or arbitrary binary attachment.
3. Only approved static presentation assets (covers, avatars, Club banners) may be exchanged, subject to rights, validation and authorization. General attachments deferred. Quotes are bounded social excerpts, not full text or a substitute for a work.
4. HTTPS with verified certificates and authenticated signed requests is mandatory. No production insecure bypass. Trusted reverse proxy TLS termination is first-class; internal HTTP on an isolated trusted network is acceptable. Localhost/plain HTTP federation endpoints are not supported.
5. Domain permission is not trust in content. Software name and version are reported, not proof of authenticity. Validate every request regardless of branding.

## Self-hosting and governance
No additional required container, central account, directory, relay, telemetry or release server. Manual domain entry and invitations are sufficient. Discovery is optional and off by default. Peers need mutually reachable secure endpoints; document reverse proxies, Cloudflare Tunnel and private HTTPS networking. Expose federation routes only if desired. Automatically manage signing identity, provide diagnostics and backup/rotation guidance.

Opt-out stops future authorized communication and invalidates pending delivery/access. Preserve local history where appropriate; suspend remote memberships rather than silently delete them. Previously disclosed information cannot be recalled reliably. Remote administrators can retain content they receive. No end-to-end encryption guarantee in initial scope.

## External applications
A non-Feylore server may eventually implement the open, versioned federation protocol with its own identities and storage. Initial official support is Feylore-to-Feylore. Third-party compatibility is administrator-controlled and must meet identical security and authorization rules. Ordinary API clients use scoped local credentials instead; external providers use separate integration adapters.

## Success criteria
Two or more independently hosted instances can participate in authorized social interactions without central infrastructure or access to each other's media libraries. Users can opt out without losing local functionality or external integrations. Administrators can restrict and diagnose peers without overriding user consent.

## Limitations and open decisions
A modified AGPL deployment can disclose its own data; compliant receivers must defend themselves. An in-process package is not an OS sandbox. PNG validation cannot eliminate covert encoding or copyright misuse. Exact retention limits, identity migration, private certificate trust, quote limits, provider API coverage and third-party support policy require implementation review. No current code audit is implied.
