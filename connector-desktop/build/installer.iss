; TradeAxis Connector installer (Inno Setup 6). Per-user: no administrator rights, nothing outside the user's own folders and registry.
; Build: connector-desktop\build\build.ps1
#define AppVersion "1.1.0"

[Setup]
AppId={{0BF9DE1E-6CE9-4E3A-A7CE-119F65092772}
AppName=TradeAxis Connector
AppVersion={#AppVersion}
AppPublisher=TradeAxis
DefaultDirName={localappdata}\Programs\TradeAxis Connector
DefaultGroupName=TradeAxis Connector
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=TradeAxisConnectorSetup
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\TradeAxisConnector.exe
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Updating: the same AppId installs over the previous version; the running app is closed first and the user's data stays.
CloseApplications=yes
RestartApplications=no

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: checkedonce
Name: "startup"; Description: "Start TradeAxis Connector with Windows (runs in the tray)"; Flags: unchecked

[Files]
Source: "..\dist\TradeAxisConnector\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\TradeAxis Connector"; Filename: "{app}\TradeAxisConnector.exe"
Name: "{userdesktop}\TradeAxis Connector"; Filename: "{app}\TradeAxisConnector.exe"; Tasks: desktopicon

[Registry]
; tradeaxis-connector://open, so the "Open TradeAxis Connector" button in TradeAxis starts or shows the app. Per-user, removed on uninstall.
Root: HKCU; Subkey: "Software\Classes\tradeaxis-connector"; ValueType: string; ValueName: ""; ValueData: "URL:TradeAxis Connector"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\tradeaxis-connector"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\tradeaxis-connector\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\TradeAxisConnector.exe"" ""%1"""
; Start with Windows only when the user ticked it (also switchable later in the app's Settings).
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "TradeAxis Connector"; ValueData: """{app}\TradeAxisConnector.exe"" --background"; Tasks: startup; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueName: "TradeAxis Connector"; Flags: dontcreatekey uninsdeletevalue

[Run]
Filename: "{app}\TradeAxisConnector.exe"; Description: "Launch TradeAxis Connector"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Local settings and the DPAPI-protected device tokens. Disconnect in the app first to revoke them in TradeAxis as well.
Type: filesandordirs; Name: "{localappdata}\TradeAxis Connector"
