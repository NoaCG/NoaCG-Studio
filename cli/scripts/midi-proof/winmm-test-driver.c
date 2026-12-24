// A Windows MIDI output driver that writes down what it is handed: three outputs, two of one name.
// Windows' own MIDI library (winmm) loads it into whichever program opens an output, as it loads a
// device maker's driver, so the bytes in the file are the bytes a device's driver would be given.
// Only for prove.mjs, on a build machine. Each line: the output's number, then the bytes in hex.

#include <windows.h>
#include <mmsystem.h>
#include <mmddk.h>
#include <stdio.h>

static const WCHAR *NAMES[] = { L"NoaCG Proof", L"NoaCG Twin", L"NoaCG Twin" };
static HMIDIOUT handles[3];
static DWORD_PTR callbacks[3], instances[3];
static DWORD flags[3];

static void write_down(UINT device, const unsigned char *bytes, DWORD count) {
  WCHAR path[MAX_PATH];
  FILE *file;
  DWORD i;
  if (!GetEnvironmentVariableW(L"NOACG_MIDI_PROOF_LOG", path, MAX_PATH)) return;
  if (_wfopen_s(&file, path, L"ab")) return;
  fprintf(file, "%u", device);
  for (i = 0; i < count; i++) fprintf(file, " %02x", bytes[i]);
  fprintf(file, "\n");
  fclose(file);
}

static void tell(UINT device, DWORD message, DWORD_PTR a) {
  if (callbacks[device]) DriverCallback(callbacks[device], HIWORD(flags[device]), (HDRVR)handles[device], message, instances[device], a, 0);
}

__declspec(dllexport) LRESULT CALLBACK DriverProc(DWORD_PTR id, HDRVR driver, UINT message, LPARAM a, LPARAM b) {
  (void)id; (void)driver; (void)message; (void)a; (void)b;
  return 1;
}

__declspec(dllexport) DWORD WINAPI modMessage(UINT device, UINT message, DWORD_PTR user, DWORD_PTR a, DWORD_PTR b) {
  (void)user;
  if (message == DRVM_INIT || message == DRVM_EXIT) return MMSYSERR_NOERROR;
  if (message == MODM_GETNUMDEVS) return 3;
  if (device >= 3) return MMSYSERR_BADDEVICEID;
  switch (message) {
    case MODM_GETDEVCAPS: {
      MIDIOUTCAPSW caps;
      ZeroMemory(&caps, sizeof caps);
      caps.wMid = 0xFFFF; // no registered maker
      caps.wPid = 0;
      caps.vDriverVersion = 0x0100;
      caps.wTechnology = MOD_MIDIPORT;
      caps.wChannelMask = 0xFFFF;
      wcscpy_s(caps.szPname, MAXPNAMELEN, NAMES[device]);
      memcpy((void *)a, &caps, b < sizeof caps ? b : sizeof caps);
      return MMSYSERR_NOERROR;
    }
    case MODM_OPEN: {
      const MIDIOPENDESC *open = (const MIDIOPENDESC *)a;
      handles[device] = (HMIDIOUT)open->hMidi;
      callbacks[device] = open->dwCallback;
      instances[device] = open->dwInstance;
      flags[device] = (DWORD)b;
      tell(device, MOM_OPEN, 0);
      return MMSYSERR_NOERROR;
    }
    case MODM_CLOSE:
      tell(device, MOM_CLOSE, 0);
      return MMSYSERR_NOERROR;
    case MODM_DATA: {
      const unsigned char *bytes = (const unsigned char *)&a;
      const int kind = bytes[0] & 0xF0;
      write_down(device, bytes, kind == 0xC0 || kind == 0xD0 ? 2 : 3);
      return MMSYSERR_NOERROR;
    }
    case MODM_LONGDATA: {
      MIDIHDR *header = (MIDIHDR *)a;
      write_down(device, (const unsigned char *)header->lpData, header->dwBufferLength);
      header->dwFlags = (header->dwFlags & ~MHDR_INQUEUE) | MHDR_DONE;
      tell(device, MOM_DONE, a);
      return MMSYSERR_NOERROR;
    }
    case MODM_RESET:
      return MMSYSERR_NOERROR;
    default:
      return MMSYSERR_NOTSUPPORTED;
  }
}
