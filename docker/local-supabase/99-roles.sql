\set pgpass `echo "$POSTGRES_PASSWORD"`
SELECT format('ALTER USER %I WITH PASSWORD %L;', rolname, :'pgpass')
FROM pg_roles
WHERE rolname IN (
  'authenticator',
  'supabase_auth_admin',
  'supabase_storage_admin',
  'supabase_functions_admin'
)
\gexec

SELECT format('ALTER FUNCTION auth.%I() OWNER TO supabase_auth_admin;', p.proname)
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_roles r ON r.oid = p.proowner
WHERE n.nspname = 'auth'
  AND p.proname IN ('uid', 'role', 'email')
  AND p.pronargs = 0
  AND r.rolname <> 'supabase_auth_admin'
  AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin')
\gexec
