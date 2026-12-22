alter table public.user_settings
  add column if not exists daily_trades_limit integer not null default 5
  check (daily_trades_limit between 1 and 5);
