import { useEffect, useState } from 'react';
import { durable, type DurableKey } from '../../model/durableStore';
import { nearlyFull, nearlyFullWords } from '../../model/listLimit';
import { onReserveCopy } from '../../model/accountScope';

/** One quiet line where a list is kept, before this browser can hold no more of it (#5493). */
export default function NearlyFull({ of }: { of: DurableKey }) {
  // Only the answer is kept: the text can be over a hundred megabytes.
  const [near, setNear] = useState(() => nearlyFull(durable.getItem(of as string)));
  useEffect(() => {
    const read = () => setNear(nearlyFull(durable.getItem(of as string)));
    read();
    window.addEventListener('spx-data-changed', read);
    return () => window.removeEventListener('spx-data-changed', read);
  }, [of]);
  return near && !onReserveCopy() ? <p className="hint" role="status" data-testid="nearly-full">{nearlyFullWords(of)}</p> : null;
}
