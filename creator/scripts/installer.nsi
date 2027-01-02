; The installer of NoaCG Creator for one person, without administrator rights. Running a newer one over an
; older one is the update. Made by scripts/package-installer.mjs, which gives FROM, OUT, VERSION, NUMBERS, ICON.
;
; The new program is unpacked beside the old one, and at the very end the two folders change places. Whatever goes
; wrong before that, the old one is still there, whole. Creator starts this file by itself (src/update.mjs) with
;   /S /UPDATE  nobody is asked anything: it waits a minute for Creator to end, and has the new version start once
;               out of sight before it takes the old one's place
;   /RUN        opens Creator at the end, the old one if the update did not work
; Windows starts it with /REPAIR when the computer went off while the folders changed places.
Unicode true
!include MUI2.nsh
!include FileFunc.nsh
!include LogicLib.nsh
!define NAME "NoaCG Creator"
!define EXE "${NAME}.exe"
!define ONCE "Software\Microsoft\Windows\CurrentVersion\RunOnce"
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

Var update
Var run

; One at a time: two of them would empty the same folder. Windows forgets this name when the program ends.
; "Restart now" can meet one that is still at work. Then this one only waits for its end and opens Creator.
!macro alone un
Function ${un}alone
  StrCpy $3 0
  ${Do}
    System::Call 'kernel32::CreateMutex(p 0, i 0, t "NoaCG Creator Setup") p .r2 ?e'
    Pop $0
    ${If} $0 <> 183 ; ERROR_ALREADY_EXISTS
    ${OrIf} $run <> 1
    ${OrIf} $3 > 480
      ${ExitDo}
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r2)'
    IntOp $3 $3 + 1
    Sleep 500
  ${Loop}
  ${If} $3 > 0
  ${AndIf} ${FileExists} "$INSTDIR\${EXE}"
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
  ${If} $0 = 183
  ${OrIf} $3 > 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "NoaCG Creator is being updated right now. Try again in a minute." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
FunctionEnd
!macroend
!insertmacro alone ""
!insertmacro alone "un."

; Between the two renames the computer went off, or the second one failed: the old program is there under its other
; name. While something holds its files, Windows is asked to try once more at the next start.
Function putBack
  StrCpy $1 0
  ${DoWhile} ${FileExists} "$INSTDIR.old\${EXE}"
    ${If} ${FileExists} "$INSTDIR\${EXE}"
      ${ExitDo}
    ${EndIf}
    RMDir /r "$INSTDIR"
    Rename "$INSTDIR.old" "$INSTDIR"
    ${If} ${FileExists} "$INSTDIR\${EXE}"
      DeleteRegValue HKCU "${ONCE}" "${NAME}"
      ${ExitDo}
    ${EndIf}
    IntOp $1 $1 + 1
    ${If} $1 > 40
      Call atNextStart
      ${ExitDo}
    ${EndIf}
    Sleep 500
  ${Loop}
FunctionEnd

; Written to the disk at once: it is there for a computer that goes off a moment later.
Function atNextStart
  WriteRegStr HKCU "${ONCE}" "${NAME}" '"$EXEPATH" /S /REPAIR'
  System::Call 'advapi32::RegFlushKey(p 0x80000001)' ; HKEY_CURRENT_USER
FunctionEnd

; Whatever folder is named on the command line, or the uninstaller is started from: only ours is ever emptied.
Function .onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${NAME}"
  StrCpy $update 0
  StrCpy $run 0
  ${GetParameters} $1
  ClearErrors
  ${GetOptions} $1 "/UPDATE" $2
  ${IfNot} ${Errors}
    StrCpy $update 1
  ${EndIf}
  ClearErrors
  ${GetOptions} $1 "/RUN" $2
  ${IfNot} ${Errors}
    StrCpy $run 1
  ${EndIf}
  Call alone
  Call putBack
  ${GetParameters} $1
  ClearErrors
  ${GetOptions} $1 "/REPAIR" $2
  ${IfNot} ${Errors}
    SetErrorLevel 0
    Quit
  ${EndIf}
FunctionEnd
Function un.onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${NAME}"
  Call un.alone
FunctionEnd

; A program that has just ended, or a scanner, can hold a file of the folder for a moment. What still stays after ten
; seconds goes with the next installation.
!macro away folder
  StrCpy $1 0
  ${Do}
    RMDir /r "${folder}"
    ${IfNot} ${FileExists} "${folder}\*.*"
      ${ExitDo}
    ${EndIf}
    IntOp $1 $1 + 1
    ${If} $1 > 20
      ${ExitDo}
    ${EndIf}
    Sleep 500
  ${Loop}
!macroend

