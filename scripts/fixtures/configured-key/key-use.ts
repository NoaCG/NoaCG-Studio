import { test, type Page } from '@playwright/test';
import { ownBackendUrl, serviceRoleKey, signInAs, signInOnHome } from '../../../e2e/configured/_helpers';

/** A page that must never be touched: a refusal comes before the first navigation. */
const page = { goto: async () => { throw new Error('REACHED THE PAGE'); } } as unknown as Page;

test('takes the admin key', () => {
  if (serviceRoleKey()) console.log('HANDED OUT A KEY');
});
test('takes the URL for a client of its own', () => {
  if (ownBackendUrl()) console.log('HANDED OUT A URL');
});
test('signs in from the wizard', () => signInAs(page, 'someone@example.com', 'fake'));
test('signs in on Home', () => signInOnHome(page, 'someone@example.com', 'fake'));
