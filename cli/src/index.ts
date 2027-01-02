#!/usr/bin/env node
// `noacg` - THE NoaCG CLI (docs/AGENT_CLI.md). One artifact, three entrances: this terminal,
// `noacg mcp` (the same verbs as an MCP server), and the Claude Code / Codex plugin, which
// bundles both with the noacg-graphic skill. There is no second implementation anywhere.
//
// An external coding agent's door into NoaCG: scaffold a graphic from a type or a field list,
// validate + bench it (and see it), inspect the operator surface it earns, package it, and -
// with a scoped agent key - save it straight into the user's library (docs/AGENT_SAVE.md). Every
// authoring command but one drives the deployment's own /bridge page through a contained headless
// browser; nothing here re-implements the studio. The one is `preview`, which serves the package
// folder as it is for a person to watch, with the control panel the deployment generated for it. `--json` on any command prints one JSON object on stdout for an
// agent to parse.

import { browserLeft, closeBrowser } from './browser.js';
import { cliVersion } from './config.js';
import { EXIT_OK, EXIT_USAGE, Out, parseArgs, type ParsedArgs } from './output.js';
import { runDoctor } from './commands/doctor.js';
import { runTypes } from './commands/types.js';
import { runFonts } from './commands/fonts.js';
import { runScaffold } from './commands/scaffold.js';
import { runValidate } from './commands/validate.js';
import { runInspect } from './commands/inspect.js';
import { runSheet } from './commands/sheet.js';
import { runScreenshot } from './commands/screenshot.js';
import { runCoverage } from './commands/coverage.js';
import { runPreview } from './commands/preview.js';
import { runRecord } from './commands/record.js';
import { runPack } from './commands/pack.js';
import { runPicture } from './commands/picture.js';
import { runPsd } from './commands/psd.js';
import { runDocs } from './commands/docs.js';
import { runSkill } from './commands/skill.js';
import { runLogin } from './commands/login.js';
import { runLogout } from './commands/logout.js';
import { runWhoami } from './commands/whoami.js';
import { runProductions } from './commands/productions.js';
import { runOperate } from './commands/operate.js';
import { runProfile } from './commands/profile.js';
import { runStatus } from './commands/status.js';
import { runSave } from './commands/save.js';
import { runCaspar } from './commands/caspar.js';
import { runBridge } from './commands/bridge.js';
import { runCompanion } from './commands/companion.js';
import { runStinger } from './commands/stinger.js';

