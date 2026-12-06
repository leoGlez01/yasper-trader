-- Existing customers stay under manual management. New monthly subscribers are
-- marked by the Stripe webhook and can then be automatically enforced.
alter table people
  add column if not exists access_management text not null default 'manual'
    check (access_management in ('manual', 'subscription')),
  add column if not exists legacy_member boolean;

update people
set legacy_member = true
where people.legacy_member is null
  and (
    people.telegram_user_id is not null
    or exists (
     select 1
     from purchases
     where purchases.person_id = people.id
       and purchases.status = 'paid'
       and purchases.stripe_subscription_id is null
       and (
         purchases.stripe_checkout_session_id is null
         or purchases.stripe_checkout_session_id not like 'cs_test_%'
       )
    )
  );

update people set legacy_member = false where legacy_member is null;

alter table people
  alter column legacy_member set default false,
  alter column legacy_member set not null;

alter table purchases
  add column if not exists last_grace_notice_at timestamptz,
  add column if not exists access_revoked_at timestamptz,
  add column if not exists payment_update_url text,
  add column if not exists livemode boolean not null default true;

create index if not exists purchases_grace_period_idx
  on purchases (status, last_payment_failed_at)
  where stripe_subscription_id is not null;

create table if not exists public.subscription_checkout_locks (
  email text primary key,
  person_id uuid not null references people(id) on delete cascade,
  lock_id text,
  expires_at timestamptz
);

create unique index if not exists subscription_checkout_lock_id_idx
  on public.subscription_checkout_locks (lock_id)
  where lock_id is not null;

alter table public.subscription_checkout_locks enable row level security;

create or replace function public.reserve_subscription_checkout(
  p_email text,
  p_person_id uuid,
  p_lock_id text,
  p_expires_at timestamptz
)
returns boolean
language sql
set search_path = public, pg_temp
as $$
  with reserved as (
    insert into subscription_checkout_locks (email, person_id, lock_id, expires_at)
    values (lower(trim(p_email)), p_person_id, p_lock_id, p_expires_at)
    on conflict (email) do update
      set person_id = excluded.person_id,
          lock_id = excluded.lock_id,
          expires_at = excluded.expires_at
      where subscription_checkout_locks.expires_at is null
         or subscription_checkout_locks.expires_at <= now()
    returning 1
  )
  select exists (select 1 from reserved);
$$;

revoke all on public.subscription_checkout_locks from anon, authenticated;
grant all on public.subscription_checkout_locks to service_role;
revoke all on function public.reserve_subscription_checkout(text, uuid, text, timestamptz) from public;
grant execute on function public.reserve_subscription_checkout(text, uuid, text, timestamptz) to service_role;
