-- Migration 013: Self-Hosted Event Outbox & Persistent Message Delivery/Read Receipts

create table if not exists public.event_outbox (
  id uuid primary key default gen_random_uuid(),
  topic text not null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'published', 'failed')),
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  published_at timestamptz
);

create index if not exists idx_event_outbox_pending
  on public.event_outbox (status, created_at asc)
  where status = 'pending';

create table if not exists public.message_receipts (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'sent' check (status in ('sent', 'delivered', 'read')),
  delivered_at timestamptz,
  read_at timestamptz,
  unique (message_id, recipient_id)
);

alter table public.event_outbox enable row level security;
alter table public.message_receipts enable row level security;
