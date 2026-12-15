import { useEffect, useRef, type Dispatch } from 'react';
import { useAuthState } from '../../auth/useAuthState';
import { useTemplateStore } from '../../../store/templateStore';
import { decideResume } from '../ai/briefCarry';

/**
 * BACK TO THE BRIEF AFTER A SIGN-IN (#3162). Signing in reloads the page, and the reload opens the
 * wizard on Entry, so a brief typed signed out on Create with AI would wait somewhere the visitor
 * never goes back to. The page that loads signed in decides once (ai/briefCarry.ts): standing
 * fresh on Entry, it takes the wizard back to Create with AI and the step restores the text;
 * opened for a design link or a production, it leaves the walk alone. A page that was signed out
 * never decides: its in-page sign-in is followed by the reload that does (the library is switched
 * just BEFORE that reload, so it cannot tell the two pages apart). `ready` holds the decision until
 * the wizard's own open has run: the sign-in state can be known before the wizard mounts (one
 * shared state, #3608), and a decision made first would be undone by that open's fresh walk.
 */
export function useBriefResume<A>(ready: boolean, freshOnEntry: boolean, dispatch: Dispatch<A>, toAi: A): void {
  const auth = useAuthState();
  const wasSignedOut = useRef(false);
  if (auth.status === 'signed-out') wasSignedOut.current = true;
  const sessionKnown = auth.backendConfigured && auth.signedIn && !wasSignedOut.current;
  useEffect(() => {
    if (!sessionKnown || !ready) return;
    if (decideResume(freshOnEntry && !useTemplateStore.getState().pendingDesignId)) dispatch(toAi);
    // `toAi` is a constant action; the decision is keyed on the session and the walk's place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKnown, ready, freshOnEntry]);
}
