# Dictation in Creator, on the person's own computer

Status, 28 December 2026: built and switched on for Windows and Linux. `src/speech.json` names the address of the model;
without one the microphone button is what it was: the dictation of the computer. The engine is NVIDIA's Parakeet v3, on the person's own computer.

## Problem

The microphone button starts the dictation of the computer. On Windows that sends the voice to Microsoft, and Windows 10
has no Finnish or Swedish. On Linux there is no button at all.

## What a person gets

A press on the microphone, and what they say stands in the message: Finnish, Swedish, English and 22 more languages, without
choosing one. Nothing they say leaves the computer. Nothing is sent before they send it.

**Not in the first version:** the Mac (it keeps its own dictation until the points under "The Mac" are tried on a real one),
sending while it still listens, words that appear while a sentence is being said, voice commands, translation, other fields
than the message, and languages that the model does not know (Norwegian, Japanese, Chinese, Arabic and others).

**What stays as it is:** the computer's own dictation, for those languages and for everybody who does not want the download.
A person who never presses the microphone downloads nothing and sees nothing new.

## Measured, 28 December 2026

On a cloud machine (Xeon at 2.1 GHz), two threads, the model in its small form (int8), sherpa-onnx 2.0.4 for Node:

| What | Result |
| --- | --- |
| Download, packed | 488 MB. On the disk 671 MB |
| The engine | 25 MB on Windows, 37 MB on a Mac, 35 MB on Linux |
| Ready after the press | 1.8 seconds |
| A sentence of 4 to 6 seconds | 0.3 to 0.5 seconds after it ends |
| Memory | 0.9 GB while it is ready |
| One minute in one piece | right, but 1.6 GB, and the makers warn that long pieces get much worse |

Seven sentences by computer voices, as a first look and no proof: English, German and French came out right, and one of the
Finnish and one of the Swedish ones. The others had one or two wrong words each: "lupee" for "lukee", "ilmes" for "Ilves",
"annöld" for "namnskylt". Names and terms of the trade need a look before sending. Real voices are still to be tried.

Through the whole window, with the seven sentences as the microphone: one or two wrong words in most, and the last words stand there
0.1 seconds after the second press. The help that browsers give to calls (against echo and noise) is off: it took the beginnings of
words away.

Licences: the model is CC BY 4.0 ("Use of this model is governed by the CC-BY-4.0 license", NVIDIA's own page, read on 28
December 2026). The engine is Apache 2.0. Both allow this use. CC BY asks that NVIDIA is named.

## Rules

### The first press
1. The first press asks, in one small list: the download, with its size and the names of the languages, or the computer's own
   dictation where there is one. The choice is remembered. Settings change it and remove the download. The computer's own
   dictation stays one press away, for a language that the model does not know: it would write wrong words, not an error.
2. The download starts only from that press. It shows how far it is, can be stopped, and goes on where it was after a lost
   connection. It ends when nothing comes any more, not after a fixed time. Creator can be used meanwhile.
3. It goes to the disk piece by piece, into a folder of its own that no other part of Creator clears.
4. Every file is checked against a checksum that Creator brings, and the engine again before each start. Nothing else is
   opened, and nothing is unpacked outside that folder. The parts have their name only when all are there and right.
5. Too little room on the disk is said before the download, packed and unpacked counted together.
6. Removing Creator asks about the model apart from the chats, since it is large.

