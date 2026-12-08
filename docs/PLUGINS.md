# Feylore — Plugins and Extension Architecture

**Status:** V1 target architecture; implementation and repository audit pending.

## 1. Purpose and ownership

Feylore is plugin-native, not merely plugin-compatible. Built-in processors, bundled integrations and module-owned tasks should use shared, versioned extension contracts wherever practical. The application orchestrates capabilities rather than depending directly on particular conversion packages, metadata providers or maintenance implementations. A plugin is a packaging and ownership boundary; a capability is an independently selectable operation. A stage is an orchestration boundary, not a plugin package.

Bundled metadata providers use the existing capability registry. Hardcover and Open Library are the reference implementations; see [Metadata provider contract and authoring guide](METADATA-PROVIDERS.md) for registration, normalized candidates, upstream identity, configuration, cancellation and shared reconciliation.

V1 establishes the architecture using trusted, bundled code and supported declarative themes. V2 may introduce arbitrary external executable plugins only after isolation, distribution, compatibility and permission requirements are satisfied. Installing an external library as a reviewed application dependency is not equivalent to permitting an administrator to upload executable code at runtime.

| Companion | Responsibility |
|---|---|
| [INGESTION.md](INGESTION.md) | Fixed stages, profile routing, hook execution and publication |
| [METADATA.md](METADATA.md) | Provider contracts, reconciliation, aliases, cache, datasets and budgets |
| [STORAGE.md](STORAGE.md) | Mount ownership, transfer safety, naming and file lifecycle |
| [TASKS_AND_JOBS.md](TASKS_AND_JOBS.md) | Scheduling, execution, resource admission and recovery |
| [todo_ingestion.md](todo_ingestion.md) | ING-05 and stage-specific implementation requirements |
| [todo_tasks.md](todo_tasks.md) | TASK-14 and shared execution requirements |

This document owns extension identity, registration, compatibility, configuration, lifecycle, permissions and integration testing. Domain specifications own business rules. Do not duplicate their settings or introduce a second scheduler, metadata model or storage authority.

## 2. Architectural invariants

- Keep implementations self-contained: dependencies, configuration, tests and implementation details belong to their owner.
- Register built-in and bundled capabilities through the same contracts; do not hardcode a preferred converter in the orchestrator.
- Permit multiple independent capabilities per plugin and multiple compatible implementations per capability contract.
- Keep fixed ingestion stage order in V1; administrators select implementations and order hooks within permitted positions.
- Validate inputs, outputs, dependencies, configuration and permissions before execution and at relevant commit boundaries.
- Core owns durable state, authorization, canonical writes, publication, storage integrity and source retirement.
- Every side effect is subject to current domain policy and shared resource admission; no plugin may expand its own authority.
- Preserve actual implementation version and effective configuration provenance without exposing secrets.
- A missing or incompatible capability must be visible and recoverable; never silently substitute a different implementation.
- No arbitrary executable installation, remote script evaluation or dynamic package installation in V1.

## 3. Extension types and capability catalog

| Type | Meaning | V1 treatment |
|---|---|---|
| Core service | Mandatory application authority | Not replaceable through ordinary plugin selection |
| Built-in plugin | Feylore-maintained implementation | Registered and shipped with application |
| Bundled integration | Reviewed adapter around a dependency or supported service | Registered and shipped with application |
| Module extension | Module-owned implementation or task | Registered through shared contracts |
| Declarative theme | Validated presentation configuration and approved assets | Supported through existing theme architecture, subject to audit |
| External executable plugin | Independently installed executable implementation | V2; not loadable in V1 |

Capability families include discovery adapters, media classification and extraction, identifier parsing, metadata providers, reconciliation strategies, format conversion, validation, enhancement, artwork processing, naming strategies, storage adapters, file writers, background tasks and themes. A family is not a promise that every format or backend has an implementation in V1. A plugin may expose several families; enabling one does not automatically enable the others.

For example, an EPUB converter and an EPUB Media Overlay generator may be capabilities of the same Storyteller integration. They have separate contracts, configuration, compatibility and acceptance gates. A metadata provider may independently expose remote search, identifier lookup and local dataset lookup. The provider's upstream identity remains shared for reconciliation and budgets.

