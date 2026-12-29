import { useEffect } from 'react';
import { practised } from '../model/practicePage';
import type { Route } from './router';

/** Home's sections as the page and its tab name them. */
export const HOME_SECTIONS = { productions: 'Productions', teams: 'Teams', graphics: 'Graphics', videos: 'Videos', looks: 'Brands' } as const;

/** What a route's tab says, or null where the page itself knows the name (a production, a graphic). */
function routeTitle(route: Route): string | null {
  switch (route.view) {
    case 'home':
      return HOME_SECTIONS[route.section as keyof typeof HOME_SECTIONS] ?? 'Home';
    case 'join-team':
      return HOME_SECTIONS.productions;
    case 'new':
      return 'New graphic';
    case 'video':
      return 'Video';
    case 'editor-foundation':
      return 'Editor';
    case 'dock':
      return route.id ? null : 'Live dock';
    case 'production':
    case 'operate':
    case 'phone':
    case 'draw':
    case 'multiview':
    case 'control':
    case 'graphic':
      return null;
    default:
      return 'Home';
  }
}

/** Name the browser tab, the page first: "Evening News - NoaCG Studio". Null leaves it to somebody else. */
export function usePageTitle(name: string | null): void {
  useEffect(() => {
    if (name !== null) document.title = `${practised === null ? '' : 'PRACTICE '}${name ? `${name} - ` : ''}NoaCG Studio`;
  }, [name]);
}

/** The routed surfaces' tab. Mounted beside them, so a page shown INSTEAD of a surface (sign-in
 *  consent, a password reset) keeps the title it sets itself. */
export function RouteTitle({ route }: { route: Route }): null {
  usePageTitle(routeTitle(route));
  return null;
}
