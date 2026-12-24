# Share the setup for your equipment

This guide is for people who run a mixer, router, lighting desk or other device with NoaCG and want
to give others a head start. You do not need to write code.

A shared setup is a short text that says what works, and usually a page of Bitfocus Companion
buttons that others can import.

Today NoaCG presses a Companion button with an **HTTP cue** in the rundown, sent by NoaCG Bridge.
NoaCG cannot import a Companion page or show its buttons yet
([#4218](https://github.com/NoaCG/NoaCG-Studio/issues/4218)), so a shared page is imported in
Companion, and each cue is set up by hand in NoaCG.

## 1. Try it first

1. Start [NoaCG Bridge](https://noacg.studio/tools#bridge), version 0.15 or newer, and pair it with
   your browser. NoaCG cannot send the cue without it.
2. In the rundown, press **+ Add** and choose **HTTP cue**.
3. Set the method to **POST** and the URL to `http://127.0.0.1:8000/api/location/1/0/1/press`. The
   three numbers are the button's page, row and column in Companion. Pages count from 1, rows and
   columns from 0. If Companion runs on another computer, use that computer's address, and in
   Companion's start window set **GUI Interface** to your studio network. Everyone on that network
   can then open Companion, so do this only on a network you trust.
4. Take the cue in a rehearsal and watch the device. FAILED can mean that there is no button at that
   place. SENT means that Companion got the press, not that the device obeyed.

Try every button this way. Give separate buttons to On and Off. A button that switches back and forth
does the opposite on the second press.

## 2. Make the page safe to share

A page exported from Companion contains the settings of the connections it uses. That includes
the device's address, and it can include passwords.

1. Take out every button that uses a **System** action of Companion, such as **System: Run shell
   command**. We do not accept pages with such actions. Work on a copy of the page if you need those
   buttons yourself.
2. Open **Buttons**, then the **...** menu above the grid, and choose **Export page**.
3. Choose YAML or JSON, so that the file can be read.
4. If Companion offers **Include secrets**, turn it off. Not every module supports this.
5. Give the file a neutral name. The default name can contain your computer's name.
6. Open the file in a text editor. Replace the device's address with `192.168.0.10`, and remove
   passwords, tokens, stream keys, names and private notes. Search for `exec`, `app_restart` and
   `app_exit`: these are the System actions from step 1, and none should be left.
7. Import the cleaned file into an empty page and check that the buttons are still there. If you can,
   do it in a Companion that has nothing else in it.

An exported page does not include the custom variables or triggers that its buttons use. List those
in your notes, so that others can make them.

## 3. Write down what you tested

Copy this into a file called `README.md` and fill it in.

```markdown
# <Maker and model>

- Device firmware:
- Companion version, and the module's name and version:
- NoaCG Bridge version:
- Tested on (date, and real device or simulator):

## How the graphics reach the mixer
For example: fill and key from a DeckLink card into inputs 5 and 6.

## Buttons
| Page, row and column | What it does | Does its colour or text follow the mixer? |
| --- | --- | --- |

## Change before you use it
For example: the address, the input numbers, the key number, and any custom variables or triggers
to make first.

## Not tested, or known problems
```

Be exact about what you tried on a real device. "Not tested" is a useful answer.

## 4. Send it

Put both files in a new folder, `docs/playout/setups/<maker>-<model>/`, and open a pull request, as
[CONTRIBUTING.md](../../CONTRIBUTING.md) describes. If you have never made a pull request, GitHub can
do it in the browser:

1. Open [the setups folder](https://github.com/NoaCG/NoaCG-Studio/tree/main/docs/playout/setups),
   press **Add file**, then **Create new file**.
2. As the file name, type `<maker>-<model>/README.md`, for example `ross-carbonite/README.md`. The
   slash makes the folder. Paste your notes, commit the change and open the pull request. GitHub
   makes your own copy of the project for this, with a new branch, usually called `patch-1`.
3. In your copy, switch to that branch, open the new folder and add the Companion page with
   **Add file**, **Upload files**. Commit it to the same branch, and it joins the pull request.

Shared setups are under the [MIT licence](setups/LICENSE): anyone may use, change and
pass them on. Send only what you made yourself or are allowed to share that way.

For a setup, you can skip `npm run build`. A maintainer checks that the file contains nothing
private, that no button does more than control the device, and that it imports into Companion. We
cannot check most devices ourselves, so your notes are what others will rely on.

## 5. Use a setup from someone else

Import it into an empty page. Before you press anything, open each button in Companion and read its
actions: a button can do more than its name says. Then change the address and numbers to your own,
and press every button in a rehearsal before you use it in a show.

## 6. When something changes

If new firmware or a new module version breaks a setup, open an issue or a pull request that says
what changed.

If you want to write code for a device instead, read
[Add a playout system](ADD_A_PLAYOUT_SYSTEM.md) first.
