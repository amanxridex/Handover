-- Migration 034: Raise VIP 1..10 Profile Level Thresholds 5x (VIP 2 starts at 250,000 diamonds)

create or replace function public.compute_profile_level_from_xp(p_xp bigint)
returns integer
language sql
immutable
as $$
  select case
    when coalesce(p_xp, 0) >= 50000000 then 10 -- VIP 10
    when coalesce(p_xp, 0) >= 30000000 then 9  -- VIP 9
    when coalesce(p_xp, 0) >= 17500000 then 8  -- VIP 8
    when coalesce(p_xp, 0) >= 10000000 then 7  -- VIP 7
    when coalesce(p_xp, 0) >= 6000000  then 6  -- VIP 6
    when coalesce(p_xp, 0) >= 3500000  then 5  -- VIP 5
    when coalesce(p_xp, 0) >= 1750000  then 4  -- VIP 4
    when coalesce(p_xp, 0) >= 750000   then 3  -- VIP 3
    when coalesce(p_xp, 0) >= 250000   then 2  -- VIP 2
    else 1                                     -- VIP 1
  end;
$$;

grant execute on function public.compute_profile_level_from_xp(bigint) to anon, authenticated;

-- Recompute stored profile_level for all existing profiles under the new 5x thresholds
do $$
begin
  perform set_config('handover.trusted_rpc', '1', true);
  update public.profiles
  set profile_level = public.compute_profile_level_from_xp(coalesce(gifting_xp, 0))
  where profile_level is distinct from public.compute_profile_level_from_xp(coalesce(gifting_xp, 0));
end;
$$;
