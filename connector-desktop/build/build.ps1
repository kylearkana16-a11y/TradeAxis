# Builds TradeAxis Connector: tests, the frozen app (PyInstaller) and the installer (Inno Setup), then copies the installer where the
# local TradeAxis serves it (public/connector, git-ignored) and prints its SHA-256. Run from anywhere: powershell -File build\build.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
if (-not (Test-Path .venv)) { py -3.12 -m venv .venv }
& .venv\Scripts\python.exe -m pip install --disable-pip-version-check -q -r requirements-dev.txt
& .venv\Scripts\python.exe -m pytest -q tests
if ($LASTEXITCODE -ne 0) { throw "Connector tests failed" }
& .venv\Scripts\pyinstaller.exe --noconfirm --clean --distpath dist --workpath build\work build\TradeAxisConnector.spec
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed" }
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw "Inno Setup 6 is not installed (winget install JRSoftware.InnoSetup --scope user)" }
& $iscc /Q build\installer.iss
if ($LASTEXITCODE -ne 0) { throw "Inno Setup failed" }
$setup = Join-Path $root "dist\TradeAxisConnectorSetup.exe"
$public = Join-Path (Split-Path -Parent $root) "public\connector"
Copy-Item $setup $public -Force
$hash = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLower()
"{0} *TradeAxisConnectorSetup.exe" -f $hash | Set-Content -Encoding ascii (Join-Path $public "TradeAxisConnectorSetup.exe.sha256")
"Installer: $setup ($([math]::Round((Get-Item $setup).Length / 1MB, 1)) MB) sha256 $hash"