; Everything that did not work ends here, with the old program in its place, or put there at the next start.
Function .onInstFailed
  SetOutPath "$TEMP"
  ${If} ${FileExists} "$INSTDIR\${EXE}"
  ${OrIfNot} ${FileExists} "$INSTDIR.old\${EXE}"
    DeleteRegValue HKCU "${ONCE}" "${NAME}"
  ${EndIf}
  !insertmacro away "$INSTDIR.new"
  ${If} $run = 1
  ${AndIf} ${FileExists} "$INSTDIR\${EXE}"
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
FunctionEnd

Section
  ${If} $update = 0
    Call closed
  ${EndIf}
  RMDir /r "$INSTDIR.new"
  SetOutPath "$INSTDIR.new"
  ; Its words are for the folder that needs no installing. This copy is removed in Windows' own list.
  ; "try" is for a round with a signed-in agent, not for the people who install it.
  ; A file that cannot be written ends the installation. Skipped, it would be missing in the new program.
  AllowSkipFiles off
  ClearErrors
  File /r /x "Read me first.txt" /x "try" "${FROM}/*"
  WriteUninstaller "$INSTDIR.new\Uninstall.exe"
  ${If} ${Errors}
    DetailPrint "Not every file could be written."
    Abort
  ${EndIf}
  ; A folder that a program stands in cannot be renamed.
  SetOutPath "$TEMP"
  ${If} $update = 1
    nsExec::Exec /TIMEOUT=120000 '"$INSTDIR.new\${EXE}" --trial-start'
    Pop $0
    ; Text is compared: it can also be "error" or "timeout". 10 is the yes of app/main.mjs.
    ${If} $0 S!= "10"
      DetailPrint "The new version does not start on this computer ($0)."
      Abort
    ${EndIf}
  ${EndIf}

  ; The folders change places. The first rename works only when nothing in the old one is in use, also not by an agent.
  ; What putBack could not move is the only program there is. It stays until the new one is in place.
  ${If} ${FileExists} "$INSTDIR\${EXE}"
  ${OrIfNot} ${FileExists} "$INSTDIR.old\${EXE}"
    RMDir /r "$INSTDIR.old"
  ${EndIf}
  Call atNextStart
  ${If} ${FileExists} "$INSTDIR\*.*"
    StrCpy $1 0
    ${Do}
      ClearErrors
      Rename "$INSTDIR" "$INSTDIR.old"
      ${IfNot} ${Errors}
        ${ExitDo}
      ${EndIf}
      IntOp $1 $1 + 1
      ${If} $1 > 120
      ${OrIf} $update = 0
      ${AndIf} $1 > 10
        ; Creator reads this: it was open again, which is no fault of the new version.
        ${If} $update = 1
          FileOpen $0 "$EXEDIR\busy" w
          FileClose $0
        ${EndIf}
        MessageBox MB_OK|MB_ICONSTOP "The files of NoaCG Creator are in use, so nothing was changed. Close it, and any window that shows its folder, and try again." /SD IDOK
        Abort
      ${EndIf}
      Sleep 500
    ${Loop}
  ${EndIf}
  ; A scanner can still hold one of the new files for a moment.
  StrCpy $1 0
  ${Do}
    ClearErrors
    Rename "$INSTDIR.new" "$INSTDIR"
    ${IfNot} ${Errors}
      ${ExitDo}
    ${EndIf}
    IntOp $1 $1 + 1
    ${If} $1 > 20
      Call putBack
      ${If} ${FileExists} "$INSTDIR.old\${EXE}"
        MessageBox MB_OK|MB_ICONSTOP "The files of NoaCG Creator are in use. Restart the computer, and the version that you had is back." /SD IDOK
      ${Else}
        MessageBox MB_OK|MB_ICONSTOP "The new files could not be put in place, so nothing was changed. Try again." /SD IDOK
      ${EndIf}
      Abort
    ${EndIf}
    Sleep 500
  ${Loop}
  DeleteRegValue HKCU "${ONCE}" "${NAME}"
  !insertmacro away "$INSTDIR.old"
  SetOutPath "$INSTDIR"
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
  ${If} $run = 1
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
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
  ; Nor the API key for Claude, and Claude's own program, which is large and comes again by a press.
  Delete "$APPDATA\NoaCG Creator\claude-key*"
  RMDir /r "$APPDATA\NoaCG Creator\claude\tmp"
  RMDir /r "$APPDATA\NoaCG Creator\parts"
  RMDir /r "$APPDATA\NoaCG Creator\update"
  RMDir /r "$INSTDIR.new"
  RMDir /r "$INSTDIR.old"
  DeleteRegValue HKCU "${ONCE}" "${NAME}"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