## 4. Package boundaries and dependency ownership

Organize implementation packages around capabilities or coherent integration owners, not a single growing pipeline service. A package should expose a manifest, registration entry point, typed handlers, configuration schemas, adapters, fixtures and tests. Shared domain types and extension SDK contracts belong in stable shared packages. Avoid imports from private implementation paths across extensions.

The orchestrator depends on the registry and contract types. Integration adapters depend on their external libraries, not vice versa. Keep heavy dependencies out of the API process where feasible; worker-only handlers should not inflate normal browsing startup or frontend bundles. Dependency versions are pinned through the existing workspace and lockfile. Review licenses, transitive dependencies, native binaries, supported platforms, container size and maintenance status before bundling.

A conceptual package layout (not a mandated repository path):

```text
extension-owner/
  manifest
  register
  capabilities/
  config/
  adapters/
  tests/
shared-contracts/
registry/
core-domain-services/
```

Do not introduce a new package manager or require a separate container for every processor. A lightweight internal adapter is sufficient when its contract is independently testable. Process isolation for expensive or unreliable dependencies may be useful in V1, but is not a substitute for the future untrusted-code security model.

## 5. Manifest and capability declarations

Every extension declares a stable namespaced ID, display name, description, implementation version, owner, supported host/contract versions, license information, dependencies, capabilities and availability conditions. IDs must not depend on package paths, display names or localized labels. Versioned configuration schemas define defaults and validation; secrets are referenced rather than embedded.

Each capability declares its own stable ID, contract ID/version, supported modules and formats, operation and hook positions where applicable, required and produced artifacts, configuration schema, resource class, permissions, mutation behavior, progress semantics, cancellation/retry/checkpoint support, compatibility constraints and optional health checks. Task capabilities additionally declare trigger types, overlap keys, destructive behavior and unattended scheduling eligibility per TASKS_AND_JOBS.md.

Illustrative TypeScript-like declaration; exact names and schema library require repository audit:

```ts
interface CapabilityDeclaration {
  id: string;
  contract: { id: string; version: string };
  modules: string[];
  inputFormats: string[];
  outputFormats: string[];
  positions: ('before' | 'primary' | 'after')[];
  requiresArtifacts: string[];
  producesArtifacts: string[];
  configSchema: SchemaReference;
  permissions: PermissionDeclaration[];
  resources: ResourceDeclaration;
  execution: ExecutionDeclaration;
  compatibility: CompatibilityDeclaration;
}
```

Non-pipeline capabilities omit stage positions and use their own contract-specific fields. Manifest declarations describe requested authority, not granted authority. The registry validates declarations and domain-specific constraints. A manifest cannot declare a new mandatory stage or weaken a core invariant.

## 6. Registry, availability and resolution

Register trusted definitions deterministically during startup. Validate IDs, contract versions, schemas, dependencies and handler availability before exposing selectable capabilities. Detect duplicate IDs and dependency cycles; do not resolve collisions by registration order. Required core capability failures must produce explicit startup/readiness errors; optional integration failures should be isolated where safe so unrelated library functionality remains available.

Separate installed, compatible, enabled, configured, healthy and selected states. An installed integration may be disabled or unavailable. A capability can be enabled without being selected by any profile. Temporary provider failure does not uninstall an integration. API and worker processes must agree on executable contract and implementation versions before dispatch.

Resolve an operation against the effective profile, module, actual format, declared artifacts, current availability and permission constraints. Persist the resolved capability IDs and versions with the work plan. A route with no compatible implementation is skipped only if policy permits skipping that operation; otherwise hold for review or mark blocked. Defaults apply to new or explicitly reset configurations, not to existing selections silently.

Expose registry queries for compatible capabilities, dependency explanations, configuration schema and availability reasons. Frontend and domain services consume these queries rather than maintaining divergent hardcoded lists. Cache immutable declarations where useful; invalidate on configuration or lifecycle changes.

## 7. Ingestion integration and ordering

