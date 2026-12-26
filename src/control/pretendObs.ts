// A PRETEND OBS (docs/work-specs/practice-run/spec.md Q13, Q14): the scenes and browser sources the show's cues name,
// under the requests of the Bridge's own OBS adapter (cli/src/playout, "The files a practice page runs" in
// docs/BRIDGE.md), and the scenes and transitions its OBS scene cues name. Every source starts hidden. cli/test/practice.test.mjs runs one table of requests on it and on the
// Bridge's fake OBS.

import type { ObsLine, ObsReply, PageReader } from '../../cli/src/playout/adapters/obsLogic.ts';

/** A graphic in OBS, as a cue names it. */
export interface PretendObsSource {
  scene: string;
  source: string;
  graphic: string;
}

const PAGE = 'practice:';
const entities: Record<string, string> = { '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' };

/** `heard` is told each request that changes something in OBS. */
export function pretendObs({ sources, changes = () => [], heard }: { sources: () => readonly PretendObsSource[]; changes?: () => readonly { scene: string; transition: string }[]; heard?: (type: string, data: Record<string, unknown>) => void }): { line: ObsLine; readPage: PageReader } {
  const shown = new Set<string>();
  const ids: string[] = [];
  const keyOf = (scene: string, source: string) => JSON.stringify([scene, source]);
  /** Every source has one id for good. */
  const idOf = (key: string) => (ids.includes(key) ? ids.indexOf(key) : ids.push(key) - 1) + 1;
  /** OBS always has a scene. */
  const scenes = () => {
    // Nobody knows which scene is on program, so until a cue changes it, it is none that a cue names.
    const named = [...sources().map((s) => s.scene), ...changes().map((c) => c.scene), ...(changes().length || !sources().length ? ['Practice'] : [])];
    return [...new Set(named)].filter(Boolean);
  };
  let program: string | undefined;
  const onProgram = () => program ?? (changes().length ? 'Practice' : scenes()[0]);
  const itemsOf = (scene: unknown) => [...new Map(sources().filter((s) => s.scene === scene).map((s) => [s.source, s])).values()];

  const ok = (data: Record<string, unknown> = {}): ObsReply => ({ ok: true, code: 100, data });
  const none = (): ObsReply => ({ ok: false, code: 600, data: {} });

  function answer(type: string, data: Record<string, unknown>): ObsReply {
    const item = itemsOf(data.sceneName).find((s) => (data.sourceName === undefined ? idOf(keyOf(s.scene, s.source)) === data.sceneItemId : s.source === data.sourceName));
    const key = item && keyOf(item.scene, item.source);
    switch (type) {
      case 'GetVersion': return ok({ obsVersion: 'practice' });
      case 'GetVideoSettings': return ok({ baseWidth: 1920, baseHeight: 1080 });
      case 'GetSceneList': return ok({ currentProgramSceneName: onProgram(), scenes: scenes().map((sceneName) => ({ sceneName })) });
      case 'GetSceneTransitionList':
        return ok({ transitions: [...new Set(['Cut', 'Fade', ...changes().map((c) => c.transition)])].filter(Boolean).map((transitionName) => ({ transitionName })) });
      case 'GetCurrentSceneTransition': return ok({ transitionName: 'Cut', transitionDuration: null });
      case 'GetCurrentSceneTransitionCursor': return ok({ transitionCursor: 1 });
      case 'GetSceneSceneTransitionOverride': return ok({ transitionName: null, transitionDuration: null });
      case 'SetSceneSceneTransitionOverride': return ok();
      case 'SetCurrentProgramScene':
        program = String(data.sceneName);
        return ok();
      case 'GetInputList': return ok({ inputs: [...new Set(sources().map((s) => s.source))].map((inputName) => ({ inputName })) });
      case 'GetInputSettings': {
        const named = sources().find((s) => s.source === data.inputName);
        return named ? ok({ inputKind: 'browser_source', inputSettings: { url: PAGE + named.graphic } }) : none();
      }
      case 'GetSceneItemList':
        return ok({ sceneItems: itemsOf(data.sceneName).map((s) => ({ sourceName: s.source, inputKind: 'browser_source', sceneItemEnabled: shown.has(keyOf(s.scene, s.source)) })) });
      case 'GetSceneItemId': return key ? ok({ sceneItemId: idOf(key) }) : none();
      case 'GetSceneItemEnabled': return key ? ok({ sceneItemEnabled: shown.has(key) }) : none();
      case 'SetSceneItemEnabled':
        if (!key) return none();
        if (data.sceneItemEnabled) shown.add(key);
        else shown.delete(key);
        return ok();
      case 'CallVendorRequest': return ok();
    }
    return { ok: false, code: 204, data: {} };
  }

  return {
    line: {
      opened: 1,
      connect: async () => ({}),
      hello: async () => ({}),
      request: async (type, data = {}, mutates) => {
        if (mutates) heard?.(type, data);
        return answer(type, data);
      },
      transitioning: () => null,
      close: () => {},
    },
    // A source's page is the graphic it shows, marked as a NoaCG export is.
    readPage: async (page) => (page.startsWith(PAGE) ? `<meta name="noacg-graphic" content="${page.slice(PAGE.length).replace(/[&"'<>]/g, (c) => entities[c])}">` : null),
  };
}
