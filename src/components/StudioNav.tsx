import { guardLeaving } from '../app/router';
import BrandLogo from './BrandLogo';
import NewGraphicButton from './NewGraphicButton';

/**
 * THE STUDIO NAV: logo, Home, + New graphic, the group every studio top bar opens with (#765).
 * Home, the wizard, a production, a graphic's control page, the video shell and the editor all
 * wear this one component, so the three sit at the same pixels on each and an operator's hand
 * finds them by habit. `e2e/studio-top-bars.spec.ts` measures all six bars against Home's.
 *
 * Its spacing is its own (`.shell-nav`, app-shell.css), never the bar's gap, and a bar may put
 * nothing before it: anything there moves every door after it.
 *
 * The LOGO is the site root on every surface, a real <a>. A plain click on it asks the router's
 * navigation guard first, as a route change does, so the editor's unsaved work is offered a save
 * before the page is left; a modified click opens a new tab as any link does.
 * HOME is the word alone; on the page it names (Home's dashboard) it is the marked current item
 * rather than a button, the same box.
 * + NEW GRAPHIC is `NewGraphicButton`, the one routed and guarded wizard door.
 */
export default function StudioNav({
  homeTestid,
  onHome,
  homeTitle = 'Home: your productions, graphics and videos',
  homeDisabled,
  homeClassName,
  newGraphic = {},
}: {
  homeTestid: string;
  /** Absent: this page IS Home, so Home is marked current and is not a button. */
  onHome?: () => void;
  homeTitle?: string;
  homeDisabled?: boolean;
  homeClassName?: string;
  newGraphic?: { testid?: string; productionId?: string; title?: string; current?: boolean; className?: string };
}) {
  const homeClass = `shell-door${homeClassName ? ` ${homeClassName}` : ''}`;
  return (
    <nav className="shell-nav" aria-label="Studio">
      <a
        className="brand brand-home"
        href="/"
        title="NoaCG Studio front page"
        onClick={(event) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          const href = event.currentTarget.href;
          if (guardLeaving(() => window.location.assign(href))) event.preventDefault();
        }}
      >
        <BrandLogo size={24} />
      </a>
      <span className="divider-dot" aria-hidden="true">·</span>
      {onHome ? (
        <button className={homeClass} data-testid={homeTestid} data-door="home" disabled={homeDisabled} title={homeTitle} onClick={onHome}>
          Home
        </button>
      ) : (
        <span className={homeClass} data-testid={homeTestid} data-door="home" aria-current="page">
          Home
        </span>
      )}
      <NewGraphicButton
        className={`shell-door${newGraphic.className ? ` ${newGraphic.className}` : ''}`}
        testid={newGraphic.testid}
        productionId={newGraphic.productionId}
        title={newGraphic.title}
        current={newGraphic.current}
      />
    </nav>
  );
}
