import { actionOnKey, nameOf } from '../../control/keyList';
import { loadEditableShow, setCueShortcut, type Show, type ShowCue } from '../../model/shows';
import { cueShortcutHolders, cueShortcutParts, normalizeCueShortcut, shortcutFromPress, VERB_KEYS } from '../../model/cueShortcuts';
import { builtInAction, builtInOf } from '../../model/myKeys';
import { KEY_WORDS, keysOffCues, useMyKeys } from '../playoutKeys';
import KeyWindow from './KeyWindow';

/** A cue's shortcut. */
export default function CueShortcutDialog({ show, cue, onClose, write }: {
  show: Show;
  cue: ShowCue;
  onClose: () => void;
  /** The rundown's own write, so a key is a step of Undo and never "changed elsewhere" (#5341). */
  write: (mutation: () => { shows: Show[]; error: string | null }) => Promise<boolean>;
}) {
  const { keys, table } = useMyKeys();
  const now = normalizeCueShortcut(cue.hotkey);
  return <KeyWindow title={`Shortcut · ${cue.label}`} label="Cue shortcut" caps={now ? cueShortcutParts(now) : null} onClose={onClose}
    ask={(p) => {
      // A press without its place fires by its character, which stays a built-in key's on other computers.
      const answer = shortcutFromPress(p, p.code ? keysOffCues(table.free) : VERB_KEYS);
      if (!answer || 'refused' in answer) return answer;
      const mine = actionOnKey(answer.value, keys);
      if (mine) return { refused: `${nameOf(mine, KEY_WORDS)} has this key.` };
      const [holder] = cueShortcutHolders(show.cues ?? [], cue.id, answer.value);
      return { value: answer.value, caps: cueShortcutParts(answer.value), by: holder?.label };
    }}
    save={async (key, move) => {
      const value = key?.value ?? null;
      let refused: string | null = null;
      const saved = await write(() => {
        const result = setCueShortcut(show.id, cue.id, value, { move });
        refused = result.error;
        return result;
      });
      // A team's save can fail, or merge a teammate's change, with the key already in use on this page.
      const here = !saved && !refused && show.teamId
        ? loadEditableShow(show.id, show.teamId)?.cues?.find((c) => c.id === cue.id) : undefined;
      const inUse = !!here && normalizeCueShortcut(here.hotkey) === value;
      if (!saved && !inUse) throw new Error(refused ?? 'The shortcut was not saved. Try again.');
      if (!saved) return { tone: 'bad', text: `${value ? 'The key works' : 'The key is removed'} here. See the note in the rundown about the team.` };
      if (!key) return null;
      const char = builtInOf(key.value), away = char && !key.value.startsWith('shift+') && table.free.has(char) ? builtInAction(char) : undefined;
      return { tone: 'ok', text: away ? `Assigned. On other computers ${key.caps.join('+')} is ${nameOf(away, KEY_WORDS)}.` : 'Assigned' };
    }} />;
}