### The microphone
7. It is open only between a press and the end of listening. The end is a second press, Escape while no list or dialog is
   open, Send, leaving the project, a window that is hidden, minimised or closed (before it disappears),
   a press into another program (a click into a graphic in Creator does not count, nor the system's own question), a locked or sleeping
   computer, a minute without speech, five minutes in any case, or an engine that ended. The page and the program both keep
   these times, never the engine.
8. Each press has a number. A microphone that opens for an older one, because the question of the system took long, is closed
   at once.
9. As long as it is open, a sign outside the message says so, in words and color. Until it is open the sign says
   "Starting". What is said from then on is kept, also before the engine is ready.
10. Only the page of Creator's own window can open it, for sound alone, once after each press. The rule that every graphic,
    control panel and hidden window gets a no for everything stays as it is. The narrower rule stands beside it.
11. The sound stays in memory and goes when it is written down. No sound of it is in a file, a log, a problem
    report or a request, and no text of it either until the person sends the message, but for one:
    a message that is not sent yet is kept in the project's record on this computer, whether it was typed or said.

### The engine
12. It runs in a process of its own that gets sound and gives text. It needs no microphone, no network and no settings of the
    person. It ends five minutes after the last use, so its memory is free again.
13. When it ends or does not answer, the microphone closes, the window says that the last words are lost, and the next press
    starts it anew.

### The words
14. Sound is cut where the person is silent, after 15 seconds at the shortest pause, and after 20 seconds in any case. The pieces come in the order
    in which they were said. Silence, a cough or music gives no words.
15. The words go only into the message, at its cursor, with a space where one is needed. They replace nothing, take the
    cursor from no other field, and wait while a dialog is open, a word is being typed or an input method is composing.
16. While it listens or writes, Ctrl+Z never reaches the project. Otherwise a person who takes back words would change a
    graphic. After that it stays with the message until it is sent or the cursor has left it, however often it is pressed.
17. **Send while it listens only ends listening** and writes the last words. Until they stand there, or are said to be lost, Send does
    nothing and shows that it still writes. The person reads them and presses Send again.
    Nothing is ever sent by itself, also not later.
18. Leaving the project ends listening. What is not written yet is dropped, and the window says so. Words never come into
    another project, and a sent message that is refused goes back to the draft of its own project (#4718).

### When it does not work
19. Each has a sentence of its own with what to do: no microphone; the system refuses it, with a button to that page of the
    settings; it cannot be opened, for example because another program holds it; it was unplugged; nothing but silence
    arrives (after a few seconds, with the name of the device); the engine cannot start.
20. Creator offers the computer's own dictation then, and never changes to it by itself: on Windows it sends the voice to
    Microsoft.
21. Everything after the download works without internet.

## The Mac

Before it comes there, on a real Mac: the yes for the microphone counts for Creator alone, and a program that an agent starts
still has to ask; the question does not come back after each update, with a signature that names no company; a yes that comes
after a no counts only after a new start, and the window says that. The text that the Mac shows for the microphone changes.

## Failure cases and where each is tried

| Case | Where |
| --- | --- |
| Wrong checksum, lost connection and going on, a stall, another page in place of the file, too little room, stopped, two presses, an older version there | Node tests with a local server |
| The space at the cursor | Node tests |
| Cutting at silence and by force, order of the pieces | by hand with the real engine: seven sentences in a row, and 39 seconds of speech without a pause |
| Who may open the microphone: each kind of page and wish, directly at the rule | Node tests |
| The engine ends, hangs, is slow or never gets ready; five minutes; a changed engine file | Node tests with a stand-in engine |
| A graphic, a control panel and the hidden window ask for it, before, during and after | window walk, with Chromium's pretend microphone, without its switch that says yes to everything |
| A late microphone after a second press, after leaving | window walk with a delayed one |
| Press, speak, words at the cursor, typing meanwhile, an open dialog, two times Ctrl+Z after the last words, leaving, two quick presses on Send, a held Enter key, a microphone that is missing, in use or refused, a refused message after a change of project | window walk, with a stand-in engine |
| The real engine inside Electron on Windows and Linux | `creator-speech.yml`, by hand and when the engine changes, since the download is large. From the real address once there is one |
| A real microphone, real voices, an ordinary laptop, Windows' own switch for the microphone | a person's own computer |

## Accepted when

- AC-1: on a fresh installation on Windows one press and one yes lead to dictated Finnish in the message, also with the
  network off after the download.
- AC-2: dictation causes no request, no sound of it is in a file, and no text of it is anywhere but in the message
  until that is sent, and in the record that keeps this message for the next start.
- AC-3: a graphic, a control panel and a hidden window that ask for the microphone get a no at every moment.
- AC-4: nothing is sent without a press on Send after the last words stood there.
- AC-5: a sentence of five seconds stands there within two seconds on an ordinary laptop of the last five years.
- AC-6: of 30 Finnish and Swedish sentences read by at least two people, 24 need no more than one word corrected.
- AC-7: the privacy page in Creator and the Privacy Policy say what is downloaded, from which hosts, and that the voice stays.
- AC-8: listening ends whenever Creator's window is not the one in use, so the sign is there as long as the microphone is open.

## Risk

High: it opens a microphone, runs a downloaded program, and its words go to an agent that can run commands. A second reader
went through these rules before the code (agreed, with corrections that are in this text). The final diff gets another one,
and a real Windows computer comes before a release. Shows on air and saved graphics are not touched.

Two repairs in the same change count at once, also while dictation is switched off: a message names its project (#4718), and
Creator waits at most ten seconds for the answer of a page (before, it could wait for ever). When the control panel of a graphic
does not answer in that time, "Add to Studio", a picture and a stinger take the values that are known, as they do for a panel
that is not there.

## Known limits

- Only the removal on Windows asks about the model. On Linux the button in the settings takes it away.
- Linux does not tell a program that the screen was locked. Creator asks once a second while it listens, and a desktop that does
  not answer ends it only when the lock takes the keyboard away, or after a minute without speech.
- Sleep, closing the window while it listens, and a disk that fills up in the middle are handled and not tested.

## Open

1. **Where the download comes from.** Our own copy, agreed: a release named `creator-speech-<version>` in this repository, made
   by `release-creator-speech.yml` from the files of the makers, after a check against `creator/src/speech.json`. It names
   NVIDIA, the licence and what was changed. A new model is a new version, released first.
   GitHub's Linux and Windows machines download from there and hear a recording (`creator-speech.yml`).
2. **The new privacy text** is agreed and in Creator. The Privacy Policy of the site follows on release day.
3. **The engine** comes from npm at a fixed version, with the checksum in Creator's own lock file, by the same press.
