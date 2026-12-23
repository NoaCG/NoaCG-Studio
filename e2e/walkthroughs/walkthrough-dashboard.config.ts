// The control walkthroughs with the shows set up `dashboard` (./_shows.ts `SETUP`), for
// docs/work-specs/operator-dashboards/spec.md. The receipt goes to walkthrough-output/dashboard.
import { fileURLToPath } from 'node:url';

process.env.WALKTHROUGH_SETUP = 'dashboard';
process.env.WALKTHROUGH_OUT = fileURLToPath(new URL('../../walkthrough-output/dashboard/', import.meta.url));
export { default } from './walkthrough.config';
