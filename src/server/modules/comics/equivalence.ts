import type { Database } from "../../db/client.js";

// Only a validated byte-preserving conversion creates reciprocal lineage.
// A matching filename, position or page count is never sufficient.
export async function comicEquivalence(db: Database, rep: string) {
  const { rows } = await db.$client.query<{ source: string; child: string }>(
    `
 select original.id as source, derived.id as child
 from comic_representation_details d
 join representations r on r.id=d.representation_id
 join comic_representation_details peer on peer.representation_id=coalesce(d.archive_state->>'source',d.archive_state->>'converted')::uuid
 join representations other on other.id=peer.representation_id and other.manifestation_id=r.manifestation_id
 join representations original on original.id=coalesce(d.archive_state->>'source',peer.archive_state->>'source')::uuid
 join representations derived on derived.id=coalesce(d.archive_state->>'converted',peer.archive_state->>'converted')::uuid
 where r.id=$1 and r.domain_module='comics' and other.domain_module='comics'
 and original.id in (r.id,other.id) and derived.id in (r.id,other.id) and original.id<>derived.id
 and d.content_revision=peer.content_revision and d.content_revision=d.archive_state->>'revision'
 and d.content_revision=peer.archive_state->>'revision'
 and r.status='active' and other.status='active' and r.removed_at is null and other.removed_at is null
 and r.unavailable_at is null and other.unavailable_at is null`,
    [rep],
  );
  return rows[0];
}
