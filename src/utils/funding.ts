export interface FundingSnapshot {
  depositCents: number;
  withdrawalCents: number;
  currency: 'USD' | 'INR';
  from: string;
  to: string;
  syncedAt: string;
}

export function readFunding(value: unknown, currency: string): FundingSnapshot | undefined {
  if (!value || typeof value !== 'object') return;
  const f = value as Partial<FundingSnapshot>;
  if (f.currency !== currency || !['USD', 'INR'].includes(currency)) return;
  if (![f.depositCents, f.withdrawalCents].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) return;
  if (!f.from || !f.to || f.from > f.to || !f.syncedAt || !Number.isFinite(Date.parse(f.syncedAt))) return;
  if (![f.from, f.to].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d))) return;
  return f as FundingSnapshot;
}

export function netInvested(funding: FundingSnapshot): number {
  return (funding.depositCents - funding.withdrawalCents) / 100;
}
