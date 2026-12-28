; The installer of NoaCG Creator for one person, without administrator rights. Running a newer one over an
; older one is the update. Made by scripts/package-installer.mjs, which gives FROM, OUT, VERSION, NUMBERS, ICON.
Unicode true
!include MUI2.nsh
!define NAME "NoaCG Creator"
!define EXE "${NAME}.exe"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NoaCG Creator"

Name "${NAME}"
OutFile "${OUT}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
; No choice of a folder: this one is ours alone, so it can be replaced and removed whole.
InstallDir "$LOCALAPPDATA\Programs\NoaCG Creator"
BrandingText "${NAME} ${VERSION}"
VIProductVersion "${NUMBERS}"
VIAddVersionKey ProductName "${NAME}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey FileDescription "${NAME} Setup"
VIAddVersionKey CompanyName "NoaCG"
VIAddVersionKey LegalCopyright "NoaCG"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE English

; A program that runs cannot be written over. Asked again until it is closed, so an agent at work is never cut off.
!macro closed un
Function ${un}closed
  again:
    IfFileExists "$INSTDIR\${EXE}" 0 done
    ClearErrors
    FileOpen $0 "$INSTDIR\${EXE}" a
    IfErrors 0 free
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "NoaCG Creator is open. Close it, then press Retry." /SD IDCANCEL IDRETRY again
    SetErrorLevel 3
    Quit
  free:
    FileClose $0
  done:
FunctionEnd
!macroend
!insertmacro closed ""
!insertmacro closed "un."

; Whatever folder is named on the command line, or the uninstaller is started from: only ours is ever emptied.
Function .onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${NAME}"
FunctionEnd
Function un.onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${NAME}"
FunctionEnd

Section
  Call closed
  ; Whole, so that no file of an older version stays between the new ones.
  RMDir /r "$INSTDIR"
  SetOutPath "$INSTDIR"
  ; Its words are for the folder that needs no installing. This copy is removed in Windows' own list.
  ; "try" is for a round with a signed-in agent, not for the people who install it.
  File /r /x "Read me first.txt" /x "try" "${FROM}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\${EXE}"
  ; Windows keeps the pictures of programs. This tells it to look again (SHCNE_ASSOCCHANGED).
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  WriteRegStr HKCU "${KEY}" DisplayName "${NAME}"
  WriteRegStr HKCU "${KEY}" DisplayVersion "${VERSION}"
  WriteRegStr HKCU "${KEY}" Publisher "NoaCG"
  WriteRegStr HKCU "${KEY}" DisplayIcon "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${KEY}" URLInfoAbout "https://noacg.studio/creator"
  WriteRegStr HKCU "${KEY}" UninstallString '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${KEY}" QuietUninstallString '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" NoModify 1
  WriteRegDWORD HKCU "${KEY}" NoRepair 1
  SectionGetSize 0 $0
  WriteRegDWORD HKCU "${KEY}" EstimatedSize $0
SectionEnd

Section Uninstall
  Call un.closed
  ; Projects are in Documents and are never touched. The chats and the undo are asked about.
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Your projects stay in Documents. Delete Creator's chats and undo steps too?" /SD IDNO IDNO keep
    RMDir /r "$APPDATA\NoaCG Creator"
  keep:
  ; Large, and nothing of the person's: a silent removal takes it along.
  IfFileExists "$APPDATA\NoaCG Creator\speech\*.*" 0 noSpeech
    MessageBox MB_YESNO|MB_ICONQUESTION "Delete the downloaded dictation too? It takes 0.7 GB." /SD IDYES IDNO noSpeech
      RMDir /r "$APPDATA\NoaCG Creator\speech"
  noSpeech:
  ; Without the program nobody needs its sign-in to NoaCG Studio.
  RMDir /r "$APPDATA\NoaCG Creator\sign-in"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
