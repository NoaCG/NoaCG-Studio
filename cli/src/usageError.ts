/** What was asked is wrong, said to whoever asked: exit code 2 in a terminal, 400 from the Bridge. A
 *  file of its own so that code which runs in a browser too can throw it (docs/BRIDGE.md, "The files a
 *  practice page runs"). */
export class UsageError extends Error {}