INGESTION.md defines ten fixed stages. Each stage may contain multiple operations and mandatory core checks. For each operation and route, administrators select one primary or replacement implementation, with zero or more explicitly ordered Before and After hooks. A replacement occupies the primary slot; it does not execute in addition to the previous primary unless an independently supported hook is explicitly configured.

```text
Core preconditions
  -> Before hook 1 -> Before hook 2
  -> selected Primary / Replacement
  -> After hook 1 -> After hook 2
  -> core validation -> durable checkpoint
```

Validate artifact dependencies, positions, compatibility, permissions and cycles before saving a profile and again when resolving execution. Never silently reorder administrator choices to satisfy dependencies. Explain the conflict and allow correction. Independent operations may execute concurrently only when the orchestrator can prove their dependencies and mutation scopes permit it. Hooks are not an unrestricted event bus and may not bypass stage gates.

File-type-specific selection is essential: EPUB, PDF, comics and audio may have different processing policies and implementations even within one module. Reuse profile precedence from INGESTION.md. A plugin is not required to process every file, and unsupported capabilities must not be invoked merely because the plugin is enabled.

An explicitly configured compatible fallback may be used under policy. Record the failure, fallback identity and resulting outcome. Do not silently treat fallback or failed optional processing as full success. Required validation cannot be skipped through a fallback. Intentional policy skips remain distinct from failures.

## 8. Execution context, artifacts and results

Handlers receive a bounded context containing authorized subject references, typed input artifacts, validated configuration, task correlation, cancellation signal, progress reporter and approved service interfaces. Avoid passing unrestricted database clients, global application containers or arbitrary filesystem roots into new handlers. V1 bundled code remains trusted; interface discipline is not a security sandbox.

Artifacts identify representations, temporary outputs, metadata candidates or plans through controlled references. Declare format, ownership, lifecycle and verification requirements. Large media must be streamed or referenced rather than copied into queue payloads or held entirely in memory. Use approved temporary storage and capacity reservations. Processors return outputs and diagnostics, not direct canonical state transitions.

Results distinguish success, intentional skip, deferred, retryable failure, permanent failure, blocked and review-required conditions. Domain orchestrators map these to item/task outcomes. Include machine-readable error codes, safe human-readable diagnostics, produced artifacts, warnings and checkpoint references as appropriate. No secrets or raw sensitive payloads in logs.

The core validates output structure, format, containment and permissions before accepting results. A converter cannot mark its own output as durably registered. A metadata provider cannot directly overwrite protected fields. A storage adapter cannot retire the source independently. A theme cannot change authorization behavior.

## 9. Configuration, profiles and administration

Separate global plugin availability, shared integration settings, capability settings and route-specific overrides. Provider credentials and budgets remain in Metadata; mount permissions and naming remain in Storage; scheduling and worker limits remain in Tasks & Jobs. Ingestion stage pages own implementation selection, ordering and applicable operation settings. Plugins administration owns extension inventory, compatibility, capability enablement and lifecycle.

Use schema-driven configuration controls where practical, with specialized editors for complex settings. Validate server-side regardless of UI. Provide descriptions, defaults, constraints, supported formats and meaningful error messages. Unknown or obsolete settings must not silently alter behavior. Support versioned migrations and previews for changes. Store references to shared settings rather than duplicate secrets.

The Plugins overview should show installed extensions, origin, version, capabilities, compatibility, health, configuration status, selected profiles, active tasks and dependent schedules. Capability detail should explain permissions, resource needs, supported contracts, usage and diagnostic history. Stage pages should show explicit Before, Primary/Replacement and After tags and reorder controls. Show why a candidate is unavailable rather than offering incompatible selections as if valid.

Configuration exports include stable IDs, versions and nonsecret settings. Import validates dependencies and reports missing capabilities; it must not install code or activate destructive permissions automatically. Clone and dry-run support reuse the same validation path. Future setup wizard presets select registered capabilities through these APIs, not separate setup-only logic.

## 10. Permissions and trust boundaries

Permissions are declared per capability and constrained by host support, administrator grants, actor authorization, effective policy, mount ownership and current safety restrictions. Use least privilege. Examples include reading an authorized input, writing temporary artifacts, requesting metadata lookup, proposing canonical metadata changes, requesting file writeback, scheduling a registered task and using approved network endpoints.

