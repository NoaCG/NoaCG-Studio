import { useRef } from 'react';
import { askKey, backToCues, keyCaps, nameOf, type KeyAsked } from '../../control/keyList';
import { actionKeyFromPress, cueShortcutHolders } from '../../model/cueShortcuts';
import { isPlaced, keysOf, keyTable, moveKeys, myKeys, type KeyAction, type MyKeys } from '../../model/myKeys';
import type { ShowCue } from '../../model/shows';
import { nameList } from './CueRundown';
import { KEY_WORDS, meaningOf, VERB_KEYS } from '../playoutKeys';
import KeyWindow from './KeyWindow';

/** One key of an action of the page, in every production of this browser. It never writes the show. */
export default function ActionKeyDialog({ action, slot, cues, change, onClose }: {
  action: KeyAction;
  /** Which of its keys; the next free place adds one. */
  slot: number;
  cues: readonly ShowCue[];
  change: (edit: (keys: MyKeys) => MyKeys | { refused: string }) => string | null;
  onClose: () => void;
}) {
  const own = useRef(keysOf(myKeys.get().keys, action));
  const pressed = useRef<{ again: (keys: MyKeys) => KeyAsked; from?: KeyAction } | null>(null);
  const key = own.current[slot];
  return <KeyWindow title={`Shortcut · ${nameOf(action, KEY_WORDS)}`} label="Shortcut" caps={key ? keyCaps(key) : null} onClose={onClose}
    ask={(p, e) => {
      const again = (keys: MyKeys) => askKey(keys, action, slot, p, meaningOf(e, {}), actionKeyFromPress(p), KEY_WORDS);
      const asked = again(myKeys.get().keys);
      if (!asked || 'refused' in asked) return asked;
      pressed.current = { again, from: asked.from?.action };
      return { value: asked.value, caps: keyCaps(asked.value), by: asked.from && `${nameOf(asked.from.action, KEY_WORDS)}${asked.from.last ? ', which then has no key' : ''}` };
    }}
    save={async (now) => {
      const before = { keys: {} as MyKeys };
      const wrong = change((keys) => {
        before.keys = keys;
        const changed = { refused: 'The keys were changed in another window. Open this one again.' };
        if (JSON.stringify(keysOf(keys, action)) !== JSON.stringify(own.current)) return changed;
        if (!now) return moveKeys(keys, action, own.current.filter((_, i) => i !== slot));
        const asked = pressed.current?.again(keys);
        return !asked ? changed : 'refused' in asked ? asked : asked.from?.action === pressed.current?.from ? asked.keys : changed;
      });
      if (wrong) throw new Error(wrong);
      const after = myKeys.get().keys;
      own.current = keysOf(after, action);
      if (!now) { onClose(); return null; }
      const had = isPlaced(now.value) ? cueShortcutHolders(cues, '', now.value).map((cue) => cue.label) : [];
      return { tone: 'ok', text: ['Assigned.', had.length ? `${nameList(had)} ${had.length > 1 ? 'have' : 'has'} this key in this show. Yours goes first.` : '', backToCues(keyTable(before.keys), keyTable(after), cues, VERB_KEYS, after)].filter(Boolean).join(' ') };
    }} />;
}
