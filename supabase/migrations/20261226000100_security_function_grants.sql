-- TruckPilot AI — Phase 7 security review: EXECUTE on SECURITY DEFINER functions
--
-- Finding (low, defense in depth): SECURITY DEFINER functions in the `app` schema were
-- created with PostgreSQL's default `EXECUTE TO PUBLIC`, so `anon` held EXECUTE on them
-- (has_function_privilege('anon', ...) = true). `anon` has no USAGE on schema `app` and the
-- schema is not exposed through the Data API, so they were not callable in practice; still,
-- the rule (docs/SECURITY.md) is: no SECURITY DEFINER function is executable by anon.
--
-- Fix: revoke EXECUTE from PUBLIC and anon on every SECURITY DEFINER function in app /
-- demo / public that anon can execute. Roles that had EXECUTE (directly or through PUBLIC)
-- keep it through an explicit grant, except trigger functions: PostgreSQL does not check
-- EXECUTE when a trigger fires, and a trigger function cannot be called directly.
-- supabase/tests/99_rls_coverage.test.sql keeps this true for future migrations.

do $$
declare
  r         record;
  v_auth    boolean;
  v_service boolean;
begin
  for r in
    select p.oid::regprocedure as fn, p.prorettype = 'trigger'::regtype as is_trigger
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('app', 'demo', 'public')
       and p.prosecdef
       and has_function_privilege('anon', p.oid, 'EXECUTE')
  loop
    v_auth    := has_function_privilege('authenticated', r.fn, 'EXECUTE');
    v_service := has_function_privilege('service_role', r.fn, 'EXECUTE');
    execute format('revoke execute on function %s from public, anon', r.fn);
    if not r.is_trigger then
      if v_auth then
        execute format('grant execute on function %s to authenticated', r.fn);
      end if;
      if v_service then
        execute format('grant execute on function %s to service_role', r.fn);
      end if;
    end if;
  end loop;
end
$$;
