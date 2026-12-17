-- Migration 025: Diamond Top-Up Store (INR Rupees + Stripe Checkout & Webhook Order Ledger)

create table if not exists public.diamond_topup_orders (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  pack_id text not null,
  diamonds_amount integer not null check (diamonds_amount > 0),
  bonus_diamonds integer not null default 0 check (bonus_diamonds >= 0),
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'inr',
  provider text not null default 'stripe',
  stripe_session_id text unique,
  stripe_payment_intent_id text,
  status text not null default 'pending' check (status in ('pending', 'paid', 'failed', 'expired')),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_diamond_topup_orders_profile_created
  on public.diamond_topup_orders (profile_id, created_at desc);

-- Canonical INR top-up packs table matching src/data/diamondTopupPacks.js & services/aws/stripeService.js
create or replace function public.topup_pack_details_inr(p_pack_id text)
returns table (
  pack_id text,
  diamonds_amount integer,
  bonus_diamonds integer,
  amount_paise integer,
  title text
)
language sql
immutable
as $$
  select v.pack_id, v.diamonds_amount, v.bonus_diamonds, v.amount_paise, v.title
  from (
    values
      ('starter_crate'::text,   500,     0,   4900, 'Starter Loot Crate'::text),
      ('spark_crate'::text,    1200,   200,   9900, 'Spark Loot Box'::text),
      ('royal_crate'::text,    3500,   700,  24900, 'Royal Treasure Chest'::text),
      ('mega_crate'::text,     8000,  1800,  49900, 'Mega Vault Crate'::text),
      ('dragon_crate'::text,  18000,  4500,  99900, 'Dragon Hoard Chest'::text),
      ('titan_crate'::text,   50000, 15000, 249900, 'Handover Titan Vault'::text)
  ) as v(pack_id, diamonds_amount, bonus_diamonds, amount_paise, title)
  where v.pack_id = lower(trim(coalesce(p_pack_id, '')));
$$;

-- Server-only atomic fulfillment: requires handover.stripe_server = '1' set by Stripe backend verifier/webhook
create or replace function public.fulfill_diamond_topup_order(
  p_order_id uuid default null,
  p_stripe_session_id text default null,
  p_payment_intent_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_ord public.diamond_topup_orders%rowtype;
  v_cur_bal integer := 0;
  v_new_bal integer := 0;
begin
  if current_setting('handover.stripe_server', true) is distinct from '1' then
    raise exception 'STRIPE_SERVER_ONLY' using errcode = '42501';
  end if;

  if p_order_id is not null then
    select * into v_ord
    from public.diamond_topup_orders
    where id = p_order_id
    for update;
  elsif nullif(trim(coalesce(p_stripe_session_id, '')), '') is not null then
    select * into v_ord
    from public.diamond_topup_orders
    where stripe_session_id = trim(p_stripe_session_id)
    for update;
  else
    return jsonb_build_object('ok', false, 'error', 'MISSING_ORDER_REF');
  end if;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  end if;

  if v_ord.status = 'paid' then
    select coalesce(diamonds, 0) into v_cur_bal
    from public.profiles
    where id = v_ord.profile_id;

    return jsonb_build_object(
      'ok', true,
      'already_fulfilled', true,
      'credited', 0,
      'order_id', v_ord.id,
      'profile_id', v_ord.profile_id,
      'pack_id', v_ord.pack_id,
      'diamonds_amount', v_ord.diamonds_amount,
      'amount_paise', v_ord.amount_paise,
      'diamonds', coalesce(v_cur_bal, 0)
    );
  end if;

  perform id from public.profiles where id = v_ord.profile_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'PROFILE_NOT_FOUND');
  end if;

  perform set_config('handover.trusted_rpc', '1', true);

  update public.profiles
  set diamonds = coalesce(diamonds, 0) + v_ord.diamonds_amount
  where id = v_ord.profile_id
  returning diamonds into v_new_bal;

  update public.diamond_topup_orders
  set status = 'paid',
      paid_at = now(),
      updated_at = now(),
      stripe_session_id = coalesce(nullif(trim(coalesce(p_stripe_session_id, '')), ''), stripe_session_id),
      stripe_payment_intent_id = coalesce(nullif(trim(coalesce(p_payment_intent_id, '')), ''), stripe_payment_intent_id)
  where id = v_ord.id;

  return jsonb_build_object(
    'ok', true,
    'already_fulfilled', false,
    'credited', v_ord.diamonds_amount,
    'order_id', v_ord.id,
    'profile_id', v_ord.profile_id,
    'pack_id', v_ord.pack_id,
    'diamonds_amount', v_ord.diamonds_amount,
    'amount_paise', v_ord.amount_paise,
    'diamonds', coalesce(v_new_bal, 0)
  );
end;
$$;

create or replace function public.get_my_diamond_topup_orders(
  p_session_token text,
  p_limit integer default 12
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_user_id uuid;
  v_bal integer := 0;
  v_orders jsonb := '[]'::jsonb;
  v_safe_limit integer := greatest(1, least(30, coalesce(p_limit, 12)));
begin
  v_user_id := public.verify_session_token(p_session_token);
  if v_user_id is null then
    raise exception 'UNAUTHORIZED' using errcode = '42501';
  end if;

  select coalesce(diamonds, 0) into v_bal
  from public.profiles
  where id = v_user_id;

  select coalesce(
    jsonb_agg(to_jsonb(t) order by t.created_at desc),
    '[]'::jsonb
  )
  into v_orders
  from (
    select
      o.id,
      o.pack_id,
      o.diamonds_amount,
      o.bonus_diamonds,
      o.amount_paise,
      o.currency,
      o.status,
      o.paid_at,
      o.created_at
    from public.diamond_topup_orders o
    where o.profile_id = v_user_id
    order by o.created_at desc
    limit v_safe_limit
  ) t;

  return jsonb_build_object(
    'ok', true,
    'diamonds', v_bal,
    'orders', v_orders
  );
end;
$$;

revoke all on function public.fulfill_diamond_topup_order(uuid, text, text) from public, anon, authenticated;
grant execute on function public.topup_pack_details_inr(text) to anon, authenticated;
grant execute on function public.get_my_diamond_topup_orders(text, integer) to anon, authenticated;
