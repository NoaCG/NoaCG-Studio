import { obsScenesOf, sceneLink } from '../../model/obsScenes';
import { MAX_EXPECTED_OUTPUTS } from '../../control/readiness';
import { routeHash } from '../../app/router';
import type { Show } from '../../model/shows';
import type { CopyKind } from './useProductionPublish';
import { OutputLinkRow } from './OutputLinkRow';

/** The OBS scenes guide (docs/OBS_SCENES.md): browser source settings, the walk-through, the fallback
 *  and what each failure needs. */
export const OBS_SCENES_GUIDE_URL = 'https://github.com/NoaCG/NoaCG-Studio/blob/main/docs/OBS_SCENES.md';

/** What the panel and the settings say while the switch is on and no folder is a scene. */
export const NO_SCENES_YET = 'No OBS scenes yet. Mark a rundown folder as an OBS scene in its ⋯ menu.';

/** "<scene>: <link>", one line per scene: what "Copy all links" copies (obs-scenes OS3 M7). */
export function allSceneLinks(scenes: readonly { id: string; name: string }[], outputUrl: string): string {
  return scenes.map((scene) => `${scene.name}: ${sceneLink(outputUrl, scene.id)}`).join('\n');
}

/** The Live dock's address for an OBS Custom Browser Dock: the PERMANENT link, bare `#/dock`
 *  (obs-scene-operations AC-9), which opens the production the OBS profile picked. One link serves
 *  every production; `#/dock/<id>` still opens one production. */
export function dockLink(location: Pick<Location, 'origin' | 'pathname'> = window.location): string {
  return `${location.origin}${location.pathname}${routeHash({ view: 'dock', id: null })}`;
}

/** The multiview tab's address (obs-scene-operations AC-6): view only, for anyone who can open the
 *  production. */
export function multiviewLink(showId: string, location: Pick<Location, 'origin' | 'pathname'> = window.location): string {
  return `${location.origin}${location.pathname}${routeHash({ view: 'multiview', id: showId })}`;
}

/** Operate's address: running the show from its scenes, for anyone who can open the production. */
export function operateLink(showId: string, location: Pick<Location, 'origin' | 'pathname'> = window.location): string {
  return `${location.origin}${location.pathname}${routeHash({ view: 'operate', id: showId })}`;
}

/**
 * PLAYOUT SETTINGS' OBS SCENES SECTION (obs-scenes OS3 M7), shown while the switch is on: each scene
 * with its graphics and its own link, Copy per link, Copy all links, and the guide. A copy goes
 * through the production page's own copy, which also marks the output as set up. The whole
 * production's link and its template file are here too (obs-scene-operations D8, AC-10): with a
 * scene the Playout panel shows the scene links instead.
 */
export default function ObsScenesSettings({ show, outputUrl, wholeUrl, copied, onCopy, onTemplate }: {
  show: Show;
  /** The production's output link; null before the first publish. */
  outputUrl: string | null;
  /** The whole production's browser source, as the panel's Browser source row gives it. */
  wholeUrl: string | null;
  /** What was copied last: `output`, `scene:<id>`, `scene:*` for every link, or `dock`. */
  copied: string | null;
  onCopy: (kind: CopyKind, text: string) => void;
  onTemplate: () => void;
}) {
  const scenes = obsScenesOf(show);
  return (
    <section aria-label="OBS scenes" data-testid="settings-obs-scenes">
      <p className="dlg-caption">OBS scenes</p>
      {scenes.length === 0 ? (
        <p className="hint">{NO_SCENES_YET}</p>
      ) : (
        <ul className="obs-scene-list">
          {scenes.map((scene) => {
            const link = outputUrl ? sceneLink(outputUrl, scene.id) : null;
            return (
              <li key={scene.id} data-testid="settings-obs-scene" data-scene={scene.id}>
                <strong>{scene.name}</strong>
                <span className="hint"> {scene.graphics.length > 0 ? scene.graphics.join(', ') : 'No graphics'}</span>
                <div className="pd-pp-url-row">
                  <code className="pd-pp-url" data-testid="settings-obs-scene-link">{link ?? 'Available after publishing'}</code>
                  <button type="button" disabled={!link} onClick={() => link && onCopy(`scene:${scene.id}`, link)} data-testid="settings-obs-scene-copy">
                    {copied === `scene:${scene.id}` ? 'Link copied' : 'Copy'}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {scenes.length > MAX_EXPECTED_OUTPUTS && (
        <p className="status-warn" data-testid="settings-obs-too-many">
          More than {MAX_EXPECTED_OUTPUTS} OBS scenes: NoaCG watches {MAX_EXPECTED_OUTPUTS} outputs, so a scene link beyond those that stops answering is not reported.
        </p>
      )}
      <div className="pd-pp-block" data-testid="settings-output">
        <strong>Whole production</strong>
        <span className="hint"> Every graphic in one browser source</span>
        <OutputLinkRow
          url={wholeUrl}
          copied={copied === 'output'}
          onCopy={() => wholeUrl && onCopy('output', wholeUrl)}
          onTemplate={onTemplate}
          ids={{ url: 'settings-output-url', copy: 'settings-output-copy', template: 'settings-output-template' }}
        />
      </div>
      <div className="pd-pp-block" data-testid="settings-obs-dock">
        <strong>Live dock</strong>
        <span className="hint"> OBS: Docks, Custom Browser Docks</span>
        <div className="pd-pp-url-row">
          <code className="pd-pp-url" data-testid="settings-obs-dock-link">{dockLink()}</code>
          <button type="button" onClick={() => onCopy('dock', dockLink())} data-testid="settings-obs-dock-copy">
            {copied === 'dock' ? 'Link copied' : 'Copy'}
          </button>
        </div>
      </div>
      <div className="pd-pp-block" data-testid="settings-obs-multiview">
        <strong>Multiview</strong>
        <span className="hint"> Every scene, view only</span>
        <div className="pd-pp-url-row">
          <code className="pd-pp-url" data-testid="settings-obs-multiview-link">{multiviewLink(show.id)}</code>
          <button type="button" onClick={() => onCopy('multiview', multiviewLink(show.id))} data-testid="settings-obs-multiview-copy">
            {copied === 'multiview' ? 'Link copied' : 'Copy'}
          </button>
        </div>
      </div>
      <div className="pd-pp-actions">
        <button
          type="button"
          disabled={!outputUrl || scenes.length === 0}
          onClick={() => outputUrl && onCopy('scene:*', allSceneLinks(scenes, outputUrl))}
          data-testid="settings-obs-copy-all"
        >
          {copied === 'scene:*' ? 'Links copied' : 'Copy all links'}
        </button>
        <a href={OBS_SCENES_GUIDE_URL} target="_blank" rel="noopener" data-testid="settings-obs-guide">
          OBS scenes guide
        </a>
      </div>
    </section>
  );
}
