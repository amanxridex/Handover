-- Migration 049: Rename @rajp to @madhav and ensure Official Support Room host is @madhav

do $$
declare
  v_madhav_id uuid;
begin
  perform set_config('handover.trusted_rpc', '1', true);

  select id into v_madhav_id
  from public.profiles
  where id = '728cdf34-0265-4503-915d-fc89bc949f14'::uuid
     or lower(username) in ('rajp', 'madhav')
  order by case when id = '728cdf34-0265-4503-915d-fc89bc949f14'::uuid then 0 else 1 end
  limit 1;

  if v_madhav_id is not null then
    update public.profiles
    set username = 'madhav'
    where id = v_madhav_id
      and lower(coalesce(username, '')) <> 'madhav';

    update public.audio_rooms
    set host_id = v_madhav_id
    where is_permanent = true
      and host_id is distinct from v_madhav_id;
  end if;
end;
$$;
