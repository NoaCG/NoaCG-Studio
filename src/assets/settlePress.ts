// A PRESS ACTS A FRAME AFTER IT LANDS. A state's calls sit on its timeline, which starts on the next
// frame, so a value sent right behind a press reaches the graphic before the press's own code has run,
// and that code then has the last word. A hockey penalty given in play was told when it started and
// then held itself again (#5375). This runs what the presses have started and not yet begun, so the
// value that follows stands, whoever wrote the graphic. Each such timeline only moves past its start:
// its motion plays on as it would. As text, for every page that applies commands to a graphic:
// preview/composeDocument.ts, control/receiverScript.ts and control/localReceiver.ts.
// ES5 and no backtick or "${": it goes inline into pages for old playout browsers.
export const SETTLE_PRESS_JS = `function settlePress() {
  try {
    if (typeof noacgMachine === 'undefined' || typeof noacgGroupTl === 'undefined') return;
    noacgMachine.groups.slice(1).forEach(function (group) {
      var tl = noacgGroupTl[group.id];
      if (tl && tl.time() === 0) tl.time(0.001);
    });
  } catch (e) {}
}`;
