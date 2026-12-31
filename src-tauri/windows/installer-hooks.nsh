!macro NSIS_HOOK_POSTINSTALL
  ; Only remove a legacy task if it points to this installation.
  ${If} ${FileExists} "$LOCALAPPDATA\com.quickedit.desktop\mcp-resident.enabled"
    !insertmacro QE_CLEANUP_LEGACY_MCP
  ${EndIf}
  WriteRegStr HKCU "Software\Classes\*\shell\QuickEdit" "MUIVerb" "Open with QuickEdit"
  WriteRegStr HKCU "Software\Classes\*\shell\QuickEdit" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe"
  WriteRegStr HKCU "Software\Classes\*\shell\QuickEdit\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Directory\shell\QuickEdit" "MUIVerb" "Open with QuickEdit"
  WriteRegStr HKCU "Software\Classes\Directory\shell\QuickEdit" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe"
  WriteRegStr HKCU "Software\Classes\Directory\shell\QuickEdit\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe" "" "QuickEdit"
  WriteRegStr HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  !ifdef QE_GUIDE_DIR
    SetOverwrite off
    SetOutPath "$DOCUMENTS\QuickEdit\新手教程"
    File /r "${QE_GUIDE_DIR}\新手教程\*"
    SetOutPath "$DOCUMENTS\QuickEdit\新手教程\Markdown演示"
    File /r "${QE_GUIDE_DIR}\Markdown演示\*"
    SetOutPath "$INSTDIR"
    SetOverwrite on
    CreateShortcut "$SMPROGRAMS\QuickEdit 新手教程.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" '"$DOCUMENTS\QuickEdit\新手教程" "$DOCUMENTS\QuickEdit\新手教程\00-从这里开始.txt"'
  !else
    Delete "$SMPROGRAMS\QuickEdit 新手教程.lnk"
  !endif
!macroend

!macro QE_CLEANUP_LEGACY_MCP
    ; Pass the installation path as data, never as PowerShell source.
    System::Call 'kernel32::SetEnvironmentVariableW(w "QE_UNINSTALL_IMAGE", w "$INSTDIR\${MAINBINARYNAME}.exe") i.r0'
    ${If} $0 <> 0
      nsExec::ExecToLog /TIMEOUT=15000 `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='Stop'; $$s=New-Object -ComObject Schedule.Service; $$s.Connect(); $$f=$$s.GetFolder('\'); $$n='QuickEdit.MCP.'+[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; try { $$t=$$f.GetTask($$n) } catch { if ($$_.Exception.GetBaseException().HResult -eq -2147024894) { exit 0 }; throw }; $$a=$$t.Definition.Actions.Item(1); if ($$a.Path -eq $$env:QE_UNINSTALL_IMAGE -and $$a.Arguments -eq '--mcp-boot') { $$f.DeleteTask($$n,0) }"`
      Pop $0
      ${If} $0 != 0
        DetailPrint "QuickEdit MCP task cleanup failed. Check Windows Task Scheduler."
      ${Else}
        Delete "$LOCALAPPDATA\com.quickedit.desktop\mcp-resident.enabled"
      ${EndIf}
    ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro QE_CLEANUP_LEGACY_MCP
  ${EndIf}
  Delete "$SMPROGRAMS\QuickEdit 新手教程.lnk"
  DeleteRegKey HKCU "Software\Classes\*\shell\QuickEdit"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\QuickEdit"
  DeleteRegKey HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe"
!macroend
