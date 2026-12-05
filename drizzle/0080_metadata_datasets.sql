CREATE TABLE metadata_datasets (
 id text PRIMARY KEY,
 provider_key text NOT NULL,
 dataset_key text NOT NULL,
 configuration jsonb NOT NULL DEFAULT '{}',
 active_version uuid,
 available jsonb,
 checked_at timestamptz,
 UNIQUE(provider_key,dataset_key)
);
CREATE TABLE metadata_dataset_versions (
 id uuid PRIMARY KEY,
 dataset_id text NOT NULL REFERENCES metadata_datasets(id),
 version text NOT NULL,
 implementation_version text NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','downloading','indexing','active','superseded','failed','cancelled','removed')),
 source jsonb NOT NULL,
 claim_token uuid,
 artifact text,
 bytes bigint NOT NULL DEFAULT 0,
 records bigint NOT NULL DEFAULT 0,
 index_bytes bigint NOT NULL DEFAULT 0,
 checkpoint bigint NOT NULL DEFAULT 0,
 verification jsonb,
 error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX metadata_dataset_versions_active ON metadata_dataset_versions(dataset_id) WHERE status='active';
CREATE UNIQUE INDEX metadata_dataset_versions_pending ON metadata_dataset_versions(dataset_id) WHERE status IN ('queued','downloading','indexing');
CREATE INDEX metadata_dataset_versions_status ON metadata_dataset_versions(status,updated_at);
CREATE TABLE metadata_dataset_records (
 version_id uuid NOT NULL REFERENCES metadata_dataset_versions(id) ON DELETE CASCADE,
 entity_id text NOT NULL,
 kind text NOT NULL,
 document jsonb NOT NULL,
 PRIMARY KEY(version_id,entity_id)
);
CREATE TABLE metadata_dataset_keys (
 version_id uuid NOT NULL,
 lookup_key text NOT NULL,
 entity_id text NOT NULL,
 PRIMARY KEY(version_id,lookup_key,entity_id),
 FOREIGN KEY(version_id,entity_id) REFERENCES metadata_dataset_records(version_id,entity_id) ON DELETE CASCADE
);
ALTER TABLE metadata_datasets ADD CONSTRAINT metadata_datasets_active_version_fk FOREIGN KEY(active_version) REFERENCES metadata_dataset_versions(id);
