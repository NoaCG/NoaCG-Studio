import { test, type Page } from '@playwright/test';
import { serviceRoleKey, signInAs, signInOnHome } from '../../../e2e/configured/_helpers';

/** A page that must never be touched: a refusal comes before the first navigation. */
const page = { goto: async () => { throw new Error('REACHED THE PAGE'); } } as unknown as Page;

test('takes the admin key', () => {
  if (serviceRoleKey()) console.log('HANDED OUT A KEY');
});
test('signs in from the wizard', () => signInAs(page, 'someone@example.com', 'fake'));
test('signs in on Home', () => signInOnHome(page, 'someone@example.com', 'fake'));
