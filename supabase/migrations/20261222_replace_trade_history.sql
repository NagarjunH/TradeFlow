-- Invoke as the signed-in user. RLS remains active and any error rolls back DELETE.
create or replace function public.replace_trade_history(rows jsonb)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
begin
  if owner_id is null or rows is null or jsonb_array_length(rows) = 0 then
    raise exception 'Signed-in user and non-empty history required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  delete from public.trades where user_id = owner_id;
  insert into public.trades (
    user_id, trade_number, trade_date, trade_time, pair, direction, lot_size,
    entry_price, sl_price, tp_price, pnl, r_multiple, pips, exit_type, trade_quality,
    emotion, execution, violation_reason, setup_type, htf_context, entry_reason,
    session, notes, chart_url
  )
  select owner_id, t.trade_number, t.trade_date, t.trade_time, t.pair, t.direction,
    t.lot_size, t.entry_price, t.sl_price, t.tp_price, t.pnl, t.r_multiple,
    t.pips, t.exit_type, t.trade_quality, t.emotion, t.execution, t.violation_reason,
    t.setup_type, t.htf_context, t.entry_reason, t.session, t.notes, t.chart_url
  from jsonb_populate_recordset(null::public.trades, rows) t;
end;
$$;
revoke execute on function public.replace_trade_history(jsonb) from public, anon;
grant execute on function public.replace_trade_history(jsonb) to authenticated;
