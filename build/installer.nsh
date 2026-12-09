; Windows installer additions (electron-builder NSIS "include").
; Adds a "Shortcuts" page: desktop shortcut and Start menu entry (which makes the app findable in
; Windows search), both ticked by default. Automatic updates run silently and keep whatever
; shortcuts the user has, so the choices only apply to a normal install.

!ifndef BUILD_UNINSTALLER

!include nsDialogs.nsh
!include LogicLib.nsh

Var SlpDesktop
Var SlpStartMenu
Var SlpDesktopBox
Var SlpStartMenuBox

!macro customInit
  StrCpy $SlpDesktop ${BST_CHECKED}
  StrCpy $SlpStartMenu ${BST_CHECKED}
!macroend

!macro customPageAfterChangeDir
  Page custom SlpShortcutsPage SlpShortcutsLeave

  Function SlpShortcutsPage
    !insertmacro MUI_HEADER_TEXT "Shortcuts" "Choose where SLP Planner should appear."
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateCheckbox} 0 8u 100% 12u "Create a &desktop shortcut"
    Pop $SlpDesktopBox
    ${NSD_SetState} $SlpDesktopBox $SlpDesktop
    ${NSD_CreateCheckbox} 0 28u 100% 12u "Add to the &Start menu (so you can find it by typing its name in Windows search)"
    Pop $SlpStartMenuBox
    ${NSD_SetState} $SlpStartMenuBox $SlpStartMenu
    ${NSD_CreateLabel} 0 56u 100% 24u "Tip: to pin it to the taskbar, open SLP Planner, right-click its taskbar icon and choose $\"Pin to taskbar$\"."
    Pop $0
    nsDialogs::Show
  FunctionEnd

  Function SlpShortcutsLeave
    ${NSD_GetState} $SlpDesktopBox $SlpDesktop
    ${NSD_GetState} $SlpStartMenuBox $SlpStartMenu
  FunctionEnd
!macroend

; Runs after electron-builder has created both shortcuts: remove the ones that were unticked.
!macro customInstall
  ${ifNot} ${isUpdated}
    ${if} $SlpDesktop != ${BST_CHECKED}
      WinShell::UninstShortcut "$newDesktopLink"
      Delete "$newDesktopLink"
    ${endIf}
    ${if} $SlpStartMenu != ${BST_CHECKED}
      WinShell::UninstShortcut "$newStartMenuLink"
      Delete "$newStartMenuLink"
      StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${endIf}
  ${endIf}
!macroend

!endif
