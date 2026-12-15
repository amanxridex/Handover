-- Migration 010: Add phone number column to public.profiles

alter table public.profiles
  add column if not exists phone text;
