# Dictation in Creator, on the person's own computer

Status, 28 December 2026: rules agreed in outline, nothing built. Decided before: NVIDIA's Parakeet v3, on the person's own
computer, built late. The first thing to be cut when time runs out.

## Problem

The microphone button starts the dictation of the computer. On Windows that sends the voice to Microsoft, and Windows 10
has no Finnish or Swedish. On Linux there is no button at all.

## What a person gets

A press on the microphone, and what they say stands in the message: Finnish, Swedish, English and 22 more languages, without
choosing one. Nothing they say leaves the computer. Nothing is sent before they send it.

**Not part of it:** voice commands, words that appear while a sentence is still being said, translation, dictation in other
fields than the message, languages that the model does not know (Norwegian, Japanese, Chinese, Arabic and others).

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
| One minute without a cut | right, but 1.6 GB, and the makers warn that long pieces get much worse |

Seven sentences by computer voices, as a first look and no proof: English, German and French came out right, and one of the
Finnish and one of the Swedish ones. The others had one or two wrong words each: "lupee" for "lukee", "ilmes" for "Ilves",
"annöld" for "namnskylt". Names and terms of the trade need a look before sending. Real voices are still to be tried.

Licences: the model is CC BY 4.0 (the card of the export says so; the page of NVIDIA itself could not be opened from the
cloud and has to be read before release). The engine is Apache 2.0. Both allow this use. CC BY asks that NVIDIA is named.

## Rules

### The first press
1. The first press asks, in one small list: a download of about 490 MB for 25 languages that stays on this computer, or the
   computer's own dictation where there is one. The choice is remembered. Settings change it, and remove the download.
2. The download starts only from that press. It shows how far it is, can be stopped, and goes on after a lost connection.
   Creator can be used meanwhile.
3. Every file is checked against a checksum that Creator brings. A file that is not the one is never opened.
4. The parts have their name only when all of them are there and right. Half a download is never taken for a whole one.
5. Too little room on the disk is said before the download, with what is needed.

### Listening
6. The microphone is open only between a press and the end of listening. The end is a second press, Escape, sending the
   message, leaving the project, closing the window, a computer that goes to sleep, or a minute without speech.
7. While it is open the button says so with its color, its name and how loud it is. It never looks the same as closed.
8. Only the window itself can open it, and only after the press. A graphic, its control panel and the hidden windows that
   take pictures never can, whatever their pages ask for. The answer to every other wish of a page stays no.
9. The sound stays in memory and goes when it is written down. It is in no file, no log and no problem report.
   What was said is in no log either.
10. The model runs in a process of its own. If that ends or hangs, Creator goes on, says so, and the next press starts it
    anew. It ends five minutes after the last use, so its memory is free again.

### The words
11. Sound is cut where the person is silent, at 15 seconds at the latest where it is quietest. Each piece is written when it
    is ready, in the order it was said.
12. The words go in at the cursor of the message, with a space where one is needed, and keep what was typed there. Typing at
    the same time works. One Ctrl+Z takes back one piece.
13. Dictation never sends. A person who presses Send while it listens sends the message with the last words in it: listening
    ends, the last piece is written, then it goes. If that piece does not come within five seconds, the message is not sent,
    and the window says why.
14. The words belong to the project in which they were said. A piece that is ready after the person went to another project
    goes into the draft of the first one, never into the other.
15. Silence, a cough or music gives no words.

### When it does not work
Each has its own sentence, and what to do. None of them is silent.
16. No microphone. The system refuses it (with a button to that page of the settings). Another program holds it. It is
    unplugged while it listens: what was said until then is written.
17. The model cannot start, for example without enough memory: the window offers the computer's own dictation.
18. Offline: everything after the download works.

## Failure cases and where each is tried

| Case | Where |
| --- | --- |
| Wrong checksum, lost connection, full disk, stopped, two presses, an older version there | Node tests with a local server |
| Cutting at silence, order of the pieces, the space at the cursor | Node tests with short sound files |
| The process ends, hangs or is slow; five minutes; Send while the last piece is on its way | Node tests with a stand-in engine |
| A graphic, a control panel or a hidden window asks for the microphone | window walk, with Chromium's pretend microphone |
| Press, speak, text at the cursor, Ctrl+Z, change of project, Send | window walk, the same way, with a stand-in engine |
| The real engine and model on Windows, Mac and Linux: one sentence in Finnish, Swedish and English | started by hand on GitHub, since the download is large |
| A real microphone, real voices, an ordinary laptop, the question of Windows and macOS for the microphone | a person's own computer |

## Accepted when

- AC-1: on a fresh installation one press and one yes lead to dictated Finnish in the message, also with the network off
  after the download.
- AC-2: no request leaves the computer while a person dictates, and no file with sound is written.
- AC-3: a graphic that asks for the microphone gets a no, before, during and after dictation.
- AC-4: nothing is ever sent without the person's own Send.
- AC-5: a sentence of five seconds stands there within two seconds on an ordinary laptop of the last five years.
- AC-6: names of the 30 sentences read by at least two people are right in 4 of 5, or the window tells people to look.
- AC-7: the privacy page in Creator and the Privacy Policy say what is downloaded, from where, and that the voice stays.

## Risk

High: it opens a microphone. The rules above get a second reader before the code, and the final diff another one.
Shows on air are not touched. Saved work is not touched, except the text of an unsent message.

## Open

1. **Where the download comes from.** The makers' own file on GitHub is replaced from time to time (the one measured is of
   25 December), and then the checksum refuses it and nobody can download. Two ways: the same files at a fixed version on
   Hugging Face, or our own copy as a file of a release. Proposed: Hugging Face at a fixed version, and our own copy only
   if that proves undependable. To try from GitHub's machines, since the cloud here cannot reach it.
2. **The new privacy text** needs a yes before release.
3. **The engine:** fetched together with the model, by the same press, as the part for Claude Code is. The installer
   does not grow.
