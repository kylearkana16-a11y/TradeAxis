# PyInstaller spec: one folder, windowed, every dependency bundled (no Python needed on the user's PC).
# Build: connector-desktop\build\build.ps1
from pathlib import Path
root = Path(SPECPATH).parent
a = Analysis(
    [str(root / "launcher.py")],
    pathex=[str(root)],
    hiddenimports=["MetaTrader5", "numpy", "pystray._win32", "PIL._tkinter_finder", "tradeaxis_connector.app", "tradeaxis_connector.worker"],
    # P2K.3: PIL.ImageMath is never used and has an open advisory without a fixed version, so the app does not contain it.
    excludes=["pytest", "unittest", "pydoc", "matplotlib", "pandas", "scipy", "IPython", "PIL.ImageMath", "PIL._imagingmath"],
    # P2J-R1: the optional screenshot component (TradeAxis Capture EA): its source and, when build.ps1 compiled it, the .ex5.
    datas=[(str(p), "mql5") for p in (root / "mql5").glob("TradeAxisCapture.*") if p.suffix in (".mq5", ".ex5")],
)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="TradeAxisConnector", console=False, icon=str(root / "assets" / "icon.ico"),
          version=str(root / "build" / "version.txt"))
coll = COLLECT(exe, a.binaries, a.datas, name="TradeAxisConnector")
