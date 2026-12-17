-- Migration 047: Extend VIP levels to VIP 1..12 and support VIP 1..12 INR Stripe purchases

create or replace function public.compute_profile_level_from_xp(p_xp bigint)
returns integer
language sql
immutable
as $$
  select case
    when coalesce(p_xp, 0) >= 120000000 then 12 -- VIP 12
    when coalesce(p_xp, 0) >= 80000000  then 11 -- VIP 11
    when coalesce(p_xp, 0) >= 50000000  then 10 -- VIP 10
    when coalesce(p_xp, 0) >= 30000000  then 9  -- VIP 9
    when coalesce(p_xp, 0) >= 17500000  then 8  -- VIP 8
    when coalesce(p_xp, 0) >= 10000000  then 7  -- VIP 7
    when coalesce(p_xp, 0) >= 6000000   then 6  -- VIP 6
    when coalesce(p_xp, 0) >= 3500000   then 5  -- VIP 5
    when coalesce(p_xp, 0) >= 1750000   then 4  -- VIP 4
    when coalesce(p_xp, 0) >= 750000    then 3  -- VIP 3
    when coalesce(p_xp, 0) >= 250000    then 2  -- VIP 2
    else 1                                      -- VIP 1
  end;
$$;

grant execute on function public.compute_profile_level_from_xp(bigint) to anon, authenticated;

create or replace function public.min_xp_for_vip_level(p_level integer)
returns bigint
language sql
immutable
as $$
  select case greatest(1, least(12, coalesce(p_level, 1)))
    when 12 then 120000000::bigint
    when 11 then 80000000::bigint
    when 10 then 50000000::bigint
    when 9  then 30000000::bigint
    when 8  then 17500000::bigint
    when 7  then 10000000::bigint
    when 6  then 6000000::bigint
    when 5  then 3500000::bigint
    when 4  then 1750000::bigint
    when 3  then 750000::bigint
    when 2  then 250000::bigint
    else 0::bigint
  end;
$$;

grant execute on function public.min_xp_for_vip_level(integer) to anon, authenticated;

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
  v_vip_level integer := 0;
  v_vip_min_xp bigint := 0;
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

  if v_ord.pack_id ~ '^vip_[0-9]+$' then
    v_vip_level := greatest(1, least(12, substring(v_ord.pack_id from 5)::integer));
    v_vip_min_xp := public.min_xp_for_vip_level(v_vip_level);

    update public.profiles
    set gifting_xp = greatest(coalesce(gifting_xp, 0), v_vip_min_xp),
        profile_level = greatest(coalesce(profile_level, 1), v_vip_level),
        diamonds = coalesce(diamonds, 0) + greatest(0, coalesce(v_ord.diamonds_amount, 0))
    where id = v_ord.profile_id
    returning diamonds into v_new_bal;
  else
    update public.profiles
    set diamonds = coalesce(diamonds, 0) + v_ord.diamonds_amount
    where id = v_ord.profile_id
    returning diamonds into v_new_bal;
  end if;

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
    'vip_level', case when v_vip_level > 0 then v_vip_level else null end,
    'order_id', v_ord.id,
    'profile_id', v_ord.profile_id,
    'pack_id', v_ord.pack_id,
    'diamonds_amount', v_ord.diamonds_amount,
    'amount_paise', v_ord.amount_paise,
    'diamonds', coalesce(v_new_bal, 0)
  );
end;
$$;

revoke all on function public.fulfill_diamond_topup_order(uuid, text, text) from public, anon, authenticated;
grant execute on function public.fulfill_diamond_topup_order(uuid, text, text) to service_role;
