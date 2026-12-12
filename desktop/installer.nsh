!macro customInit
  FindWindow $0 "" "CSPL 导播台"
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "请先从托盘退出 CSPL 导播台，再更新。"
    Abort
  ${EndIf}
!macroend
