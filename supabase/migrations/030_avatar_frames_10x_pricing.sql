-- Migration 030: 10x Luxury Pricing for Animated Avatar Frames

create or replace function public.avatar_frame_price(p_frame_id text)
returns integer
language sql
immutable
as $$
  select case lower(trim(coalesce(p_frame_id, '')))
    when 'prism_halo' then 6000
    when 'cyber_circuit' then 9000
    when 'lightning_surge' then 12000
    when 'solar_flare' then 15000
    when 'neon_glitch' then 18000
    when 'golden_laurel' then 25000
    when 'galaxy_vortex' then 32000
    when 'void_eclipse' then 40000
    when 'audio_equalizer' then 50000
    when 'dragon_inferno' then 75000
    else null
  end;
$$;

grant execute on function public.avatar_frame_price(text) to anon, authenticated;
