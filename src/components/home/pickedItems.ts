import { defaultChannelFor, loadPlayoutSettings } from '../../control/playoutLink';
import type { PickedItem } from '../../model/buttonCue';
import type { PickerItem } from './PlayoutItemPicker';

/** What the server's picker chose, as items of the show: each with its server, and on CasparCG its kind's own channel. */
export function serverItems(items: readonly PickerItem[], vmix: boolean): { items: PickedItem[]; output: { channel: number; layer: number } } {
  const settings = loadPlayoutSettings();
  return {
    items: items.map((item) => (vmix ? { ...item, adapter: 'vmix' as const } : { ...item, adapter: 'casparcg' as const, channel: defaultChannelFor(settings, item.kind) })),
    output: { channel: settings.channel, layer: settings.layer },
  };
}

/** The same of OBS: each source, in the scene its list was read from. */
export const obsItems = (items: readonly PickerItem[]): PickedItem[] =>
  items.map(({ source, scene, ...item }) => ({ ...item, kind: 'template' as const, adapter: 'obs' as const, obs: { scene: scene ?? '', source: source ?? '' } }));
