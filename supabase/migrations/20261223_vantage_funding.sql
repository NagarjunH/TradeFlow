-- One scoped, replaceable snapshot per authenticated profile. No balance backfill:
-- the previous initial_capital may have been edited or derived from incomplete history.
alter table public.profiles
  add column if not exists vantage_funding jsonb,
  add column if not exists vantage_balance_at timestamptz;

comment on column public.profiles.vantage_funding is
  'Latest Vantage All Types totals in integer cents, with inclusive range, currency and sync time. Never add to initial_capital.';
