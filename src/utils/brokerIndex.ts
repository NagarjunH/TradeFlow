import type { Trade } from '../db/db';

type Execution = Pick<Trade, 'date' | 'time' | 'pair' | 'order' | 'lotSize' | 'brokerTicketId'> &
  ({ pnl: number } | { netPnl: number });

function signature(t: Execution) {
  return [t.date, t.time.slice(0, 5), t.pair.replace('/', '').toUpperCase(), t.order,
    Number(t.lotSize).toFixed(3), Number('netPnl' in t ? t.netPnl : t.pnl).toFixed(2)].join('_');
}

// Two official order numbers can legitimately have identical fills. Use the
// fallback signature only when at least one side lacks an official ticket.
export function brokerIndex(existing: Execution[]) {
  const tickets = new Set<string>();
  const all = new Set<string>();
  const unnumbered = new Set<string>();
  const numbered = (t: Execution) => /^vnt_[0-9]+$/.test(t.brokerTicketId ?? '');
  function add(t: Execution) {
    if (t.brokerTicketId) tickets.add(t.brokerTicketId);
    const key = signature(t);
    all.add(key);
    if (!numbered(t)) unnumbered.add(key);
  }
  existing.forEach(add);
  return {
    add,
    has(t: Execution) {
      return Boolean(t.brokerTicketId && tickets.has(t.brokerTicketId)) ||
        (numbered(t) ? unnumbered : all).has(signature(t));
    },
  };
}
