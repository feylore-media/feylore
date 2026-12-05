-- Wave A: Physical Media Permissions
-- Adds three new permissions for physical media management
-- and assigns them to appropriate roles

-- Insert new permissions
INSERT INTO permissions (id, key, description) VALUES
  (gen_random_uuid(), 'media.reference.create', 'Create global reference-only Works without digital files'),
  (gen_random_uuid(), 'media.physical.manage', 'Register and manage personal physical copies'),
  (gen_random_uuid(), 'media.import.collection', 'Import personal collection data (Goodreads, etc.)')
ON CONFLICT (key) DO NOTHING;

-- Assign media.reference.create to Curator
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'curator' AND p.key = 'media.reference.create'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Assign media.physical.manage to Curator
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'curator' AND p.key = 'media.physical.manage'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Assign media.import.collection to Curator
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'curator' AND p.key = 'media.import.collection'
ON CONFLICT (role_id, permission_id) DO NOTHING;

-- Assign media.physical.manage to Member
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r, permissions p
WHERE r.name = 'member' AND p.key = 'media.physical.manage'
ON CONFLICT (role_id, permission_id) DO NOTHING;
