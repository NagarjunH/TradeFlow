import { useState } from 'react';

// Keep a manual override only while the same header date is selected.
export function useDateFilter(date?: string) {
  const [selection, setSelection] = useState({ date, enabled: Boolean(date) });
  if (selection.date !== date) setSelection({ date, enabled: Boolean(date) });
  return [selection.enabled, (enabled: boolean) => setSelection({ date, enabled })] as const;
}
