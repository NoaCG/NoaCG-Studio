// The control walkthroughs with the shows set up `spare` (./_shows.ts `SETUP`), for
// docs/work-specs/operator-dashboards/spec.md. The receipt goes to walkthrough-output/spare.
import { fileURLToPath } from 'node:url';

process.env.WALKTHROUGH_SETUP = 'spare';
process.env.WALKTHROUGH_OUT = fileURLToPath(new URL('../../walkthrough-output/spare/', import.meta.url));
export { default } from './walkthrough.config';
