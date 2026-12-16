-- T1787: Supabase security advisories. Reasons, before/after list, owner steps and undo:
-- docs/avisos-supabase.md.
--
-- Production still has objects of the earlier develop schema that no migration here creates
-- (functions, policies and six tables). Every statement about them is guarded, so this file does
-- the same on an empty database and on Production. It changes no rows.

-- 1. Fixed search_path (lint 0011). Nothing else about these functions changes.
alter function public.cej_immutable() set search_path = public, pg_temp;
alter function public.cej_remember_previous_window() set search_path = public, pg_temp;
alter function public.cej_stamp_history_window() set search_path = public, pg_temp;
alter function public.prevent_payment_edits() set search_path = public, pg_temp;
alter function public.recompute_order_payment_summary() set search_path = public, pg_temp;

do $$ begin
  if to_regprocedure('public.prevent_order_pricing_edits_non_draft()') is not null then
    alter function public.prevent_order_pricing_edits_non_draft() set search_path = public, pg_temp;
  end if;

  -- 2. SECURITY DEFINER functions open to anon and authenticated (lints 0028 and 0029).
  -- A trigger fires without checking EXECUTE, so order history keeps being written.
  if to_regprocedure('public.log_order_status_history()') is not null then
    alter function public.log_order_status_history() set search_path = public, pg_temp;
    revoke all on function public.log_order_status_history() from public, anon, authenticated;
  end if;

  -- The earlier body copied `role` from the metadata the person signing up sends, so anyone could
  -- sign up as «owner». Every new profile is now a guest and an existing role is never changed:
  -- access comes only from company_memberships (cej_role).
  if to_regprocedure('public.handle_new_user()') is not null then
    create or replace function public.handle_new_user() returns trigger
    language plpgsql security definer set search_path = public, pg_temp as $fn$
    begin
      insert into public.profiles (id, email, full_name, role)
      values (
        new.id,
        new.email,
        coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
        'guest'
      )
      on conflict (id) do update set
        email = excluded.email,
        full_name = excluded.full_name,
        updated_at = now();
      return new;
    end $fn$;
    revoke all on function public.handle_new_user() from public, anon, authenticated;
  end if;
end $$;

-- 3. The four policies that trusted profiles.role. They ignored the company, so they go before
-- get_auth_role is closed (a policy needs EXECUTE on what it calls). The panel reads through
-- company_read and own_profile, and writes only through service-role commands.
drop policy if exists "profiles select_admin" on public.profiles;
drop policy if exists "customers select_authenticated" on public.customers;
drop policy if exists "orders select_admin" on public.orders;
drop policy if exists "orders insert_staff" on public.orders;

do $$ declare t text; begin
  if to_regprocedure('public.get_auth_role()') is not null then
    alter function public.get_auth_role() set search_path = public, pg_temp;
    revoke all on function public.get_auth_role() from public, anon, authenticated;
  end if;

  -- 4. Tables of the earlier schema that the app never reads, open to anon (lints 0026 and 0027).
  foreach t in array array['assets','employees','expense_categories','payment_methods',
    'service_status_legacy_map','vendors'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;
end $$;