| Authority | Enforcement owner |
|---|---|
| Canonical metadata updates and field protection | Metadata service |
| Source access, destination paths and mutation | Storage service |
| Provider budgets, credentials and cache | Metadata gateway |
| Scheduling, execution and resource limits | Tasks & Jobs |
| Ingestion checkpoints and publication | Ingestion/core library services |
| User access and administrative authorization | Core authorization |

Revalidate current permissions before side effects; a historical configuration snapshot cannot preserve revoked authority. External read-only mounts remain read-only even if a plugin requests mutation. A plugin may propose a writeback or deletion plan, but core decides and performs or authorizes the operation. Do not expose unrestricted credentials, shell execution, arbitrary URL fetches or database mutation as generic plugin permissions.

V1 trusted code is reviewed and deployed with the application. Enforce OS/container least privilege and read-only mounts where feasible, but do not claim that a TypeScript interface or manifest isolates malicious in-process code. Future external executable loading requires a separate enforceable trust boundary, not merely additional checkboxes.

## 11. Metadata and storage capabilities

Metadata providers return candidates and evidence, not final canonical values. Register upstream identity so local datasets, cache and live API responses from one provider do not become multiple votes. Use shared gateway controls, rate limits, cache, circuit breakers and bulk policies. Normalize through canonical genre/language aliases, respect consensus or weighted strategy, protect user edits and record provenance. Reconciliation strategies may be replaceable only within core validation and authority constraints.

Dataset adapters declare supported source versions, formats, download manifests, mirrors, indexing and validation requirements. Use the shared dataset lifecycle, staged activation and task platform. A custom mirror is a data source, not executable plugin installation. Validate licensing and provider terms before enabling distribution or automatic retrieval.

Storage capabilities may propose discovery, naming, transfer, verification and derivative operations. Core owns path containment, reservations, durable intent, integrity checks, canonical registration and source retirement. Respect optional hashing, mount-specific hardlink policy and external manager ownership. Never modify shared hardlinked bytes in place. Do not infer remote storage support from the existence of an adapter contract.

## 12. Tasks, resources and recovery

Register plugin-owned tasks through the shared task registry. Use stable task IDs and versioned input schemas; do not accept arbitrary handler names or executable paths as parameters. All work enters shared pg-boss execution and resource admission when asynchronous. A plugin may request follow-up work through approved APIs but cannot create its own unmanaged recurring scheduler or bypass global concurrency and provider budgets.

Declare resource class and estimated needs, including CPU, memory, temporary disk, network and external dependency limits. The platform enforces actual admission, priorities, overlap rules and host presets. Processors report progress at meaningful bounded intervals; avoid one database write per byte or excessive logs per file. Cancellation is cooperative at safe boundaries; unsupported cancellation must be declared and handled by the platform.

Retries use classified errors and durable checkpoints. Side effects must be idempotent or recoverable using domain intents. Record implementation and contract versions for each attempt. After a worker restart, resume only with compatible handlers and valid artifacts. If compatibility is unavailable, block with an actionable reason rather than replaying unknown code. Active work must drain or recover safely before removal or incompatible upgrade.

## 13. Lifecycle, upgrades and compatibility

V1 installation means application deployment of reviewed bundled implementations, not runtime package download. Enablement is an administrative configuration action. Disabling a capability prevents new selection or dispatch according to policy; identify dependent profiles, schedules and active work before applying changes. Allow safe drain or explicit cancellation/recovery. Preserve historical provenance and configuration references needed for diagnosis.

Version contracts independently from implementation releases. Define compatibility explicitly; semantic version labels alone are insufficient evidence. Additive compatible changes may be accepted after tests; breaking changes require a new contract version or adapter. Configuration migrations must be deterministic, validated and reversible where practical. Do not silently reinterpret old snapshots. Keep previous usable configuration until migration succeeds.

An application upgrade should check active jobs, persisted selections and schedules for incompatible capabilities. Report blocked dependencies and migration actions. Rollback must account for database/configuration compatibility and already-produced artifacts; do not promise rollback of arbitrary side effects. Preserve user media and canonical records when a plugin is removed. Cleanup of owned temporary artifacts follows Storage policy and active references.

