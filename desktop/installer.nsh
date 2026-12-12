!macro checkDirector
  FindWindow $0 "" "CSPL 导播台"
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "请先从托盘退出 CSPL 导播台，再继续。" /SD IDOK
    Abort
  ${EndIf}
!macroend

!macro customInit
  !insertmacro checkDirector
!macroend

!macro customUnInit
  !insertmacro checkDirector
!macroend

!macro customPageAfterChangeDir
  Page custom VerifyDestination
  Function VerifyDestination
    GetFullPathName $1 "$INSTDIR"
    System::Call 'shlwapi::PathIsPrefixW(w "$LOCALAPPDATA\CSPL-Director", w r1)i.r0'
    ${If} $0 != 0
      Goto reject
    ${EndIf}
    System::Call 'shlwapi::PathIsPrefixW(w r1, w "$LOCALAPPDATA\CSPL-Director")i.r0'
    ${If} $0 != 0
      Goto reject
    ${EndIf}
    checkParent:
      IfFileExists "$1\data\state.json" reject
      StrCpy $2 $1
      ${GetParent} "$2" $1
      StrCmp $1 "" done
      StrCmp $1 $2 done checkParent
    reject:
      MessageBox MB_ICONSTOP|MB_OK "此位置包含导播资料，请选择独立的安装目录。" /SD IDOK
      Quit
    done:
      Abort
  FunctionEnd
!macroend
