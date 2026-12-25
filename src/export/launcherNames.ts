/** The launchers' names: Windows, macOS, Linux. A graphic's own folder in a production has them for
 *  using that folder alone, and says so: the production's own, one folder up, is the one to start. */
export interface LauncherNames { cmd: string; command: string; sh: string }
export const LAUNCHERS: LauncherNames = { cmd: 'Start controller.cmd', command: 'start-controller.command', sh: 'start-controller.sh' };
export const GRAPHIC_LAUNCHERS: LauncherNames = {
  cmd: 'Start only this graphic.cmd',
  command: 'start-only-this-graphic.command',
  sh: 'start-only-this-graphic.sh',
};