Health checks distinguish missing dependencies, invalid configuration, permission denial, provider outage and unsupported format. Use shared diagnostics and backoff; avoid expensive checks on every request. A disabled or unhealthy integration must not degrade unrelated browsing, reading or playback.

## 14. Themes and presentation extensions

Themes are a separate capability family with presentation-only authority. Reuse the existing theme identity, instance default, user override and system/light/dark behavior rather than introducing a second preference system. Audit existing theme registration and fallback behavior before changing it. A theme may provide validated tokens, approved assets and supported presentation variants; it must not modify canonical media, access credentials, register arbitrary backend handlers or change authorization.

Prefer declarative theme packages with stable identity, version, compatibility and asset validation. Define allowed tokens and asset types, size limits, accessibility checks and fallback behavior. Do not permit arbitrary script injection or unreviewed executable frontend bundles through V1 theme import. Any existing custom CSS capability requires explicit review of network requests, data exposure and isolation; this specification does not assume it exists or authorize arbitrary CSS.

Unavailable or incompatible themes fall back to a valid built-in theme without losing the user's stored preference unnecessarily. Instance defaults and user selections remain independently configurable. Test light/dark/system, mobile layouts, contrast, keyboard focus, reload and recovery from missing assets. Theme previews must not change other users' preferences. Theme distribution beyond supported declarative assets is future scope.

## 15. Storyteller integration acceptance

Storyteller is the intended initial default for supported EPUB conversion and media overlay operations after technical acceptance, not an unconditional dependency. Investigate whether its relevant functionality can be consumed as a library, executable adapter or service and select the smallest supported integration boundary. Review license, dependencies, resource needs, supported input/output formats and deployment constraints.

Register conversion and alignment/Media Overlay capabilities independently. Target EPUB 3.3 normalization for applicable book profiles; validate actual output against the target rather than trusting a version string. Preserve original files according to policy and verify generated representations before publication. Skip already compliant inputs when configured and when validation supports that decision. Media Overlay generation must preserve text/audio relationships and produce valid, usable output; optional enhancement failure follows the profile's partial/deferred/review rules.

Test representative EPUB 2/3 inputs, malformed and unsupported files, existing compliant files, multilingual content, navigation, images, fonts, accessibility metadata, audio alignment and reader compatibility. Verify cancellation, memory/temp disk use, repeat execution, failure recovery and output integrity. Do not assume Storyteller supports every listed scenario; unsupported capabilities remain unavailable or require another implementation. Advanced TOC stripping/regeneration remains V2. Promote only verified capabilities to defaults and allow administrators to choose alternatives or skip optional operations.

## 16. Observability, testing and developer workflow

Use shared structured logs and task correlation. Record plugin/capability ID, implementation and contract version, effective nonsecret configuration fingerprint, task/batch/item/stage references, duration, outcome, resource observations and safe error codes. Retain unresolved diagnostics according to domain retention policies. Avoid duplicate logging infrastructure and high-cardinality metric labels containing individual file paths or IDs.

Provide contract test fixtures and a registration validation harness. Test handlers independently of the full pipeline, then test domain integration, policy enforcement and recovery. Include malformed inputs, invalid outputs, permission denial, missing dependencies, cancellation, duplicate execution, version mismatch and resource exhaustion. Test that replacing a converter through configuration requires no orchestrator code changes. Use representative open media fixtures and document licensing.

Review dependencies and manifests in normal CI. Validate configuration schemas, stable IDs, compatibility declarations and registration determinism. Test API/worker agreement and migration of persisted selections. A capability is not production-ready solely because it registers successfully; its domain acceptance tests must pass. Document supported formats and known limitations rather than advertise unverified support.

## 17. V2 external executable extension foundation

V1 should preserve versioned serializable contracts, stable IDs, explicit capabilities, bounded context, artifact references and permission declarations so future external implementations need not depend on private application internals. Do not implement a general-purpose loader merely to demonstrate extensibility.

