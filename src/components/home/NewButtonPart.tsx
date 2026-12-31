import { useRef, useState, type RefObject } from 'react';
import { loadShows, newControl, type Show } from '../../model/shows';
import type { CompanionControlV1 } from '../../model/controlCue';
import type { NewCue } from '../../model/buttonCue';
import type { GraphicDoc } from '../../model/library';
import { practised } from '../../model/practicePage';
import { obsSetUp } from '../../control/obsCues';
import { ografSetUp } from '../../control/ografCues';
import { bridgePaired, playoutConfigured, vmixPairing, type PlayoutSettings } from '../../control/playoutLink';
import PlayoutItemPicker, { OgrafPicker } from './PlayoutItemPicker';
import CompanionPicker from './CompanionPicker';
import { obsItems, serverItems } from './pickedItems';

/** What the page knows of the studio's servers, as the rundown's own + Add asks it. */
export interface NewCueServers {
  library: GraphicDoc[];
  settings: PlayoutSettings;
  casparOn: boolean;
  vmixOn: boolean;
  vmixMediaReady: boolean;
  vmixMediaRev: number;
}

const DEVICES = [
  ['osc', 'OSC cue', 'Sends one message to a lighting desk or show controller on Take.'],
  ['http', 'HTTP cue', 'Sends one web request to a device or show controller on Take.'],
  ['midi', 'MIDI cue', 'Sends one MIDI message to a device on this computer on Take.'],
  ['companion', 'Companion cue', 'Presses one Bitfocus Companion button on Take, for a mixer, camera or router.'],
  ['obsScene', 'OBS scene change', 'Changes the scene in OBS on Take, with a stinger or another transition you have in OBS.'],
] as const;

type Picker = 'companion' | 'server' | 'audio' | 'obs' | 'ograf';

/**
 * WHAT A NEW BUTTON CAN BE OF (docs/work-specs/dashboard-pages/new-button-rules.md N1): the entries of the rundown's + Add
 * that make one cue, by the same names and where the rundown has them. Each press makes the cue and its button.
 */
export default function NewButtonPart({ show, words, servers, disabled, onMake }: {
  show: Show;
  /** What Find looks for, in lower case. */
  words: string;
  servers: NewCueServers;
  /** Editing is paused. */
  disabled: boolean;
  /** Null once it is saved, or why it was not. */
  onMake: (make: NewCue) => Promise<string | null>;
}) {
  const { settings, casparOn, vmixOn, vmixMediaReady } = servers;
  const [open, setOpen] = useState<Picker | null>(null);
  const at = useRef<HTMLButtonElement | null>(null);
  const press = (of: Picker) => (e: { currentTarget: HTMLButtonElement }) => { at.current = e.currentTarget; setOpen((now) => (now === of ? null : of)); };
  const real = practised === null, caspar = playoutConfigured(settings);
  const companion = real && bridgePaired(settings);
  const pickers: { id: Picker; label: string; help?: string; off?: boolean }[] = [
    ...(companion ? [{ id: 'companion' as const, label: 'From Companion…', help: 'Buttons of Bitfocus Companion, for a mixer, camera or router.' }] : []),
    ...(real && casparOn ? [
      { id: 'server' as const, label: 'CasparCG files…', help: caspar ? undefined : 'Set up NoaCG Bridge in Playout settings.', off: !caspar },
      { id: 'audio' as const, label: 'Audio / effect…', help: 'A sound-only cue on its own audio layer.', off: !caspar },
    ] : real && vmixMediaReady ? [{ id: 'server' as const, label: 'From vMix…' }] : []),
    ...(real && obsSetUp(settings) ? [{ id: 'obs' as const, label: 'From OBS…' }] : []),
    ...(real && ografSetUp(settings) ? [{ id: 'ograf' as const, label: 'From OGraf server…' }] : []),
  ];
  const has = (name: string) => name.toLowerCase().includes(words);
  const graphics = show.graphics.filter((g) => has(g.name));
  const devices = DEVICES.filter(([of, label]) => has(label) && !(companion && of === 'companion'));
  const shown = pickers.filter((p) => has(p.label));
  const row = (key: string, label: string, onClick: (e: { currentTarget: HTMLButtonElement }) => void, more?: { help?: string; off?: boolean }) => (
    <button key={key} type="button" disabled={disabled || more?.off} title={more?.help} onClick={onClick} data-testid={`new-button-${key}`}>
      <span>{label}</span>
      <em aria-hidden="true">+</em>
    </button>
  );
  const saved = () => loadShows().find((s) => s.id === show.id);
  const picked = async (make: NewCue) => (await onMake(make)) === null;
  const common = { triggerRef: at as RefObject<HTMLElement | null>, onClose: () => setOpen(null) };
  return (
    <div className="pd-side-new">
    <div className="pd-side-list" data-testid="new-button-list">
      {devices.map(([of, label, help]) => row(of, label, () => void onMake({ kind: 'controls', cues: [newControl[of](saved())] }), { help }))}
      {shown.map((p) => row(p.id, p.label, press(p.id), p))}
      {graphics.length > 0 && (
        <div className="pd-side-graphic" role="group" aria-label="Graphics">
          <h3><span>Graphics</span></h3>
          {graphics.map((g) => (
            <button key={g.id} type="button" disabled={disabled} onClick={() => void onMake({ kind: 'graphic', sourceId: g.id })} data-testid="new-button-graphic">
              <span>{g.name}</span>
              <em aria-hidden="true">+</em>
            </button>
          ))}
        </div>
      )}
      {graphics.length + shown.length + devices.length === 0 && <p>Nothing matches.</p>}
    </div>
      {open === 'companion' && <CompanionPicker {...common} settings={settings} address={(newControl.companion(saved()).control as CompanionControlV1).address} onAdd={(cues) => picked({ kind: 'controls', cues })} />}
      {(open === 'server' || open === 'audio') && <PlayoutItemPicker
        key={vmixOn ? JSON.stringify([vmixPairing(settings), servers.vmixMediaRev]) : open}
        open
        {...common}
        vmix={vmixOn}
        mediaFilter={open === 'audio' ? 'audio' : undefined}
        library={servers.library}
        onAdd={(items) => picked({ kind: 'items', ...serverItems(items, vmixOn) })}
      />}
      {open === 'obs' && <PlayoutItemPicker obs open {...common} library={servers.library} onAdd={(items) => picked({ kind: 'items', items: obsItems(items) })} />}
      {open === 'ograf' && <OgrafPicker
        open
        {...common}
        itemsNow={() => saved()?.playoutItems ?? []}
        onAdd={(graphic) => onMake({ kind: 'ograf', graphic })}
      />}
    </div>
  );
}
