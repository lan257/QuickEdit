!macro NSIS_HOOK_POSTINSTALL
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

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$SMPROGRAMS\QuickEdit 新手教程.lnk"
  DeleteRegKey HKCU "Software\Classes\*\shell\QuickEdit"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\QuickEdit"
  DeleteRegKey HKCU "Software\Classes\Applications\${MAINBINARYNAME}.exe"
!macroend
