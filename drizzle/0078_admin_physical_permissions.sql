-- Keep the administrator role's full-permission matrix current on upgrades.
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'admin'
  AND p.key IN (
    'media.reference.create',
    'media.physical.manage',
    'media.import.collection'
  )
ON CONFLICT (role_id, permission_id) DO NOTHING;
