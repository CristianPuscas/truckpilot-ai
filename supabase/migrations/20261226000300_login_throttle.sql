-- TruckPilot AI — Phase 7: login throttling (docs/SECURITY.md §"Rate limits")
--
-- The app signs users in from the server (server action → GoTrue). GoTrue's own per-IP
-- rate limit therefore sees the app server's IP for every user, so it cannot tell one
-- attacker from the whole company. The app keeps its own failure counter instead:
--
--   * key: sha256(lower(trim(email))) + client IP (from the platform's X-Forwarded-For)
--   * a sign-in is refused BEFORE GoTrue is called when, inside the window
--     (default 15 min), there are >= max_failures (default 5) failures for this email
--     from this IP, or >= 4 x max_failures for this email from any IP, or
--     >= 10 x max_failures from this IP for any email (credential stuffing).
--   * a successful sign-in clears the failures for that email + IP.
--
-- The email is stored only as a SHA-256 hash. Rows older than one day are pruned on
-- every write. Only the service role can read or write (RLS on, no policies, no grants
-- for anon / authenticated); the server calls the two functions below through the
-- service-role client in src/server/services/login-throttle.ts.

create table public.auth_login_attempts (
  id           bigint generated always as identity primary key,
  email_hash   text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  ip           text not null check (char_length(ip) between 1 and 100),
  succeeded    boolean not null,
  attempted_at timestamptz not null default now()
);
create index auth_login_attempts_email_ip_idx on public.auth_login_attempts (email_hash, ip, attempted_at desc);
create index auth_login_attempts_email_idx on public.auth_login_attempts (email_hash, attempted_at desc);
create index auth_login_attempts_ip_idx on public.auth_login_attempts (ip, attempted_at desc);
create index auth_login_attempts_at_idx on public.auth_login_attempts (attempted_at);

alter table public.auth_login_attempts enable row level security;
revoke all on table public.auth_login_attempts from public, anon, authenticated;
grant select, insert, delete on table public.auth_login_attempts to service_role;
comment on table public.auth_login_attempts is
  'Phase 7 login throttling: failed / successful password sign-ins by sha256(email) + IP. Service role only (RLS on, no policies). Pruned after 1 day.';

create or replace function app.login_email_hash(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(lower(btrim(coalesce(p_email, ''))), 'UTF8')), 'hex')
$$;
revoke execute on function app.login_email_hash(text) from public, anon, authenticated;

-- Seconds until the next attempt is allowed (0 = allowed now).
create or replace function public.login_throttle_check(
  p_email          text,
  p_ip             text,
  p_max_failures   integer default 5,
  p_window_seconds integer default 900
)
returns integer
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_hash   text := app.login_email_hash(p_email);
  v_ip     text := left(coalesce(nullif(btrim(p_ip), ''), 'unknown'), 100);
  v_max    integer := greatest(coalesce(p_max_failures, 5), 1);
  v_window interval := make_interval(secs => least(greatest(coalesce(p_window_seconds, 900), 60), 86400));
  v_since  timestamptz := now() - v_window;
  v_wait   integer := 0;
  v_oldest timestamptz;
begin
  -- Per email + IP: the window restarts at the oldest failure still counted.
  select min(t.attempted_at) into v_oldest
    from (select a.attempted_at
            from public.auth_login_attempts a
           where a.email_hash = v_hash and a.ip = v_ip and not a.succeeded and a.attempted_at > v_since
           order by a.attempted_at desc
           limit v_max) t
   having count(*) >= v_max;
  if v_oldest is not null then
    v_wait := greatest(v_wait, ceil(extract(epoch from (v_oldest + v_window) - now()))::integer);
  end if;

  -- Per email from any IP (distributed guessing against one account).
  select min(t.attempted_at) into v_oldest
    from (select a.attempted_at
            from public.auth_login_attempts a
           where a.email_hash = v_hash and not a.succeeded and a.attempted_at > v_since
           order by a.attempted_at desc
           limit v_max * 4) t
   having count(*) >= v_max * 4;
  if v_oldest is not null then
    v_wait := greatest(v_wait, ceil(extract(epoch from (v_oldest + v_window) - now()))::integer);
  end if;

  -- Per IP for any email (credential stuffing from one source).
  select min(t.attempted_at) into v_oldest
    from (select a.attempted_at
            from public.auth_login_attempts a
           where a.ip = v_ip and not a.succeeded and a.attempted_at > v_since
           order by a.attempted_at desc
           limit v_max * 10) t
   having count(*) >= v_max * 10;
  if v_oldest is not null then
    v_wait := greatest(v_wait, ceil(extract(epoch from (v_oldest + v_window) - now()))::integer);
  end if;

  return greatest(v_wait, 0);
end
$$;

create or replace function public.login_throttle_record(p_email text, p_ip text, p_succeeded boolean)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_hash text := app.login_email_hash(p_email);
  v_ip   text := left(coalesce(nullif(btrim(p_ip), ''), 'unknown'), 100);
begin
  delete from public.auth_login_attempts a where a.attempted_at < now() - interval '1 day';
  if coalesce(p_succeeded, false) then
    delete from public.auth_login_attempts a where a.email_hash = v_hash and a.ip = v_ip and not a.succeeded;
  else
    insert into public.auth_login_attempts (email_hash, ip, succeeded) values (v_hash, v_ip, false);
  end if;
end
$$;

revoke all on function public.login_throttle_check(text, text, integer, integer) from public, anon, authenticated;
revoke all on function public.login_throttle_record(text, text, boolean) from public, anon, authenticated;
grant execute on function public.login_throttle_check(text, text, integer, integer) to service_role;
grant execute on function public.login_throttle_record(text, text, boolean) to service_role;
grant execute on function app.login_email_hash(text) to service_role;
comment on function public.login_throttle_check(text, text, integer, integer) is
  'Phase 7: seconds until a password sign-in for this email + IP is allowed again (0 = now). Service role only.';
comment on function public.login_throttle_record(text, text, boolean) is
  'Phase 7: records a failed sign-in (or clears failures for this email + IP after a success). Service role only.';
