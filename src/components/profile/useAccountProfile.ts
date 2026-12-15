import { useEffect, useState } from 'react';
import { loadProfile, subscribeProfile, type AccountProfile } from '../../model/accountProfile';
import { getDefaultBrandId } from '../../model/brand';

/** The account profile and the default brand it resolves (model/accountProfile.ts), read again on
 *  every `spx-data-changed` and on a change another tab made (`subscribeProfile`): a version
 *  another browser or tab saved must move the star and the settings at once, not on the next
 *  visit, or a stale row offers "Add to favourites" for a graphic already starred. */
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
    const unsubscribe = subscribeProfile(onChange);
    return () => {
      window.removeEventListener('spx-data-changed', onChange);
      unsubscribe();
    };
  }, []);
  return state;
}
