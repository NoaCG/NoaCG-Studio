// The /join entry (docs/INTERACTIVE_PLAYOUT_PLAN.md, Phase 5). Three jobs and nothing else:
// read the capability out of the URL, build the Supabase audience provider from it, and mount
// the shared join surface. Every decision about what a viewer may see lives in
// `src/audience/joinSurface.ts` and in migration 0035's RPCs — this file is the door.
//
// TWO URL SHAPES, one entry:
//   /j/<name>         the short link a QR code and an on-air Join card carry
//   /join/<name>      the readable form links already in circulation use
//   /join?p=<slug>    the random form a production is published with
//   /join?pv=<slug>   the HOST page: the presenter's own read-only view (its own slug, its own
//                     capability; src/audience/hostView.ts)
//   /join?rehearse=<production id>   a REHEARSAL phone for an unpublished production, in this
//                     browser only: it reads the production's local room (localAudience.ts), so it
//                     works offline and reaches no server (interaction spec AC-8, R15)

import { isBackendConfigured } from '../backend/config';
import { hostViewBySlug, renderHost } from '../audience/hostView';
import { createJoinAudience } from '../audience/joinClient';
import type { JoinAudience } from '../audience/audienceTypes';
import { REHEARSE_PARAM, createLocalAudience, localRoomName } from '../audience/localAudience';
import { deviceToken } from '../audience/deviceToken';
import { ensureJoinStyle, mountJoinSurface } from '../audience/joinSurface';
import { isSlug, joinSlugFrom } from './joinPath';
import { installE2eModules } from '../app/e2eModules';

// Browser specs reach this page's modules through window.__noacgImport (src/app/e2eModules.ts).
installE2eModules();

const root = document.getElementById('join');

function readSlug(): { join: string | null; presenter: string | null } {
  const params = new URLSearchParams(window.location.search);
  const presenter = params.get('pv');
  // /j/<name>, /join/<name> and /join?p=<slug> (joinPath.ts). `cleanUrls` and the vercel.json
  // rewrites serve this entry for each, and the dev/preview server does the same through the
  // app-clean-url plugin.
  return {
    join: joinSlugFrom(window.location.pathname, window.location.search),
    presenter: isSlug(presenter) ? presenter : null,
  };
}

/** One message for every reason there is nothing to show. A page that distinguished "no such
 *  production" from "not published" from "switched off" would be a probe for anyone holding a
 *  guessed link. */
function nothing(message = 'This link is not open right now.'): void {
  if (!root) return;
  // The stylesheet belongs to the join surface, and this page has two states that never mount it
  // — this message and the host page. Both shipped unstyled until it was asked for here.
  ensureJoinStyle(document);
  root.className = 'nj';
  root.textContent = '';
  const p = document.createElement('p');
  p.className = 'nj-waiting';
  p.textContent = message;
  root.appendChild(p);
}

/** How often the host page asks again while it is on screen (host-page spec D6: a note reaches the
 *  host within 3 seconds). */
const HOST_POLL_MS = 2_000;

async function showHost(slug: string): Promise<void> {
  if (!root) return;
  // Polls overlap on a slow network, so only an answer newer than the one on screen paints: a
  // cleared note or an item taken out never comes back from an older request.
  let asked = 0;
  let shown = 0;
  const paint = async () => {
    const mine = ++asked;
    let view;
    try {
      view = await hostViewBySlug(slug);
    } catch {
      // No answer (the tablet's network dropped): keep what is on screen, or the empty page on a
      // first load, rather than call a working link closed. The next poll tries again.
      return;
    }
    if (mine < shown) return;
    shown = mine;
    if (!view) {
      nothing();
      return;
    }
    // Same stylesheet as the audience page: this view uses its class names.
    ensureJoinStyle(document);
    renderHost(root, view);
  };
  await paint();
  // A monitor: it refreshes by itself and stops asking while the tablet is asleep in a pocket.
  window.setInterval(() => {
    if (document.visibilityState !== 'hidden') void paint();
  }, HOST_POLL_MS);
}

/** The join surface over a provider's viewer half, as this device. */
function mountPhone(backend: JoinAudience): void {
  if (!root) return;
  const device = deviceToken();
  mountJoinSurface(root, {
    load: () => backend.joinView(device),
    submit: (author, body, target) => backend.submit(device, author, body, target),
    vote: (roundId, option, revision) => backend.vote(device, roundId, option, revision),
    ...(backend.nickname ? { nickname: (name: string) => backend.nickname!(device, name) } : {}),
    ...(backend.upvote ? { upvote: (questionId: string) => backend.upvote!(device, questionId) } : {}),
  });
}

function boot(): void {
  if (!root) return;
  const rehearse = new URLSearchParams(window.location.search).get(REHEARSE_PARAM);
  if (rehearse !== null) {
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(rehearse)) {
      nothing();
      return;
    }
    mountPhone(createLocalAudience({ productionName: localRoomName(rehearse), showId: rehearse }));
    return;
  }
  // An offline / self-hosted build has no audience plane at all. Say so plainly here rather
  // than showing a form that could never send anything.
  if (!isBackendConfigured()) {
    nothing('Audience participation needs the cloud backend. This build runs offline.');
    return;
  }
  const { join, presenter } = readSlug();
  if (presenter) {
    void showHost(presenter);
    return;
  }
  if (!join) {
    nothing();
    return;
  }
  mountPhone(createJoinAudience(join));
}

boot();
