import { useEffect, useState } from 'react';
import { loadProfile, type AccountProfile } from '../../model/accountProfile';
import { getDefaultBrandId } from '../../model/brand';

/** The account profile and the default brand it resolves (model/accountProfile.ts), read again on
 *  every `spx-data-changed`: a version another browser saved arrives through a sync pull, and the
 *  star and the settings must move with it, not on the next visit. */
export function useAccountProfile(): { profile: AccountProfile | null; defaultBrandId: string | null } {
  const read = () => ({ profile: loadProfile(), defaultBrandId: getDefaultBrandId() });
  const [state, setState] = useState(read);
  useEffect(() => {
    // Most data changes are not the profile's: keep the same state then, so nothing re-renders.
    const onChange = () => {
      const next = read();
      setState((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    window.addEventListener('spx-data-changed', onChange);
    return () => window.removeEventListener('spx-data-changed', onChange);
  }, []);
  return state;
}
