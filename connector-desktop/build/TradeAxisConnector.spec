# PyInstaller spec: one folder, windowed, every dependency bundled (no Python needed on the user's PC).
# Build: connector-desktop\build\build.ps1
from pathlib import Path
root = Path(SPECPATH).parent
a = Analysis(
    [str(root / "launcher.py")],
    pathex=[str(root)],
    hiddenimports=["MetaTrader5", "numpy", "pystray._win32", "PIL._tkinter_finder", "tradeaxis_connector.app", "tradeaxis_connector.worker"],
    excludes=["pytest", "unittest", "pydoc", "matplotlib", "pandas", "scipy", "IPython"],
)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="TradeAxisConnector", console=False, icon=str(root / "assets" / "icon.ico"),
          version=str(root / "build" / "version.txt"))
coll = COLLECT(exe, a.binaries, a.datas, name="TradeAxisConnector")
