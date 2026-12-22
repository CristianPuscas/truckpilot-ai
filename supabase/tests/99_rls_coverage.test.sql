begin;
create extension if not exists pgtap with schema extensions;

-- ---------------------------------------------------------------------------
-- 99_rls_coverage (Phase 7 security review): catalog-wide invariants that every
-- future migration must keep. Each check lists offenders, so a failure names them.
-- docs/SECURITY.md §"Database: RLS, grants, functions" describes the rules.
-- ---------------------------------------------------------------------------
select plan(27);

-- Tables in `public` that intentionally have RLS on and NO policies (service-role only).
create temp table rls_no_policy_allow (tablename text primary key) on commit drop;
insert into rls_no_policy_allow values
  ('auth_login_attempts');   -- login throttling; read/written only by the service role

-- Functions of extensions are not ours to judge.
create temp view own_functions as
  select p.oid, n.nspname, p.proname, p.oid::regprocedure::text as signature, p.prosecdef, p.proconfig, p.prorettype
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'app', 'demo')
     and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e');

-- ===========================================================================
-- Tables: RLS + policies
-- ===========================================================================
select is_empty(
  $$select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity$$,
  'every public table has row level security enabled');

select is_empty(
  $$select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)
       and c.relname not in (select tablename from rls_no_policy_allow)$$,
  'every public table has at least one policy (or is on the service-role-only allow-list)');

select is_empty(
  $$select a.tablename from rls_no_policy_allow a
     where exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = a.tablename)
        or not exists (select 1 from pg_tables t where t.schemaname = 'public' and t.tablename = a.tablename)
        or has_table_privilege('authenticated', ('public.' || a.tablename)::regclass, 'SELECT, INSERT, UPDATE, DELETE')$$,
  'allow-listed tables exist, have no policies and no grants to authenticated');

select is_empty(
  $$select p.tablename || '.' || p.policyname from pg_policies p
     where p.schemaname in ('public', 'storage') and ('anon' = any (p.roles) or 'public' = any (p.roles))$$,
  'no policy targets anon or PUBLIC (policies are for authenticated only)');

select is_empty(
  $$select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('app', 'demo') and c.relkind in ('r', 'p') and not c.relrowsecurity
       and (has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
            or has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE'))$$,
  'internal (app / demo) tables without RLS are not granted to anon / authenticated');

-- ===========================================================================
-- Views
-- ===========================================================================
select is_empty(
  $$select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'v'
       and not coalesce('security_invoker=true' = any (c.reloptions), false)$$,
  'every public view is security_invoker (RLS of the querying user applies)');

select is_empty(
  $$select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'm'
       and (has_table_privilege('authenticated', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'SELECT'))$$,
  'no materialized view (which cannot have RLS) is readable through the Data API');

-- ===========================================================================
-- Functions
-- ===========================================================================
select is_empty(
  $$select signature from own_functions
     where prosecdef and not coalesce('search_path=""' = any (proconfig), false)$$,
  'every SECURITY DEFINER function pins an empty search_path');

select is_empty(
  $$select signature from own_functions
     where not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')$$,
  'every function (definer or invoker) pins its search_path');

select is_empty(
  $$select signature from own_functions where prosecdef and has_function_privilege('anon', oid, 'EXECUTE')$$,
  'no SECURITY DEFINER function is executable by anon');

select is_empty(
  $$select signature from own_functions where nspname = 'public' and has_function_privilege('anon', oid, 'EXECUTE')$$,
  'no public function (RPC) is executable by anon');

select is_empty(
  $$select signature from own_functions
     where prosecdef and prorettype = 'trigger'::regtype and has_function_privilege('anon', oid, 'EXECUTE')$$,
  'trigger functions are not executable by anon');

-- ===========================================================================
-- Grants
-- ===========================================================================
select is_empty(
  $$select n.nspname || '.' || c.relname || ' (' || c.relkind::text || ')'
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'app', 'demo')
       and case when c.relkind in ('r', 'p', 'v', 'm', 'f')
                then has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
                else false end$$,
  'anon has no privilege on any table or view');

select is_empty(
  $$select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'app', 'demo')
       and case when c.relkind = 'S' then has_sequence_privilege('anon', c.oid, 'USAGE, SELECT, UPDATE') else false end$$,
  'anon has no privilege on any sequence');

select is_empty(
  $$select nspname from pg_namespace where nspname in ('app', 'demo') and has_schema_privilege('anon', oid, 'USAGE')$$,
  'anon has no USAGE on the internal schemas');

select is_empty(
  $$select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and has_table_privilege('authenticated', c.oid, 'TRUNCATE, REFERENCES, TRIGGER')$$,
  'authenticated has no TRUNCATE / REFERENCES / TRIGGER (TRUNCATE bypasses RLS)');

select is_empty(
  $$select defaclobjtype::text from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace
     where n.nspname = 'public' and d.defaclrole = 'postgres'::regrole
       and exists (select 1 from aclexplode(d.defaclacl) a where a.grantee = 'anon'::regrole)$$,
  'default privileges for new public objects (owner postgres) grant nothing to anon');

-- ===========================================================================
-- Storage
-- ===========================================================================
select is_empty($$select id from storage.buckets where public$$, 'no public storage bucket');
select results_eq(
  $$select file_size_limit, allowed_mime_types::text[] from storage.buckets where id = 'documents'$$,
  $$values (20971520::bigint, array['application/pdf','image/jpeg','image/png','image/webp']::text[])$$,
  'documents bucket: 20 MB limit and the four allowed MIME types');
select ok((select relrowsecurity from pg_class where oid = 'storage.objects'::regclass), 'storage.objects has RLS');
select is(
  (select string_agg(policyname::text || ':' || cmd || ':' || array_to_string(roles, '|'), ', ' order by policyname)
     from pg_policies where schemaname = 'storage' and tablename = 'objects'),
  'docs_delete:DELETE:authenticated, docs_insert:INSERT:authenticated, docs_read:SELECT:authenticated',
  'storage.objects policies as designed: staff read, intent-bound insert, admin delete, no update');

-- ===========================================================================
-- Login throttling store: closed to the Data API roles, works for the service role
-- ===========================================================================
set local role authenticated;
select throws_ok($$select count(*) from public.auth_login_attempts$$, '42501', null,
  'authenticated cannot read login attempts');
select throws_ok($$select public.login_throttle_check('x@example.test', '203.0.113.1', 5, 900)$$, '42501', null,
  'authenticated cannot call the throttle check');
reset role;

set local role service_role;
select is(public.login_throttle_check('throttle@tests.truckpilot.test', '203.0.113.9', 3, 900), 0,
  'throttle: a fresh email + IP is allowed');
select public.login_throttle_record('Throttle@Tests.truckpilot.test ', '203.0.113.9', false) from generate_series(1, 3);
select cmp_ok(public.login_throttle_check('throttle@tests.truckpilot.test', '203.0.113.9', 3, 900), '>', 850,
  'throttle: 3 failures (email normalized) block that email + IP for about the window');
select is(public.login_throttle_check('throttle@tests.truckpilot.test', '198.51.100.1', 3, 900), 0,
  'throttle: the same email from another IP is still allowed (below the per-email limit)');
select public.login_throttle_record('throttle@tests.truckpilot.test', '203.0.113.9', true);
select is(public.login_throttle_check('throttle@tests.truckpilot.test', '203.0.113.9', 3, 900), 0,
  'throttle: a successful sign-in clears the failures for that email + IP');
reset role;

select * from finish();
rollback;
