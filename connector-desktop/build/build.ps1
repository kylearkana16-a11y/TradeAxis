# Builds TradeAxis Connector: tests, the frozen app (PyInstaller) and the installer (Inno Setup), then copies the installer where the
# local TradeAxis serves it (public/connector, git-ignored) and prints its SHA-256. Run from anywhere: powershell -File build\build.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
if (-not (Test-Path .venv)) { py -3.12 -m venv .venv }
& .venv\Scripts\python.exe -m pip install --disable-pip-version-check -q -r requirements-dev.txt
& .venv\Scripts\python.exe -m pytest -q tests
if ($LASTEXITCODE -ne 0) { throw "Connector tests failed" }
# P2J-R1: compile the optional screenshot component with an installed MetaEditor. Without one the connector compiles it at install time
# with the terminal's own MetaEditor.
$editor = @("$env:ProgramFiles\MetaTrader 5\MetaEditor64.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($editor) {
  Remove-Item mql5\TradeAxisCapture.ex5 -ErrorAction SilentlyContinue
  Start-Process -FilePath $editor -ArgumentList "/compile:`"$root\mql5\TradeAxisCapture.mq5`"", "/log:`"$root\mql5\compile.log`"" -Wait | Out-Null
  if (-not (Test-Path mql5\TradeAxisCapture.ex5)) { throw "TradeAxis Capture did not compile (mql5\compile.log)" }
} else { Write-Warning "MetaEditor not found: the installer ships the capture source only." }
& .venv\Scripts\pyinstaller.exe --noconfirm --clean --distpath dist --workpath build\work build\TradeAxisConnector.spec
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed" }
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw "Inno Setup 6 is not installed (winget install JRSoftware.InnoSetup --scope user)" }
$version = [regex]::Match((Get-Content tradeaxis_connector\__init__.py -Raw), '__version__ = "([\d.]+)"').Groups[1].Value
& $iscc /Q "/DAppVersion=$version" build\installer.iss
if ($LASTEXITCODE -ne 0) { throw "Inno Setup failed" }
$setup = Join-Path $root "dist\TradeAxisConnectorSetup.exe"
$public = Join-Path (Split-Path -Parent $root) "public\connector"
Copy-Item $setup $public -Force
$hash = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLower()
"{0} *TradeAxisConnectorSetup.exe" -f $hash | Set-Content -Encoding ascii (Join-Path $public "TradeAxisConnectorSetup.exe.sha256")
# What TradeAxis shows next to the download (src/server/installer.ts checks it against the file it really serves).
$manifest = @{ version = $version; bytes = (Get-Item $setup).Length; sha256 = $hash } | ConvertTo-Json
[IO.File]::WriteAllText((Join-Path $public "TradeAxisConnectorSetup.json"), $manifest)
"Installer: $setup ($([math]::Round((Get-Item $setup).Length / 1MB, 1)) MB) sha256 $hash"