Before V2 executable installation, design and test isolation (process/container or another enforceable runtime), authenticated IPC, restricted filesystem and network access, scoped credentials, resource quotas, cancellation, crash containment, package integrity and provenance, dependency policy, compatibility negotiation, installation approval, upgrade/rollback and revocation. Treat signatures as provenance/integrity evidence, not proof of safety. External code must not run with unrestricted application database or host access. Marketplace, discovery, distribution and automatic updates are separate future decisions.

Future judgment-assistance or MCP integrations may propose batch-level review decisions within explicit scope; they must not override user presets, independently perform pipeline work or bypass provider controls. No V1 execution authority is granted to such integrations. Advanced conversion operations, arbitrary UI extensions and new remote storage backends require separate scope decisions.

## 18. Acceptance and release gates

| Scenario | Required result |
|---|---|
| Register two compatible EPUB converters | Select either by profile without changing orchestrator code |
| One integration exposes conversion and alignment | Enable/configure each independently |
| Multiple Before and After hooks | Execute exactly in validated administrator order |
| Missing artifact or dependency cycle | Reject configuration with actionable explanation |
| Different EPUB/PDF/comic policies | Resolve only compatible capabilities for each input |
| Plugin requests unauthorized mount mutation | Core denies operation; source remains unchanged |
| Metadata provider attempts protected-field overwrite | Canonical user value remains authoritative |
| Same upstream local/cache/API results | Shared budget and one reconciliation vote |
| Plugin schedules heavy work | Shared pg-boss resource and overlap limits apply |
| Worker dies during conversion | Recover from valid checkpoint without duplicate publication |
| Disable selected capability | Identify dependencies and block new incompatible dispatch safely |
| Upgrade with incompatible active jobs | Drain, migrate or block explicitly; no silent substitution |
| Invalid output or malicious path | Reject before canonical commit or source retirement |
| Export/import profile with missing plugin | Report missing dependency; no executable installation |
| Missing or incompatible theme | Safe built-in fallback; authorization unaffected |
| Storyteller output fails EPUB validation | Do not promote output or default capability |
| Large mixed import with failing optional plugin | Unrelated items progress; bounded retries and diagnostics |
| Attempt arbitrary executable upload in V1 | Reject; no runtime loading path |

Cross-reference ING-05 for registry and processor architecture, stage-specific ING requirements for concrete implementations, and TASK-14 for task registration. Existing functionality should be verified or extended before creating replacements. Add missing theme or lifecycle requirements to the master backlog after repository audit; this specification does not mark any implementation complete.

## 19. Scope and verification

V1 includes plugin-native internal architecture, registered built-in processors, bundled integrations, versioned capability contracts, file-type selection, ordered hooks, configuration and compatibility validation, provenance, shared task registration and supported declarative theme foundations. Storyteller is conditional on acceptance. Arbitrary external executable loading, marketplace/distribution, untrusted frontend execution and advanced judgment-assistance are future scope.

Technical verification remains required for existing registry and theme architecture, package layout, configuration schema tooling, provider contracts, Storyteller integration model and license, worker compatibility, capability migrations and actual format coverage. The manifest shape, availability state model, configuration migration mechanics and permission vocabulary in this document are proposed implementation designs, not verified repository APIs. No existing source or companion document is changed by this specification.

## Registered administration selections

Wave A adds schema-backed selection and supported hook ordering for existing registered extraction and conversion operations. CapabilityRegistry enforces availability, positions, dependencies, configuration and adjacent input/output contracts. [Evidence](ADMINISTRATION-WAVE-A.md). No external code installation or plugin-discovery system is introduced.

## Wave C bundled discovery and lifecycle

[Wave C evidence and limits](ADMINISTRATION-WAVE-C.md) supersede the earlier discovery-placeholder statement for an informational bundled catalog. `PluginAdministration` projects the runtime registry, authoritative provider configuration and task references; themes use the existing theme registry. Inventory is not a separate hardcoded capability list. Impact previews and revision checks guard supported disablement; live selection/admission and safe execution boundaries reject disabled implementations, preserve media/provenance and expose owning-domain recovery. Required conformance/integrity/publication gates remain nonreplaceable. Optional Storyteller absence and its distribution licensing gate remain explicit. Remote marketplaces, runtime executable installation, dynamic code loading, model downloads and third-party theme installation are not implemented.
