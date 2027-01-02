import { useEffect, useMemo, useState } from 'react';
import { durable, type DurableKey } from '../../model/durableStore';
import { nearlyFull, nearlyFullWords } from '../../model/listLimit';
import { onReserveCopy } from '../../model/accountScope';

/** One quiet line where a list is kept, before this browser can hold no more of it (#5493). */
export default function NearlyFull({ of }: { of: DurableKey }) {
  const [, changed] = useState(0);
  useEffect(() => {
    const read = () => changed((n) => n + 1);
    window.addEventListener('spx-data-changed', read);
    return () => window.removeEventListener('spx-data-changed', read);
  }, []);
  const stored = durable.getItem(of as string);
  const near = useMemo(() => nearlyFull(stored), [stored]);
  return near && !onReserveCopy() ? <p className="hint" role="status" data-testid="nearly-full">{nearlyFullWords(of)}</p> : null;
}
