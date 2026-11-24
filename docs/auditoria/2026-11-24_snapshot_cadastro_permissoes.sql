-- Snapshot SOMENTE LEITURA do banco real (schema totum_system) para comparar com a baseline.
-- Não altera nada. Rodar no SQL Editor do Studio (supa.grupototum.com) e colar o JSON de volta.
WITH t(name) AS (
  SELECT unnest(ARRAY[
    'banks','bank_accounts','cost_centers','financial_categories','expense_types','client_types',
    'contract_types','plans','project_types','service_types','product_types','general_categories',
    'suppliers','partners','departments','tags','cancellation_reasons','delinquency_reasons',
    'delay_reasons','revenue_types','roles','profiles','user_roles','audit_logs','organizations'])
)
SELECT jsonb_pretty(jsonb_build_object(
  'columns', (
    SELECT jsonb_object_agg(tn, cols) FROM (
      SELECT c.table_name AS tn,
             jsonb_agg(c.column_name || ':' || c.udt_name
                       || CASE WHEN c.is_nullable = 'NO' THEN ':notnull' ELSE '' END
                       || CASE WHEN c.column_default IS NOT NULL THEN ':default' ELSE '' END
                       ORDER BY c.ordinal_position) AS cols
      FROM information_schema.columns c
      WHERE c.table_schema = 'totum_system' AND c.table_name IN (SELECT name FROM t)
      GROUP BY c.table_name) s),
  'missing_tables', (
    SELECT jsonb_agg(name) FROM t
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.tables
                      WHERE table_schema = 'totum_system' AND table_name = t.name)),
  'rls_enabled', (
    SELECT jsonb_object_agg(c.relname, c.relrowsecurity)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'totum_system' AND c.relname IN (SELECT name FROM t)),
  'policies', (
    SELECT jsonb_agg(jsonb_build_object('table', tablename, 'name', policyname, 'cmd', cmd,
                                        'roles', roles, 'using', qual, 'check', with_check)
                     ORDER BY tablename, policyname)
    FROM pg_policies
    WHERE schemaname = 'totum_system' AND tablename IN (SELECT name FROM t)),
  'functions', (
    SELECT jsonb_agg(jsonb_build_object('name', p.proname,
                                        'args', pg_get_function_identity_arguments(p.oid),
                                        'security_definer', p.prosecdef, 'config', p.proconfig))
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'totum_system'
      AND p.proname IN ('handle_new_user','is_admin','is_master_user','get_user_organization_id',
                        'get_user_permissions','has_permission','has_role','has_any_admin','log_audit')),
  'handle_new_user_src', (
    SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'totum_system' AND p.proname = 'handle_new_user' LIMIT 1),
  'auth_users_triggers', (
    SELECT jsonb_agg(jsonb_build_object('name', tgname, 'def', pg_get_triggerdef(oid)))
    FROM pg_trigger WHERE tgrelid = 'auth.users'::regclass AND NOT tgisinternal),
  'counts', jsonb_build_object(
    'profiles_sem_org', (SELECT count(*) FROM totum_system.profiles WHERE organization_id IS NULL),
    'profiles_master', (SELECT count(*) FROM totum_system.profiles WHERE is_master),
    'user_roles_sem_org', (SELECT count(*) FROM totum_system.user_roles WHERE organization_id IS NULL),
    'user_roles_admin', (SELECT count(*) FROM totum_system.user_roles WHERE role::text = 'admin'),
    'organizations', (SELECT count(*) FROM totum_system.organizations))
)) AS snapshot;