const USAGE = `noacg v${cliVersion()} - the NoaCG CLI: make broadcast graphics for NoaCG Studio.

This one tool has three entrances: this terminal, "noacg mcp" (the same verbs as one MCP tool,
for any MCP client), and the Claude Code / Codex plugin, whose noacg-graphic skill runs this
terminal (the optional noacg-mcp plugin adds the server). Same package either way.

Usage: noacg <command> [options]   (add --json to any command for machine-readable output)

  doctor                         What browser and which NoaCG deployment (NOACG_URL) will be used.
  types [<id>]                   The graphic types NoaCG knows: fields, events, designs, neutral scaffold.
                                 With an id, that one type in full; --sheet <file.jpg> adds a picture of
                                 its designs side by side, to choose --design by its look.
  fonts                          The bundled faces: id for --font, weights, whether digits hold one width.
  fonts add "<family>" <dir>     Download a Google Fonts family into the package's fonts/ with its licence
                                 text, and add its @font-face rules to template.css. A family whose open
                                 licence cannot be checked is refused and nothing is written.
  scaffold --type <id> [--design <id>|neutral] [--name N] [--font <id>] [--set key=value]... --out <dir>
  scaffold --fields "Label:kind[=value],..." [--name N] [--font <id>] --out <dir>
                                 Kinds: text lines number color select toggle image hidden.
                                 A select lists its options: "Pick:select=|A|B" (leading | = none).
                                 A comma inside a value is written \\, ("Role:text=Chair\\, Board").
                                 --font takes an id from noacg fonts. --resolution 1080x1920 makes it
                                 upright; without it the picture is 1920x1080.
  scaffold --svg <file.svg> [--as <type>] [--fill] [--name N] --out <dir>
                                 Your artwork as it is: layer names, then the drawing itself, decide
                                 fields and behaviour; prints the mapping. --as says what it is
                                 (quiz, score, vote, none...) when you know. --fill fills empty boxes from layer positions.
  psd <file.psd> --out <dir> [--artboard "<name>"]
                                 A Photoshop file (PSD or PSB) as artwork.svg with the same layers, for
                                 scaffold --svg: text in one style stays text, a shape in one colour
                                 stays a shape, the rest are pictures. Beside it go picture.png, as
                                 Photoshop saved it, and report.json: what each layer became and
                                 whether the graphic looks the same. Nothing leaves this computer.
  psd <file.psd> --list          Its size, colours, layers and artboards.
  picture <file> <dir>           Copy a picture you made into the graphic's images/ folder and print the
                                 path to use. PNG, JPEG, WebP, GIF or AVIF; never replaces a file. A PNG or
                                 JPEG over 500 kB is written as WebP, a tenth of the size.
  validate <dir|zip> [--no-bench] [--no-house-contract] [--screenshots <dir> [--background <bg>]]
                                 [--zip <file.zip>], the checked package as one file: an OGraf Graphic
                                 for any OGraf renderer, and a NoaCG package.
  validate --rundown <cues.json> Whether every folder and pin of the rundown names one cue or folder.
  inspect <dir|zip|.noacgpack.json> [--graphic <name>]
                                 The operator surface NoaCG derives from the graphic's own contract;
                                 of a set, every graphic or the one named.
  inspect --rundown <cues.json>  The rundown's cues, folders and pins, as the operator will meet them.
  sheet <dir|zip> --out <file.xlsx|file.csv>
                                 A spreadsheet to fill the graphic from, holding its present values:
                                 a table with rows and columns where the field titles make one.
  sheet <dir|zip|.noacgpack.json> --check <file|Google Sheets link> [--graphic <name>] [--tab <sheet>]
                                 What every field takes from the filled-in sheet, and what does not
                                 arrive. Of a set, for every graphic or the one named. A workbook is
                                 read from the sheet that fits best, or --tab.
                                 Both print the lines that connect the sheet in a rundown.
  screenshot <dir|zip> [--state off|onair|stress] [--data k=v]... [--event <op>]... [--at <time>]
             [--background transparent|checker|video|light|busy|<colour>|<image>] --out <png>
                                 One frame. --event runs ops after the Take, in order: an event's
                                 name, take, next, out, field=value (an update, e.g. "f1=Popcorn")
                                 or wait:<time>; --at is how long after the last one: 1.5s, 800ms,
                                 2m or 1:30.
  screenshot <dir|zip> --against <picture> --out <png>
                                 The frame under the picture it was made from, at the same size, with
                                 the share of pixels that differ and the places where most of them are.
  screenshot <dir|zip> --event <op>... --screenshots <dir>
                                 A settled frame after EVERY op, all from one Take (for a moment
                                 part way through a move, use --at): presses.jpg shows them side
                                 by side, and the text says what each press moved, that it was
                                 refused, and which of the graphic's actions were not pressed.
  screenshot <dir|zip> --panel [--state off] [--data k=v]... [--event <op>]... --out <png>
                                 The operator's control panel instead of the graphic, after the
                                 Take and each op was pressed on it: the buttons as grouped, the
                                 ones greyed at that moment, and the numbers a press moved.
                                 --state off shows it before the first Take.
  preview <dir>... [--open] [--port N] [--foreground]
                                 The graphic playing on a local page with its own control panel,
                                 following every edit to the folder. Prints the address and returns;
                                 Several folders share one page, side by side or stacked back to front.
                                 --open also opens it in your browser. It needs no account and no
                                 network. Its Tune tab writes colours, sizes and speed to the files.
  preview status <dir>...        What the person did on that page: the element they clicked, the
                                 values they tuned since the last status, field values, on air or not.
  preview stop <dir>...          Stop it. It also stops by itself after 30 minutes with no page open.
  coverage <dir|zip> --out <dir> [--data f0=Anna]... [--stress <values.json>] [--frames]
                                 The frames to look at before handing in: each value set on dark
                                 and light grounds; the Take, every event and step, an update, Out
                                 and a second Take after Out as timed strips (one picture of its
                                 moments, plus the state each settles in as a frame); field crops.
                                 A graphic with steps is also shot at its last step with long and
                                 empty values, and Out and the second Take start there. Settled is
                                 1.5 s, or later when the GSAP or CSS animation the press started
                                 runs longer (up to 9 s); timers are not waited for. The Take
                                 and each event are shot once more at 10 s. Events are
                                 pressed from the settled Take; up to 5 Nexts are walked.
                                 Writes coverage.json beside them, and review.json: one verdict to
                                 set per picture (standsFor names the states it is the frame of).
                                 An image field is also tried with a wide and a tall picture: a
                                 text it covers or pushes out is a Finding. --frames writes a frame per moment instead.
                                 --data sets a value for the presses, steps, updates and Out, over
                                 the sample: a winner left empty in it, before Reveal is pressed.
                                 --stress gives the long values to use: a JSON object of field id =
                                 value ({"f0": "A long question"}, plus "logo" and "background";
                                 an image field or logo takes a drawn stand-in, "bright: a crest"
                                 or "dark: a crest", never a file),
                                 or a brief holding one as "stress".
  record <dir|zip> --out <record.json> [--review <review.json>] [--name N] [--folder F]
                                 Validate, then write the library record save would send, and the
                                 package zip beside it, without saving anything. --review refuses
                                 unless every picture of the current coverage has its verdict.
  pack <dir|zip>... --name N [--save] [--out <folder|file.noacgpack.json>] [--rundown <cues.json>] [--layer n]...
                                 One graphic or several as one package: --save sends it to your NoaCG
                                 Home to Install. --out <new folder> writes it ready for OBS or vMix on this
                                 computer, with an operator page and no account, and prints each address;
                                 a .noacgpack.json written earlier can be the package.
                                 --for spx --out <file.zip> writes it for SPX: the graphics and an SPX
                                 project with the rundown.
                                 --rundown takes a list of cues, or {"cues": [...], "folders": [{"name",
                                 "cues": [cue labels], "mode": "manual"|"together"}], "pins": [{"cue": label}
                                 or {"folder": name} or {"graphic": name}]} to hand the operator folders and
                                 pins as well.
                                 With one graphic it also takes a .csv, .tsv or .xlsx: a cue per row,
                                 its first row naming the graphic's fields by their labels. A cue's
                                 "duration", or a Duration column, is its seconds on air, then Out.
  stinger <dir|zip> [--for obs] [--video 1080p50] --out <file or folder> (--sound <file.wav> | --silent) [--data k=v]...
                                 A transition graphic as the movie or pictures a mixer plays over a
                                 cut, transparent. --for names the mixer (obs, casparcg, vmix,
                                 atem-1me-ps4k...; a wrong name lists them) and --video what it runs at:
                                 the kind of file, size and rate follow. It is drawn frame by frame on
                                 this computer, and nothing is written unless it starts and ends empty
                                 and hides the whole picture between. Prints the frame to cut on and
                                 how to set it up, and puts a picture of the moments beside it.
                                 Another mixer: --format mov|png|tga|prores|webm, as its manual says
                                 (prores and webm need FFmpeg, --ffmpeg names it).
  docs [skill|contract|package|validator|control|preview|setup|self-check|critique|hand-in|share|show|values|design-notes]
  docs recipe [<id>]             What one kind of graphic needs (a scoreboard, a timer, a poll...).
  skill install antigravity      Give the skill to every Antigravity session on this computer. Run it again
                                 after an update. In Claude Code and Codex the noacg plugin brings it.
  login [--name N] [--no-browser] [--key <noacg_ak_...>]
                                 Get a scoped agent key for this machine (opens the consent page).
  logout [--local]               Revoke and forget this machine's key.
  whoami                         Which key this machine holds, whether it is still valid, and
                                 whether the account allows NoaCG to use its data to improve NoaCG.
  profile [favourite <name> [--out dir]]
                                 What the account knows about how the user works: agent mode, brands
                                 (styles) with their notes, the default brand, favourite graphics.
                                 favourite copies one into a new folder to adapt and save as new.
  productions [<name|id>]        The user's productions and what is on air in each. With one: its
                                 graphics, its rundown with every cue's texts, and what is on air.
                                 It only reads: nothing here plays, stops or publishes.
  operate [ask <name|id> [--on-air] | take|retake|update|next|out <cue> | action <graphic> <control> [value]
           | all-out | stop] [--set <field>=<text>]...
                                 Play a rehearsal of a production the user has open and has not
                                 published, or with ask --on-air a published one, which viewers see.
                                 ask waits until they press Allow on that page, once for the whole
                                 show. Alone it says how it stands: the cues, what is on and its
                                 controls. A cue edited since you looked is refused. --set gives a
                                 cue values with take, retake or update, only in a practice
                                 (Setup, Practice on that page), which forgets them as it ends.
  save <dir|zip>... [--name N] [--folder F] [--no-bench] [--brief-file <txt>]
       [--production N [--rundown <cues.json>] [--layer n[,n...]]
                       [--plan] [--update | --again]
                       [--player obs|vmix|browser|casparcg]]
                                 Validate, then put the graphics in your NoaCG library in one
                                 delivery; the same command again resumes it, never a second copy.
                                 --production also makes a production of them, ready to open,
                                 and says how to take it to air in --player. --rundown as for pack:
                                 folders and pins come with a new production. So do cues that are no
                                 graphic, one of "osc", "http", "midi", "companion" or "clip" in place of
                                 "graphic", and "devices": [{"name", "host", "port"}] for the OSC ones. Each
                                 message stays locked until the user tests or allows it in the studio.
                                 "sheets": [{"name", "link", "shape"}] connects Google Sheet tabs that
                                 "bindings" follow, as "sheet.<name>.values.<name in column A>".
                                 --plan says what the save would do there, and saves nothing.
                                 A graphic saved into it before is never added twice unasked:
                                 --update brings it to this version, --again adds it as new.
                                 --brief-file: what the user asked for, kept for review only when
                                 whoami says the account allows it.
  status <id>                    What a save or pack --save delivered, and whether it is there now.
  bridge [--port 8899] [--origin URL]... [--vmix-port 8099] [--obs-config DIR] [--no-open] [--quiet] [--allow-public-osc]
                                 Run NoaCG Bridge: the local process that lets the NoaCG page
                                 drive a playout server (docs/BRIDGE.md). 127.0.0.1 only.
  caspar status|send|play|stop   Talk AMCP to a CasparCG server from the terminal, no browser.
  companion [--address 127.0.0.1:8000] [--page N]
                                 The buttons of a Bitfocus Companion on your network, with the place
                                 and names a Companion cue needs. Reads only: it presses nothing.
  mcp [--root <dir> [--pictures-from <dir>]...] [--no-save]
                                 Run as an MCP server over stdio: one tool, noacg, command = the verb.
                                 --root holds it to one folder: it reads and writes packages nowhere
                                 else, links included; --pictures-from lets
                                 picture also read from that folder. --no-save leaves out save and never sends
                                 anything to your NoaCG; pack still writes its file.

Environment: NOACG_URL (default https://noacg.studio), NOACG_BROWSER (a Chromium executable),
             NOACG_AGENT_KEY (a key for CI - beats the stored one),
             NOACG_CREDENTIALS_DIR (where login keeps its key; default the config dir).
Exit codes: 0 clean, 1 findings / refused, 2 usage or IO error.`;

