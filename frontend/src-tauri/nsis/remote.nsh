; What the setup .exe does for the remote control process (remote\opendex-remote.exe). wix/remote.wxs does the same for the .msi:
; keep the two in step.

; It outlives OpenDeX and holds its own files. Its hidden window takes the message to close (backend/opendex_remote/tray.py), so a phone
; is told and no button stays pressed; whoever is still there after 5 s, also in another user's session, is ended.
!macro CLOSE_REMOTE
  Push $0
  Push $1
  FindWindow $0 "OpenDeXRemote"
  ${If} $0 <> 0
    SendMessage $0 ${WM_CLOSE} 0 0 /TIMEOUT=1000
    StrCpy $1 0
    ${While} $1 < 50
      FindWindow $0 "OpenDeXRemote"
      ${If} $0 = 0
        ${ExitWhile}
      ${EndIf}
      Sleep 100
      IntOp $1 $1 + 1
    ${EndWhile}
    Sleep 300
  ${EndIf}
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM opendex-remote.exe'
  Pop $0
  Pop $1
  Pop $0
!macroend

!macro DELETE_REMOTE_RULES
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="OpenDeX Remote"'
  Pop $R9
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall delete rule name="OpenDeX Remote (domain)"'
  Pop $R9
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CLOSE_REMOTE
!macroend

; Phones come over the local network, one UDP port, never from a public network or from outside.
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro DELETE_REMOTE_RULES
  nsExec::Exec '"$SYSDIR\netsh.exe" advfirewall firewall add rule name="OpenDeX Remote" dir=in action=allow program="$INSTDIR\remote\opendex-remote.exe" protocol=UDP localport=28120 remoteip=localsubnet profile=private,domain'
  Pop $R9
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CLOSE_REMOTE
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro DELETE_REMOTE_RULES
  ; An update runs this, too: what starts with Windows is only forgotten when OpenDeX goes for good.
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "OpenDeX"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "OpenDeX Remote"
  ${EndIf}
!macroend
