import { useSyncExternalStore } from 'react';
import { isBackendConfigured } from '../../backend/config';
import { getAuthSnapshot, watchAuth, type AuthState } from '../../backend/auth';

export interface AuthUiState extends AuthState {
  /** True when a Supabase backend is configured (hosted / self-hosted-with-server mode). */
  backendConfigured: boolean;
  /** True once a real session exists. Offline (no backend) this is true — nothing is gated. */
  signedIn: boolean;
  /**
   * True when a feature that needs an account should show its sign-in prompt: a backend is
   * configured but the visitor has no session. Always false offline, so the offline app never
   * grows login UI.
   */
  needsSignIn: boolean;
}

// Offline: signed in at once (nothing is gated, no Supabase library is loaded).
const OFFLINE: AuthState = { status: 'signed-in', user: null };
const getOffline = () => OFFLINE;
const watchNothing = () => () => {};

/**
 * The one auth-state hook for feature gating (Era 5.6 — the open editor). The app itself is never
 * gated: anyone can create, preview, and export. Account features (cloud sync, community, AI)
 * read `needsSignIn` from here and show a SignInPrompt instead of walling the whole app. Every
 * call reads the page's one shared sign-in state (backend/auth), so all of them change together.
 */
export function useAuthState(): AuthUiState {
  const backendConfigured = isBackendConfigured();
  const state = useSyncExternalStore(
    backendConfigured ? watchAuth : watchNothing,
    backendConfigured ? getAuthSnapshot : getOffline,
    backendConfigured ? getAuthSnapshot : getOffline,
  );

  return {
    ...state,
    backendConfigured,
    signedIn: state.status === 'signed-in',
    needsSignIn: backendConfigured && state.status === 'signed-out',
  };
}
