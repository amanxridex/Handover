-- 046_reward_assistant_dm.sql
-- System "Reward Assistant" profile & helper to send automatic Handover X Rewards DMs
-- whenever an admin grants diamonds, frames, or official tags.

do $$
begin
  perform set_config('handover.trusted_rpc', '1', true);
  insert into public.profiles (
    id,
    full_name,
    username,
    role,
    bio,
    onboarding_completed,
    equipped_frame_id,
    diamonds
  ) values (
    '00000000-0000-4000-8000-000000000001'::uuid,
    'Reward Assistant',
    'reward_assistant',
    'founder',
    'Official Handover X Rewards · Diamonds, Frames & Official Tags',
    true,
    'clockwork_support',
    0
  )
  on conflict (id) do update
  set
    full_name = 'Reward Assistant',
    username = 'reward_assistant',
    bio = 'Official Handover X Rewards · Diamonds, Frames & Official Tags',
    onboarding_completed = true,
    equipped_frame_id = 'clockwork_support';
end $$;

create or replace function public.send_reward_assistant_dm(
  p_recipient_id uuid,
  p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_sender_id uuid := '00000000-0000-4000-8000-000000000001'::uuid;
  v_clean text := left(trim(coalesce(p_body, '')), 1000);
  v_row public.direct_messages%rowtype;
begin
  if p_recipient_id is null or v_clean = '' or p_recipient_id = v_sender_id then
    return jsonb_build_object('ok', false);
  end if;

  if not exists (select 1 from public.profiles where id = p_recipient_id) then
    return jsonb_build_object('ok', false, 'error', 'RECIPIENT_NOT_FOUND');
  end if;

  perform set_config('handover.trusted_rpc', '1', true);
  insert into public.direct_messages (sender_id, recipient_id, body)
  values (v_sender_id, p_recipient_id, v_clean)
  returning * into v_row;

  return jsonb_build_object(
    'ok', true,
    'message', jsonb_build_object(
      'id', v_row.id,
      'senderId', v_sender_id,
      'recipientId', p_recipient_id,
      'body', v_row.body,
      'createdAt', v_row.created_at
    )
  );
end;
$$;