/** One verb's lines of USAGE - its own line(s) and their indented continuation - or null for a
 *  word that is not a verb. Cut from the one text, so the two can never disagree. */
function usageFor(verb: string): string | null {
  const lines = USAGE.split('\n');
  const verbLine = (l: string) => /^  [a-z]/.test(l);
  const picked: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!verbLine(lines[i]) || lines[i].slice(2).split(' ')[0] !== verb) continue;
    picked.push(lines[i]);
    while (i + 1 < lines.length && /^ {3,}\S/.test(lines[i + 1]) && !verbLine(lines[i + 1])) picked.push(lines[++i]);
  }
  if (!picked.length) return null;
  return `Usage: noacg ${verb} ...   (add --json for machine-readable output; noacg --help lists every command)\n\n${picked.join('\n')}`;
}

type Command = (args: ParsedArgs, out: Out) => Promise<number>;

const COMMANDS: Record<string, Command> = {
  doctor: runDoctor,
  types: runTypes,
  fonts: (args, out) => runFonts(args, out),
  scaffold: runScaffold,
  picture: runPicture,
  psd: runPsd,
  validate: runValidate,
  inspect: runInspect,
  sheet: runSheet,
  screenshot: runScreenshot,
  preview: runPreview,
  coverage: runCoverage,
  record: runRecord,
  pack: runPack,
  stinger: runStinger,
  docs: runDocs,
  skill: runSkill,
  // Loaded only when asked for: the MCP SDK and its schema library cost every other command a
  // startup, and the terminal verbs never need them.
  mcp: async (args, out) => (await import('./mcp.js')).runMcp(args, out),
  login: runLogin,
  logout: runLogout,
  whoami: runWhoami,
  profile: runProfile,
  productions: runProductions,
  operate: runOperate,
  save: runSave,
  status: runStatus,
  caspar: runCaspar,
  bridge: runBridge,
  companion: runCompanion,
};

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const out = new Out(args.flags.json === true);
  const name = args._[0];
  if (args.flags.version === true || name === 'version') {
    out.result({ ok: true, version: cliVersion() });
    out.say(cliVersion());
    return EXIT_OK;
  }
  // Asking for help is not a mistake: `--help` and `help` exit 0, with one verb's usage when
  // one is named (`noacg scaffold --help`, `noacg help scaffold`, `noacg --help scaffold`).
  // Only a bare `noacg` is a usage error, so a script that forgot its verb notices.
  const helpFlag = args.flags.help;
  if (helpFlag !== undefined || name === 'help') {
    // `--help` swallows the next word as its value, so `inspect --help ./g` names a path there:
    // a verb typed first wins, and the flag's word counts only when no verb came before it.
    const topic = name === 'help' ? args._[1] : name ?? (typeof helpFlag === 'string' ? helpFlag : undefined);
    out.say((topic && usageFor(topic)) || USAGE);
    return EXIT_OK;
  }
  if (!name) {
    out.say(USAGE);
    return EXIT_USAGE;
  }
  const command = COMMANDS[name];
  if (!command) {
    out.say(`Unknown command "${name}".\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  // A reader that stops early (`noacg validate ./g | head -2`) closes stdout under us. Node throws
  // that as an unhandled EPIPE with a stack trace and stops mid-command, which can leave validate's
  // regenerated files half written. The rest of the output has nowhere to go, so drop it and let
  // the command finish (issue #769). The MCP server's stdout is its transport, and its own.
  // `2>&1 | head` closes stderr the same way.
  if (name !== 'mcp') {
    for (const stream of [process.stdout, process.stderr]) {
      stream.on('error', (e: NodeJS.ErrnoException) => {
        // A terminal window closed under the Bridge: it stops by itself, once its actions are done.
        if (name === 'bridge' && e.code === 'EIO' && process.platform !== 'win32') return;
        if (e.code !== 'EPIPE' && e.code !== 'ERR_STREAM_DESTROYED') throw e;
      });
    }
  }
  try {
    return await command(args, out);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (out.json) out.result({ ok: false, error: message });
    out.log(`noacg: ${message}`);
    // Every failure that reaches here is exit 2. A UsageError is the argument grammar refusing;
    // anything else is IO or the bridge, which the documented contract also calls a 2 - only
    // findings and an explicit refusal are exit 1, and those return their own code above.
    return EXIT_USAGE;
  } finally {
    if (name !== 'mcp') await closeBrowser();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
    // What was said goes out first: a pipe can still hold a part of it.
    if (browserLeft()) process.stdout.write('', () => process.stderr.write('', () => process.exit()));
  },
  (e) => {
    process.stderr.write(`noacg: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = EXIT_USAGE;
  },
);
