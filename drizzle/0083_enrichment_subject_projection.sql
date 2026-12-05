CREATE INDEX ingest_items_enrichment_subject ON ingest_items(work_type,work_id) WHERE publication_state='published';
