; HariKripa ERP — Custom NSIS Installer & Uninstaller Safety Hooks
;
; Guarantees:
; 1. Customer databases in %APPDATA%\HariKripaERP\data\harikripa.db and backups
;    in %APPDATA%\HariKripaERP\backups\ are NEVER overwritten during updates.
; 2. Customer data in %APPDATA%\HariKripaERP\ is NEVER deleted during uninstall.
; 3. Only application binaries in $INSTDIR are replaced or removed.

!macro customInstall
  ; Intentionally do not touch $APPDATA\HariKripaERP so upgrades preserve existing data.
!macroend

!macro customUnInstall
  ; Preserve all customer databases, backups, and offline authentication state.
  ; Intentionally no RMDir on $APPDATA\HariKripaERP.
!macroend
