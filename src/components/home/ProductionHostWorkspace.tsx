import { useEffect, useMemo, useRef, useState } from 'react';
import { isBackendConfigured } from '../../backend/config';
import { HOST_NOTE_MAX, hostSet, type HostGraphic } from '../../audience/hostSetup';
import { draftAfterSend, latestWrites } from '../../audience/hostWrites';
import { MAX_GRAPHICS, hostChoices, hostGraphics, type HostChoice } from '../../control/hostGraphics';
import { presenterPageUrl } from '../../control/hostedControl';
import { setShowHostPage, setShowHostPick, type Show } from '../../model/shows';

/**
 * THE HOST TAB (docs/work-specs/host-page/spec.md D2): what the presenter's tablet shows on
 * the presenter link, and a short note to the host for a broken earpiece. A workspace beside Data
 * and Interaction, in its own browser tab. It is the only writer of the host page's state
 * (`host_set`, migrations 0150 and 0168): the playout page writes nothing new, and the host page reads the
 * taken items off the command log by itself.
 *
 * Opening it marks the production as having a host page (`Show.hostPage`), so the switcher lists
 * Host from then on. While it is open on a published production it sends the list of graphics
 * whose taken text reaches the host (control/hostGraphics.ts), again whenever that list changes.
 */
export default function ProductionHostWorkspace({
  show,
  setShows,
  publish,
}: {
  show: Show;
  setShows: (shows: Show[]) => void;
  publish: { run: () => void; unavailable: string | null } | null;
}) {
  const slug = show.hostedSlug;
  const live = Boolean(slug) && isBackendConfigured();
  const graphics = useMemo(() => hostGraphics(show), [show]);
  const choices = useMemo(() => hostChoices(show), [show]);
  const listKey = JSON.stringify(graphics);
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!show.hostPage) setShows(setShowHostPage(show.id));
  }, [show.id, show.hostPage, setShows]);

  // What the host page holds now: read once on opening (an empty patch is the read), so Clear works
  // on a note sent from an earlier visit.
  useEffect(() => {
    if (!live || !slug) return;
    let alive = true;
    hostSet(slug, {}).then(
      (state) => alive && setSent((now) => now ?? state.note),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [live, slug]);

  // The list goes one write at a time, the newest waiting behind the one in flight, so an older
  // request answering last can never put an older list back (audience/hostWrites.ts).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const sendList = useMemo(
    () =>
      slug
        ? latestWrites<HostGraphic[]>(
            (list) => hostSet(slug, { graphics: list }),
            (err) => alive.current && setError(err ? `The host page was not updated: ${err.message}` : null),
          )
        : null,
    [slug],
  );
  useEffect(() => {
    if (live && sendList) sendList(JSON.parse(listKey));
  }, [live, sendList, listKey]);

  // Counted as the server counts it: the text sent, in characters.
  const length = [...draft.trim()].length;
  const over = length > HOST_NOTE_MAX;
  const send = async (note: string) => {
    if (!slug) return;
    setBusy(true);
    try {
      const state = await hostSet(slug, { note });
      setSent(state.note);
      // Words typed after Send stay, and Clear never touches the box.
      setDraft((current) => draftAfterSend(current, note));
      setError(null);
    } catch (err) {
      setError(`The note was not sent: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const pick = (choice: HostChoice, on: boolean) => {
    // Back to how it starts is no choice of the operator's, so nothing is kept for it.
    const wrote = setShowHostPick(show.id, choice.graphicId, on === choice.start ? null : on);
    setShows(wrote.shows);
    setError(wrote.error);
  };

  return (
    // `pd-data`: the sub-page frame Data has (the whole width, its own scroll and padding).
    <section className="pd-data pd-host" data-testid="production-host">
      <div className="pd-live">
      <div className="pd-live-head">
        <h2>Host</h2>
        <p className="hint">The presenter link shows your note, the graphics ticked here while they are on air, and vote counts before they air.</p>
      </div>
      {error && (
        <p className="status-bad pd-data-note" data-testid="host-error">
          {error}
        </p>
      )}
      {!live && (
        <div className="pd-datakey" data-testid="host-local">
          <p className="hint">Publishing gives the host page its link.</p>
          {publish && (
            <button
              type="button"
              className="primary"
              onClick={publish.run}
              disabled={publish.unavailable !== null}
              title={publish.unavailable ?? undefined}
              data-testid="host-publish"
            >
              Publish
            </button>
          )}
        </div>
      )}
      <div className="pd-host-note">
        <label htmlFor="host-note-input">Note to the host</label>
        <textarea
          id="host-note-input"
          value={draft}
          rows={2}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Wrap up in two minutes"
          data-testid="host-note-input"
        />
        <div className="pd-host-note-row">
          <span className={over ? 'status-bad' : 'hint'} data-testid="host-note-count">
            {over ? `${HOST_NOTE_MAX} characters at most` : `${length} / ${HOST_NOTE_MAX}`}
          </span>
          <button
            type="button"
            className="primary"
            disabled={!live || busy || over || draft.trim() === ''}
            onClick={() => void send(draft.trim())}
            data-testid="host-note-send"
          >
            Send
          </button>
          <button type="button" disabled={!live || busy || !sent} onClick={() => void send('')} data-testid="host-note-clear">
            Clear
          </button>
        </div>
        {sent && (
          <p className="hint" data-testid="host-note-sent">
            On the host page: {sent}
          </p>
        )}
      </div>
      <div className="pd-host-graphics" data-testid="host-graphics">
        <h3>Reaches the host when taken</h3>
        {choices.length === 0 ? (
          <p className="hint">No graphic with text in this production yet.</p>
        ) : (
          <ul>
            {choices.map((c) => (
              <li key={c.graphicId}>
                <label>
                  <input type="checkbox" checked={c.on} disabled={!c.on && graphics.length >= MAX_GRAPHICS} onChange={(e) => pick(c, e.target.checked)} />
                  {c.item.g}
                  {c.item.kind !== 'chosen' && <span className="hint">{c.item.kind === 'quiz' ? 'Quiz, with the answer' : 'Messages'}</span>}
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      {live && show.presenterSlug && (
        <div className="pd-host-preview">
          <h3>
            Preview{' '}
            <a href={presenterPageUrl(show.presenterSlug)} target="_blank" rel="noopener" data-testid="host-open">
              Open the host page
            </a>
          </h3>
          <iframe title="Host page preview" src={presenterPageUrl(show.presenterSlug)} data-testid="host-preview" />
        </div>
      )}
      </div>
    </section>
  );
}
