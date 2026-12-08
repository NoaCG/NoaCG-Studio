import { useState } from 'react';
import { setMyUsername, useMyUsername } from '../../backend/username';

/**
 * The account menu's username row (#798): the name the account is shown by, set and changed here
 * and nowhere else. Closed, it is one menu item; open, a field with Save and the server's refusal.
 */
export default function UsernameItem({ userId }: { userId: string }) {
  const username = useMyUsername((s) => (s.userId === userId ? s.username : null));
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (draft === null || busy) return;
    setBusy(true);
    setError(null);
    const { error: err } = await setMyUsername(draft);
    setBusy(false);
    if (err) setError(err);
    else setDraft(null);
  };

  if (draft === null) {
    return (
      <button role="menuitem" onClick={() => setDraft(username ?? '')} data-testid="menu-username">
        {username ? <>Username: <strong>{username}</strong></> : 'Choose a username'}
      </button>
    );
  }
  return (
    <div className="account-username">
      <input
        autoFocus
        value={draft}
        maxLength={20}
        aria-label="Username"
        placeholder="Username"
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(e) => { setDraft(e.target.value); setError(null); }}
        onKeyDown={(e) => { if (e.key === 'Enter') void save(); }}
        data-testid="username-field"
      />
      <button className="primary" disabled={busy} onClick={() => void save()} data-testid="username-save">
        Save
      </button>
      {error && <p className="status-bad" data-testid="username-error">{error}</p>}
    </div>
  );
}
