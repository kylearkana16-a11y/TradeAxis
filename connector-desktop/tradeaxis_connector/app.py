"""TradeAxis Connector window and tray icon (tkinter + pystray). The UI only talks to the Supervisor; it never touches MT5 itself."""

from __future__ import annotations

import ctypes
import logging
import os
import sys
import threading
import time
import tkinter as tk
import webbrowser
from tkinter import messagebox, ttk

from . import APP_NAME, __version__
from . import capture as shots
from .store import Settings, home, load_accounts, load_settings, mask, save_settings, valid_server
from .detect import terminals
from .supervisor import Authorization, Detected, Supervisor
from .terminals import SetupError, create, create_shortcuts, is_managed, launch, target_of
from .worker import same_path

INK, MUTED, LINE, BG, ACCENT = "#18181b", "#71717a", "#e4e4e7", "#fafafa", "#2563eb"
STATUS = {
    "connected": "Connected", "synchronizing": "Synchronizing", "waiting": "Starting", "retrying": "Retrying", "failed": "Sync failed",
    "offline": "MT5 closed", "paused": "Paused", "other_account": "Other account signed in", "revoked": "Not authorized",
}
SHOW_FLAG = "show.flag"
QUIT_EVENT = "Local\\TradeAxisConnector.Quit"  # set by the installer and the uninstaller (build/installer.iss)
MT5_DOWNLOAD = "https://www.metatrader5.com/en/download"


# ---------- Windows integration ----------

def single_instance() -> bool:
    """True for the first instance. A second start (desktop shortcut, tradeaxis-connector:// link) asks the first to show itself."""
    if sys.platform != "win32":
        return True
    ctypes.windll.kernel32.CreateMutexW(None, False, "Local\\TradeAxisConnector")
    if ctypes.windll.kernel32.GetLastError() == 183:  # ERROR_ALREADY_EXISTS
        (home() / SHOW_FLAG).write_text(str(time.time()))
        return False
    return True


def on_quit_request(act) -> None:
    """Calls `act` once when the installer or uninstaller asks this app to close. Closing the window only hides it, and the worker processes
    have no window, so Windows cannot close the connector for an update by itself."""
    if sys.platform != "win32":
        return
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateEventW.restype = ctypes.c_void_p
    kernel.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
    event = kernel.CreateEventW(None, False, False, QUIT_EVENT)
    if not event:
        return

    def wait():
        if kernel.WaitForSingleObject(event, 0xFFFFFFFF) == 0:
            act()
    threading.Thread(target=wait, daemon=True, name="quit-request").start()


RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"


def set_autostart(on: bool) -> None:
    """Start with Windows: a per-user Run entry, written only when the owner ticks it, removed when unticked."""
    if sys.platform != "win32":
        return
    import winreg
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
        if on and getattr(sys, "frozen", False):
            winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, f'"{sys.executable}" --background')
        else:
            try:
                winreg.DeleteValue(key, APP_NAME)
            except FileNotFoundError:
                pass


def autostart_on() -> bool:
    """What Windows will really do: the installer can write the same entry."""
    if sys.platform != "win32":
        return False
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY) as key:
            return bool(winreg.QueryValueEx(key, APP_NAME)[0])
    except OSError:
        return False


def tray_image():
    from PIL import Image, ImageDraw
    image = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((4, 4, 60, 60), radius=14, fill=(24, 24, 27, 255))
    draw.line((18, 44, 30, 30, 38, 36, 48, 20), fill=(250, 250, 250, 255), width=6, joint="curve")
    return image


# ---------- the window ----------

class App:
    def __init__(self, background: bool):
        self.settings = load_settings()
        self.supervisor = Supervisor(self.settings)
        self.root = tk.Tk()
        self.root.title(APP_NAME)
        self.root.geometry("980x560")
        self.root.minsize(900, 460)
        self.root.configure(bg=BG)
        if getattr(sys, "frozen", False):
            try:
                self.root.iconbitmap(default=sys.executable)
            except tk.TclError:
                pass
        self.root.protocol("WM_DELETE_WINDOW", self.hide)
        self.tray = None
        self.closing = False
        self.hinted = False
        self.auth: Authorization | None = None
        self.style()
        self.build()
        self.supervisor.start()
        self.start_tray()
        if background and load_accounts():
            self.root.withdraw()
        on_quit_request(lambda: self.root.after(0, self.quit))
        self.root.after(500, self.tick)

    def style(self) -> None:
        style = ttk.Style(self.root)
        style.theme_use("clam")
        style.configure(".", background=BG, foreground=INK, font=("Segoe UI", 10))
        style.configure("Muted.TLabel", foreground=MUTED)
        style.configure("Title.TLabel", font=("Segoe UI Semibold", 15))
        style.configure("Treeview", rowheight=32, fieldbackground="white", background="white", bordercolor=LINE, lightcolor="white", darkcolor="white")
        style.map("Treeview", background=[("selected", "#e8eefc")], foreground=[("selected", INK)])
        style.configure("Treeview.Heading", font=("Segoe UI Semibold", 9), foreground=MUTED, background=BG, relief="flat", padding=(4, 6))
        style.configure("TButton", background="white", bordercolor=LINE, lightcolor="white", darkcolor="white", focuscolor=MUTED, padding=(12, 6))
        style.map("TButton", background=[("active", "#f4f4f5"), ("disabled", BG)], foreground=[("disabled", "#a1a1aa")])
        style.configure("Accent.TButton", foreground="white", background=ACCENT, bordercolor=ACCENT, lightcolor=ACCENT, darkcolor=ACCENT, focuscolor="white")
        style.configure("Horizontal.TProgressbar", troughcolor=LINE, background=ACCENT, bordercolor=LINE, lightcolor=ACCENT, darkcolor=ACCENT, thickness=6)
        style.map("Accent.TButton", background=[("active", "#1d4ed8"), ("disabled", "#93c5fd")])

    def build(self) -> None:
        top = ttk.Frame(self.root, padding=(18, 14, 18, 6))
        top.pack(fill="x")
        ttk.Label(top, text=APP_NAME, style="Title.TLabel").pack(side="left")
        ttk.Button(top, text="Help", command=self.help).pack(side="right")
        ttk.Button(top, text="Settings", command=self.open_settings).pack(side="right", padx=6)
        ttk.Button(top, text="Add MT5 account", style="Accent.TButton", command=self.add_accounts).pack(side="right")
        self.summary = ttk.Label(self.root, style="Muted.TLabel", padding=(18, 0))
        self.summary.pack(fill="x")

        # Closing the window and exiting are different things: both are named here, and Exit is in the tray menu as well.
        foot = ttk.Frame(self.root, padding=(18, 8, 18, 12))
        foot.pack(side="bottom", fill="x")
        ttk.Separator(self.root).pack(side="bottom", fill="x")
        ttk.Label(foot, style="Muted.TLabel", text="Closing this window keeps synchronization running in the tray.").pack(side="left")
        ttk.Button(foot, text="Exit connector", command=self.exit).pack(side="right")
        ttk.Button(foot, text="Run in background", command=self.hide).pack(side="right", padx=6)

        self.welcome = ttk.Frame(self.root, padding=40)
        ttk.Label(self.welcome, text="Connect your MT5 accounts", style="Title.TLabel").pack(anchor="w")
        ttk.Label(self.welcome, style="Muted.TLabel", wraplength=640, justify="left", text=(
            "1.  Open MetaTrader 5 and sign in as usual.\n"
            "2.  Choose the accounts the connector finds.\n"
            "3.  Approve them in your browser.\n\n"
            "Reporting-only: it never asks for your MT5 password and never places, changes or closes a trade.")).pack(anchor="w", pady=(8, 16))
        ttk.Button(self.welcome, text="Find my MT5 accounts", style="Accent.TButton", command=self.add_accounts).pack(anchor="w")

        self.table_frame = ttk.Frame(self.root, padding=(18, 10, 18, 0))
        columns = ("account", "broker", "type", "login", "status", "last", "positions", "floating", "screenshots")
        self.table = ttk.Treeview(self.table_frame, columns=columns, show="headings", selectmode="browse", height=4)
        for col, title, width in zip(columns, ("Account", "Broker · Platform", "Type", "Login", "Status", "Last sync", "Open", "Floating P&L", "Screenshots"),
                                     (150, 155, 50, 75, 125, 75, 45, 105, 160)):
            self.table.heading(col, text=title, anchor="w" if col not in ("positions", "floating") else "e")
            self.table.column(col, width=width, anchor="w" if col not in ("positions", "floating") else "e")
        self.table.bind("<<TreeviewSelect>>", lambda _e: self.update_detail())
        self.detail = ttk.Label(self.table_frame, style="Muted.TLabel", wraplength=900, justify="left", padding=(0, 8))
        # Placed from the bottom up: in a small window the table gives way, never the actions.
        bar = ttk.Frame(self.table_frame)
        bar.pack(side="bottom", fill="x", pady=(0, 12))
        self.detail.pack(side="bottom", fill="x")
        self.table.pack(fill="both", expand=True)
        self.buttons = {
            "sync": ttk.Button(bar, text="Sync now", command=lambda: self.selected_command("sync")),
            "pause": ttk.Button(bar, text="Pause", command=self.toggle_pause),
            "reconnect": ttk.Button(bar, text="Reconnect", command=lambda: self.selected_command("reconnect")),
            "disconnect": ttk.Button(bar, text="Disconnect", command=self.disconnect_selected),
            "screenshots": ttk.Button(bar, text="Screenshots…", command=self.screenshots_selected),
        }
        for button in self.buttons.values():
            button.pack(side="left", padx=(0, 6))
        self.all_bar = ttk.Frame(bar)  # shown with two or more accounts only
        ttk.Button(self.all_bar, text="Pause all", command=lambda: self.supervisor.all("pause")).pack(side="right")
        ttk.Button(self.all_bar, text="Resume all", command=lambda: self.supervisor.all("resume")).pack(side="right", padx=6)

    # ---------- refresh ----------

    def rows(self) -> list[dict]:
        states = {s.key: s for s in load_accounts()}
        out = []
        for key, state in states.items():
            status = self.supervisor.status.get(key, {})
            out.append({**status, "key": key, "label": state.label or status.get("label", ""), "login": state.login, "server": state.server,
                        "company": state.company, "environment": state.environment, "currency": state.currency, "paused": state.paused})
        return out

    def tick(self) -> None:
        if self.closing:
            return
        try:
            self.refresh()
        except OSError as error:  # a file busy for a moment never stops the window's updates
            logging.getLogger("tradeaxis").warning("window refresh: %s", type(error).__name__)
        self.root.after(1000, self.tick)

    def refresh(self) -> None:
        self.supervisor.poll()
        if (home() / SHOW_FLAG).exists():
            (home() / SHOW_FLAG).unlink(missing_ok=True)
            self.show()
        rows = self.rows()
        if rows:
            self.welcome.pack_forget()
            self.table_frame.pack(fill="both", expand=True)
            if len(rows) > 1:
                self.all_bar.pack(side="right")
            else:
                self.all_bar.pack_forget()
        else:
            self.table_frame.pack_forget()
            self.welcome.pack(fill="both", expand=True)
        selected = self.table.selection()
        existing = set(self.table.get_children())
        for row in rows:
            last = row.get("lastSuccess") or 0
            values = (
                row["label"] or "—", f"{row['company'] or row['server']} · MT5", {"demo": "Demo", "real": "Real"}.get(row["environment"], "—"),
                mask(row["login"]), "Paused" if row["paused"] else STATUS.get(row.get("status", ""), "Starting"),
                time.strftime("%H:%M:%S", time.localtime(last)) if last else "never", row.get("positions", "—"),
                f"{row['floating']} {row['currency']}" if row.get("floating") is not None else "N/A",
                shots.describe(row.get("capture", "disabled")).removesuffix(" by the broker"),
            )
            if row["key"] in existing:
                self.table.item(row["key"], values=values)
            else:
                self.table.insert("", "end", iid=row["key"], values=values)
        for gone in existing - {r["key"] for r in rows}:
            self.table.delete(gone)
        if selected and selected[0] in self.table.get_children():
            self.table.selection_set(selected)
        live = sum(1 for r in rows if r.get("status") in ("connected", "synchronizing") and not r["paused"])
        self.summary.configure(text=f"{live} of {len(rows)} account{'s' if len(rows) != 1 else ''} synchronizing with {self.settings.server_url} · "
                                    f"version {__version__} · reporting-only" if rows else f"Not connected yet · {self.settings.server_url}")
        self.update_detail()
        if self.tray is not None:
            self.tray.title = f"{APP_NAME}: {live} of {len(rows)} synchronizing"

    def selected(self) -> dict | None:
        chosen = self.table.selection()
        return next((r for r in self.rows() if chosen and r["key"] == chosen[0]), None)

    def update_detail(self) -> None:
        row = self.selected()
        for button in self.buttons.values():
            button.state(["!disabled"] if row else ["disabled"])
        if not row:
            self.detail.configure(text="Select an account for details and actions.")
            return
        self.buttons["pause"].configure(text="Resume" if row["paused"] else "Pause")
        extra = f" Balance {row['balance']} · equity {row['equity']} {row['currency']}." if row.get("balance") else ""
        capture = f" Screenshots: {row['captureDetail']}" if row.get("captureDetail") else ""
        self.detail.configure(text=f"MT5 {mask(row['login'])} on {row['server']} ({row['currency']}). {row.get('detail', '')}{extra}{capture}")

    # ---------- actions ----------

    def selected_command(self, name: str) -> None:
        row = self.selected()
        if row:
            self.supervisor.command(row["key"], name)

    def toggle_pause(self) -> None:
        row = self.selected()
        if row:
            self.supervisor.command(row["key"], "resume" if row["paused"] else "pause")

    def disconnect_selected(self) -> None:
        row = self.selected()
        if row and messagebox.askyesno(APP_NAME, f"Disconnect {row['label'] or mask(row['login'])}?\n\nSynchronization stops and this PC's "
                                       "authorization for it is revoked. Every synchronized trade, journal note and snapshot stays in TradeAxis."):
            messagebox.showinfo(APP_NAME, self.supervisor.disconnect(row["key"]))

    def screenshots_selected(self) -> None:
        row = self.selected()
        if row:
            ScreenshotDialog(self, row)

    def add_accounts(self) -> None:
        DetectDialog(self)

    def open_settings(self) -> None:
        SettingsDialog(self)

    def help(self) -> None:
        HelpDialog(self.root)

    # ---------- window and tray ----------

    def show(self) -> None:
        self.root.deiconify()
        self.root.lift()
        self.root.focus_force()

    def hide(self) -> None:
        if self.tray is None:
            self.quit()
        else:
            self.root.withdraw()
            if not self.hinted:
                self.hinted = True
                try:
                    self.tray.notify("Still running in the background. Right-click this icon and choose Exit to stop it.", APP_NAME)
                except Exception:  # notifications are switched off in Windows: the window's footer says the same
                    pass

    def exit(self) -> None:
        if messagebox.askyesno(APP_NAME, "Exit TradeAxis Connector?\n\nSynchronization stops until you open it again; it then catches up by "
                               "itself. MetaTrader 5 and your trades are not affected."):
            self.quit()

    def quit(self) -> None:
        """Exits completely: workers save and stop first. Used by Exit, by the tray and by the installer."""
        if self.closing:
            return
        self.closing = True
        log = logging.getLogger("tradeaxis")
        log.info("exiting: stopping %d worker(s)", len(self.supervisor.workers))
        self.root.withdraw()
        self.supervisor.stop()
        log.info("exited")
        if self.tray is not None:
            self.tray.stop()
        self.root.destroy()

    def start_tray(self) -> None:
        try:
            import pystray
        except Exception:
            return
        later = lambda f: (lambda *_: self.root.after(0, f))  # noqa: E731 - tray callbacks run on the tray's thread
        menu = pystray.Menu(
            pystray.MenuItem("Open TradeAxis Connector", later(self.show), default=True),
            pystray.MenuItem(lambda _i: self.summary.cget("text")[:60] or "Starting", None, enabled=False),
            pystray.MenuItem("Pause all", later(lambda: self.supervisor.all("pause"))),
            pystray.MenuItem("Resume all", later(lambda: self.supervisor.all("resume"))),
            pystray.MenuItem("Settings", later(lambda: (self.show(), self.open_settings()))),
            pystray.MenuItem("Exit (stops synchronization)", later(self.quit)),
        )
        self.tray = pystray.Icon("TradeAxisConnector", tray_image(), APP_NAME, menu)
        self.tray.run_detached()

    def run(self) -> None:
        self.root.mainloop()


class DetectDialog:
    """Detected terminals → choose accounts → authorize in the browser → claim."""

    def __init__(self, app: App):
        self.app = app
        self.top = tk.Toplevel(app.root)
        self.top.title("Add MT5 accounts")
        self.top.geometry("860x460")
        self.top.configure(bg=BG)
        self.found: list[Detected] = []
        frame = ttk.Frame(self.top, padding=16)
        frame.pack(fill="both", expand=True)
        ttk.Label(frame, text="MT5 terminals on this PC", style="Title.TLabel").pack(anchor="w")
        self.note = ttk.Label(frame, style="Muted.TLabel", wraplength=800, justify="left",
                              text="Looking for MetaTrader 5… Nothing is changed in MT5.")
        self.note.pack(anchor="w", pady=(4, 8))
        self.progress = ttk.Progressbar(frame, mode="indeterminate")
        self.table = ttk.Treeview(frame, columns=("terminal", "account", "state"), show="headings", selectmode="extended", height=8)
        for col, title, width in (("terminal", "Terminal", 260), ("account", "Signed-in account", 300), ("state", "Status", 240)):
            self.table.heading(col, text=title)
            self.table.column(col, width=width)
        self.table.pack(fill="both", expand=True)
        bar = ttk.Frame(frame)
        bar.pack(fill="x", pady=(10, 0))
        self.connect = ttk.Button(bar, text="Connect selected", style="Accent.TButton", command=self.authorize, state="disabled")
        self.connect.pack(side="right")
        ttk.Button(bar, text="Select all eligible", command=self.select_all).pack(side="right", padx=6)
        ttk.Button(bar, text="Scan again", command=self.scan).pack(side="left")
        ttk.Button(bar, text="Set up another MT5 terminal…", command=lambda: SetupWizard(self.app, self.top, on_done=self.top.destroy)).pack(side="left", padx=6)
        self.table.bind("<<TreeviewSelect>>", lambda _e: self.connect.state(["!disabled"] if self.eligible_selection() else ["disabled"]))
        self.scan()

    def scan(self) -> None:
        self.note.configure(text="Looking for MetaTrader 5… Nothing is changed in MT5.")
        self.progress.pack(fill="x", pady=(0, 8), before=self.table)
        self.progress.start(12)
        self.table.delete(*self.table.get_children())

        def work():
            found = self.app.supervisor.detect()
            self.top.after(0, lambda: self.show(found))
        threading.Thread(target=work, daemon=True).start()

    def show(self, found: list[Detected]) -> None:
        self.found = found
        self.progress.stop()
        self.progress.pack_forget()
        self.table.delete(*self.table.get_children())
        for i, item in enumerate(found):
            ident = item.identity
            account = f"{ident['login']} · {ident['server']} · {ident.get('currency', '')}" if ident else "—"
            state = "Already connected" if item.connected_key else (item.error or "Ready to connect")
            if ident and item.python_trading_disabled is False and not item.connected_key:
                state += " (tip: MT5 Options › Expert Advisors can disable trading via Python)"
            self.table.insert("", "end", iid=str(i), values=(item.terminal.name, account, state))
        eligible = [str(i) for i, d in enumerate(found) if d.identity and not d.connected_key]
        if eligible:
            self.table.selection_set(eligible)
        self.note.configure(text=f"{len(found)} terminal{'s' if len(found) != 1 else ''} found, {len(eligible)} ready to connect. "
                                 "Each terminal holds one account at a time; use Set up another MT5 terminal… for a second account." if found else
                            "No MetaTrader 5 found. Install MT5 from your broker or MetaQuotes, sign in, then scan again.")

    def eligible_selection(self) -> list[Detected]:
        return [self.found[int(i)] for i in self.table.selection() if self.found[int(i)].identity and not self.found[int(i)].connected_key]

    def select_all(self) -> None:
        self.table.selection_set([str(i) for i, d in enumerate(self.found) if d.identity and not d.connected_key])

    def authorize(self) -> None:
        picks = self.eligible_selection()
        if not picks:
            return
        self.top.destroy()
        AuthorizeDialog(self.app, Authorization(self.app.settings, picks))


class AuthorizeDialog:
    def __init__(self, app: App, auth: Authorization):
        self.app, self.auth = app, auth
        self.top = tk.Toplevel(app.root)
        self.top.title("Authorize in your browser")
        self.top.geometry("620x320")
        self.top.configure(bg=BG)
        frame = ttk.Frame(self.top, padding=20)
        frame.pack(fill="both", expand=True)
        ttk.Label(frame, text="Approve in your browser", style="Title.TLabel").pack(anchor="w")
        ttk.Label(frame, style="Muted.TLabel", wraplength=560, justify="left", text=(
            "TradeAxis opened in your browser. Sign in if asked, check that it shows this code, and approve the accounts:")).pack(anchor="w", pady=(6, 6))
        ttk.Label(frame, text=auth.code, font=("Consolas", 22, "bold")).pack(anchor="w")
        self.state = ttk.Label(frame, wraplength=560, justify="left", padding=(0, 10))
        self.state.pack(anchor="w")
        self.progress = ttk.Progressbar(frame, mode="indeterminate")
        self.progress.pack(fill="x")
        self.progress.start(12)
        bar = ttk.Frame(frame)
        bar.pack(fill="x", side="bottom")
        ttk.Button(bar, text="Open the page again", command=auth.open).pack(side="left")
        ttk.Button(bar, text="Close", command=self.top.destroy).pack(side="right")
        self.busy = False
        auth.open()
        self.top.after(3000, self.poll)

    def poll(self) -> None:
        if not self.top.winfo_exists():
            return
        if self.auth.expired:
            self.state.configure(text="The approval was not completed within 10 minutes. Close this and choose Add MT5 account again.")
            return
        if not self.busy:
            self.busy = True

            def work():
                results = self.auth.poll(self.app.supervisor.client)
                self.top.after(0, lambda: self.update(results))
            threading.Thread(target=work, daemon=True).start()
        self.top.after(3000, self.poll)

    def update(self, results: list[dict]) -> None:
        self.busy = False
        if not self.top.winfo_exists():
            return
        errors = [r["error"] for r in results if r.get("status") == "error"]
        done = [d for d in self.auth.picks if d.key in self.auth.done]
        active = [self.auth.done[d.key] for d in done if self.auth.done[d.key].get("status") == "active"]
        refused = [self.auth.done[d.key] for d in done if self.auth.done[d.key].get("status") == "refused"]
        if active:
            self.app.supervisor.start()
        lines = [f"Connected: {r['account']['label']}" for r in active] + [f"Refused: MT5 {mask(r['login'])}: {r['error']}" for r in refused]
        waiting = len(self.auth.picks) - len(done)
        if waiting:
            lines.append(f"Waiting for your approval of {waiting} account{'s' if waiting != 1 else ''}…")
        if errors:
            lines.append(f"TradeAxis: {errors[0]}")
        self.state.configure(text="\n".join(lines))
        if not waiting:
            self.progress.stop()
            self.progress.pack_forget()
            self.top.after(2500, self.top.destroy)


class SetupWizard:
    """Guided setup of another, isolated MT5 terminal (terminals.py): 1. create a portable copy of an installation's program files under the
    connector's folder, 2. start it, the owner signs in to the other account in MT5 itself, 3. wait for that account and connect it.
    Nothing is copied from any terminal's data, nothing in an existing terminal is changed, and no password is ever asked."""

    def __init__(self, app: App, parent: tk.Misc, on_done=None):
        self.app, self.on_done = app, on_done
        self.exe: str | None = None
        self.found: Detected | None = None
        self.watching = False
        top = self.top = tk.Toplevel(parent)
        top.title("Set up another MT5 terminal")
        top.geometry("700x520")
        top.configure(bg=BG)
        frame = ttk.Frame(top, padding=20)
        frame.pack(fill="both", expand=True)
        ttk.Label(frame, text="Set up another MT5 terminal", style="Title.TLabel").pack(anchor="w")
        ttk.Label(frame, style="Muted.TLabel", wraplength=640, justify="left", text=(
            "One MT5 terminal is signed in to one account at a time. For another account, TradeAxis Connector makes a separate terminal: "
            "a copy of MT5's program files only (never logins, settings or charts), started in portable mode so its data stays in its own "
            "folder. Your existing terminals are not changed.")).pack(anchor="w", pady=(4, 10))

        step1 = ttk.LabelFrame(frame, text="1. Create the terminal", padding=10)
        step1.pack(fill="x")
        self.sources = [t for t in terminals() if not is_managed(t.path)] or terminals()
        ttk.Label(step1, text="Copy MT5 from").grid(row=0, column=0, sticky="w")
        self.source = ttk.Combobox(step1, state="readonly", width=60, values=[f"{t.name}  ({os.path.dirname(t.path)})" for t in self.sources])
        if self.sources:
            self.source.current(0)
        self.source.grid(row=0, column=1, sticky="we", padx=6, pady=2)
        ttk.Label(step1, text="Name").grid(row=1, column=0, sticky="w")
        self.name = tk.StringVar(value=self.free_name())
        ttk.Entry(step1, textvariable=self.name, width=30).grid(row=1, column=1, sticky="w", padx=6, pady=2)
        self.create_button = ttk.Button(step1, text="Create terminal", style="Accent.TButton", command=self.create)
        self.create_button.grid(row=2, column=1, sticky="w", padx=6, pady=(6, 0))
        self.step1_note = ttk.Label(step1, style="Muted.TLabel", wraplength=600, justify="left",
                                    text="" if self.sources else "No MT5 installation found. Install MT5 from your broker first (link below).")
        self.step1_note.grid(row=3, column=0, columnspan=2, sticky="w", pady=(6, 0))

        step2 = ttk.LabelFrame(frame, text="2. Sign in to the other account in MT5", padding=10)
        step2.pack(fill="x", pady=(10, 0))
        ttk.Label(step2, wraplength=640, justify="left", text=(
            "In the new MT5 window choose File > Login to Trade Account, enter the account's login and password and pick its server "
            "(type the broker's name if it is not listed). TradeAxis Connector never asks for or sees that password.")).pack(anchor="w")
        self.start_button = ttk.Button(step2, text="Start the new terminal", command=self.start, state="disabled")
        self.start_button.pack(anchor="w", pady=(6, 0))

        step3 = ttk.LabelFrame(frame, text="3. Connect it", padding=10)
        step3.pack(fill="x", pady=(10, 0))
        self.state = ttk.Label(step3, wraplength=640, justify="left", text="Waiting for steps 1 and 2.")
        self.state.pack(anchor="w")
        self.connect_button = ttk.Button(step3, text="Connect this account", style="Accent.TButton", command=self.connect, state="disabled")
        self.connect_button.pack(anchor="w", pady=(6, 0))

        bar = ttk.Frame(frame)
        bar.pack(fill="x", side="bottom")
        ttk.Button(bar, text="Use the broker's installer instead", command=lambda: webbrowser.open(MT5_DOWNLOAD)).pack(side="left")
        ttk.Button(bar, text="Close", command=self.close).pack(side="right")
        top.protocol("WM_DELETE_WINDOW", self.close)

    @staticmethod
    def free_name() -> str:
        n = 2
        while target_of(f"Account {n}").exists():
            n += 1
        return f"Account {n}"

    def close(self) -> None:
        self.watching = False
        self.top.destroy()

    def create(self) -> None:
        if not self.sources:
            return
        source = self.sources[self.source.current()].path
        name = self.name.get()
        self.create_button.state(["disabled"])

        def work():
            try:
                exe = create(source, name, lambda done, total: self.top.after(0, lambda: self.step1_note.configure(
                    text=f"Copying MT5 program files… {done * 100 // max(total, 1)}%")))
                links = create_shortcuts(exe, name)
                self.top.after(0, lambda: self.created(exe, links))
            except (SetupError, OSError) as error:
                message = str(error) if isinstance(error, SetupError) else f"Could not create the terminal ({type(error).__name__}: {error})."
                self.top.after(0, lambda: (self.step1_note.configure(text=message), self.create_button.state(["!disabled"])))
        threading.Thread(target=work, daemon=True).start()

    def created(self, exe: str, links: list[str]) -> None:
        if not self.top.winfo_exists():
            return
        self.exe = exe
        where = " Shortcuts were added to the Start menu and the desktop; always open it with them." if links else ""
        self.step1_note.configure(text=f"Created in {os.path.dirname(exe)}.{where}")
        self.start_button.state(["!disabled"])
        self.start()

    def start(self) -> None:
        if not self.exe:
            return
        try:
            launch(self.exe)
        except (SetupError, OSError) as error:
            self.state.configure(text=f"Could not start it: {error}")
            return
        self.state.configure(text="MT5 is starting. Sign in to the other account in the new window; this page notices it by itself.")
        if not self.watching:
            self.watching = True
            self.top.after(5000, self.watch)

    def watch(self) -> None:
        if not self.watching or not self.top.winfo_exists():
            return

        def work():
            found = [d for d in self.app.supervisor.detect(timeout=30) if same_path(d.terminal.path) == same_path(self.exe or "")]
            self.top.after(0, lambda: self.seen(found[0] if found else None))
        threading.Thread(target=work, daemon=True).start()

    def seen(self, item: Detected | None) -> None:
        if not self.watching or not self.top.winfo_exists():
            return
        if item and item.identity and not item.connected_key:
            self.found, self.watching = item, False
            ident = item.identity
            self.state.configure(text=f"Signed in: login {mask(ident['login'])} on {ident['server']} ({ident.get('currency', '')}). "
                                      "Connect it and approve it in your browser.")
            self.connect_button.state(["!disabled"])
            return
        if item and item.connected_key:
            self.state.configure(text="This account is already connected in TradeAxis Connector. Sign this terminal in to another account.")
        elif item and item.error:
            self.state.configure(text=f"Waiting: {item.error}")
        self.top.after(5000, self.watch)

    def connect(self) -> None:
        if not self.found:
            return
        self.close()
        if self.on_done:
            self.on_done()
        AuthorizeDialog(self.app, Authorization(self.app.settings, [self.found]))


class ScreenshotDialog:
    """P2J-R1: guided setup of the optional screenshot component for one account's terminal. Synchronization never depends on it."""

    def __init__(self, app: App, row: dict):
        self.app, self.row = app, row
        top = self.top = tk.Toplevel(app.root)
        top.title("Automatic screenshots")
        top.geometry("620x430")
        top.configure(bg=BG)
        frame = ttk.Frame(top, padding=20)
        frame.pack(fill="both", expand=True)
        ttk.Label(frame, text=f"Screenshots for {row.get('label') or mask(row['login'])}", style="Title.TLabel").pack(anchor="w")
        self.status = ttk.Label(frame, style="Muted.TLabel", wraplength=570, justify="left")
        self.status.pack(anchor="w", pady=(6, 10))
        ttk.Label(frame, wraplength=570, justify="left", text=(
            "1. In TradeAxis, open this account > Connection > Automatic screenshots, read what is captured and give your consent "
            "(entry, exit or both). Everything stays off until you do.\n"
            "2. Install the capture component into this account's MT5 terminal (below). It is an Expert Advisor that saves one image of the "
            "traded symbol's chart after each entry or exit deal, only into that terminal's own folder. It never trades and never uses the "
            "network; Algo Trading can stay off.\n"
            "3. In MT5: Navigator (Ctrl+N) > right-click Expert Advisors > Refresh, then drag TradeAxis > TradeAxis Capture onto any chart "
            "and click OK. Keep that chart open.\n\n"
            "Brokers and prop firms may restrict or forbid Expert Advisors, including ones that only capture charts. Install it only if "
            "your broker permits it on this account and has approved it where approval is required. Not available on Alpha Capital "
            "Group Free Trial accounts or where MT5 reports Expert Advisors disabled; use manual upload in the journal instead. To stop, "
            "switch screenshots off in TradeAxis, Pause the account here, or remove the Expert Advisor from the chart.")).pack(anchor="w")
        bar = ttk.Frame(frame)
        bar.pack(fill="x", side="bottom")
        self.install_button = ttk.Button(bar, text="Install capture component", style="Accent.TButton", command=self.install)
        self.install_button.pack(side="left")
        ttk.Button(bar, text="Open TradeAxis", command=lambda: webbrowser.open(f"{app.settings.server_url}/accounts")).pack(side="left", padx=6)
        ttk.Button(bar, text="Close", command=top.destroy).pack(side="right")
        self.refresh()

    def refresh(self) -> None:
        try:
            if not self.top.winfo_exists():
                return
        except tk.TclError:
            return
        row = next((r for r in self.app.rows() if r["key"] == self.row["key"]), self.row)
        self.row = row
        if not row.get("dataPath"):
            self.install_button.state(["disabled"])
            text = "Open this account's MT5 terminal first: the connector needs it running to find its folder."
        elif row.get("capture") == "not_permitted":
            self.install_button.state(["disabled"])  # never installed where the broker disabled Expert Advisors
            text = f"Status: {shots.describe('not_permitted')}. {row.get('captureDetail', '')}"
        elif row.get("capture", "disabled") == "disabled":
            # Installed only after TradeAxis switched capture on for this account: never for an account it is not available on
            # (an Alpha Capital Group Free Trial is never switched on), never before the owner's consent and broker confirmation.
            self.install_button.state(["disabled"])
            text = ("Automatic screenshots are off for this account in TradeAxis, or not available on it. Switch them on there first "
                    "(step 1); the component can be installed after that.")
        else:
            self.install_button.state(["!disabled"])
            text = f"Status: {shots.describe(row.get('capture', 'disabled'))}. {row.get('captureDetail', '')}"
        self.status.configure(text=text)
        self.top.after(2000, self.refresh)

    def install(self) -> None:
        data = self.row.get("dataPath")
        if not data:
            return
        try:
            message = shots.install(data, os.path.dirname(self.row.get("terminal", "")) or None)
        except OSError as error:
            message = f"The capture component could not be installed ({type(error).__name__}). Nothing else was changed."
        messagebox.showinfo(APP_NAME, message, parent=self.top)


class SettingsDialog:
    def __init__(self, app: App):
        self.app = app
        s = app.settings
        top = self.top = tk.Toplevel(app.root)
        top.title("Settings")
        top.geometry("560x470")
        top.configure(bg=BG)
        frame = ttk.Frame(top, padding=20)
        frame.pack(fill="both", expand=True)
        ttk.Label(frame, text="TradeAxis address").pack(anchor="w")
        self.url = tk.StringVar(value=s.server_url)
        ttk.Entry(frame, textvariable=self.url, width=50).pack(anchor="w", pady=(2, 10))
        self.reconnect = tk.BooleanVar(value=s.auto_reconnect)
        self.autostart = tk.BooleanVar(value=autostart_on())
        self.low = tk.BooleanVar(value=s.low_resource)
        ttk.Checkbutton(frame, text="Reconnect automatically when MT5 or TradeAxis comes back", variable=self.reconnect).pack(anchor="w")
        ttk.Checkbutton(frame, text="Start with Windows (runs in the background, in the tray)", variable=self.autostart).pack(anchor="w")
        ttk.Checkbutton(frame, text="Low-resource mode (positions every 10 s, account every 30 s)", variable=self.low).pack(anchor="w")
        row = ttk.Frame(frame)
        row.pack(anchor="w", pady=(10, 0))
        ttk.Label(row, text="Open positions every (s)").pack(side="left")
        self.pos = tk.IntVar(value=s.positions_seconds)
        ttk.Spinbox(row, from_=2, to=10, textvariable=self.pos, width=4).pack(side="left", padx=(6, 18))
        ttk.Label(row, text="Balance and equity every (s)").pack(side="left")
        self.acc = tk.IntVar(value=s.account_seconds)
        ttk.Spinbox(row, from_=5, to=30, textvariable=self.acc, width=4).pack(side="left", padx=6)
        ttk.Label(frame, style="Muted.TLabel", wraplength=500, justify="left", text=(
            "Automatic chart screenshots are set per account in TradeAxis (account page > Connection > Automatic screenshots) and are off "
            "until you consent there. Select an account and choose Screenshots… to install the optional capture component.")).pack(anchor="w", pady=(12, 0))
        ttk.Label(frame, style="Muted.TLabel", text=f"Data folder: {home()}").pack(anchor="w", pady=(12, 0))
        bar = ttk.Frame(frame)
        bar.pack(fill="x", side="bottom")
        ttk.Button(bar, text="Disconnect this PC…", command=self.revoke).pack(side="left")
        ttk.Button(bar, text="Save", style="Accent.TButton", command=self.save).pack(side="right")
        ttk.Button(bar, text="Cancel", command=top.destroy).pack(side="right", padx=6)

    def save(self) -> None:
        url = self.url.get().strip().rstrip("/")
        if not valid_server(url):
            messagebox.showerror(APP_NAME, "Use an https:// address, or http://localhost / http://127.0.0.1 for TradeAxis on this PC.", parent=self.top)
            return
        if url != self.app.settings.server_url and load_accounts():
            messagebox.showerror(APP_NAME, "Disconnect this PC first: its accounts are authorized with the current TradeAxis address.", parent=self.top)
            return
        try:
            settings = Settings(server_url=url, start_with_windows=self.autostart.get(), auto_reconnect=self.reconnect.get(),
                                positions_seconds=int(self.pos.get()), account_seconds=int(self.acc.get()), low_resource=self.low.get()).bounded()
        except (tk.TclError, ValueError):
            messagebox.showerror(APP_NAME, "Enter whole seconds.", parent=self.top)
            return
        try:
            set_autostart(settings.start_with_windows)
        except OSError as error:
            messagebox.showerror(APP_NAME, f"Windows refused the startup setting ({error.strerror}).", parent=self.top)
            return
        save_settings(settings)
        self.app.settings = settings
        self.app.supervisor.apply_settings(settings)
        self.top.destroy()

    def revoke(self) -> None:
        if messagebox.askyesno(APP_NAME, "Disconnect every account on this PC?\n\nTradeAxis revokes this PC's authorizations; every synchronized "
                               "record stays. You can connect again later.", parent=self.top):
            messagebox.showinfo(APP_NAME, self.app.supervisor.disconnect_device(), parent=self.top)
            self.app.supervisor = Supervisor(self.app.settings)


class HelpDialog:
    TEXT = (
        ("MT5 closed", "Open the terminal and sign in. The connector reconnects within a minute; nothing is lost while it is closed."),
        ("Other account signed in", "That terminal now shows another account. The connector never switches accounts: sign the connected account "
         "back in, or connect the new one with Add MT5 account."),
        ("Sync failed", "TradeAxis refused a message. The account row explains why (for example the saved account's server or currency changed "
         "in TradeAxis). Correct it, then press Sync now."),
        ("Not authorized", "The account was disconnected in TradeAxis or its authorization expired after 90 days unused. Use Add MT5 account."),
        ("TradeAxis unreachable", "Check the address in Settings and your internet connection. The connector retries with growing pauses and "
         "resends everything it missed when TradeAxis answers again."),
        ("Several accounts", "One MT5 terminal is signed in to one account at a time. For more accounts at once, install MT5 again into another "
         "folder (Add MT5 account › Set up another MT5 terminal) and sign each one in."),
        ("Safety", "Reporting-only: no trading, no passwords, no account switching. You may also tick MT5 › Tools › Options › Expert Advisors › "
         "'Disable automatic trading via external Python API'; the connector keeps working."),
    )

    def __init__(self, parent: tk.Misc):
        top = tk.Toplevel(parent)
        top.title("Help and troubleshooting")
        top.geometry("640x520")
        top.configure(bg=BG)
        frame = ttk.Frame(top, padding=20)
        frame.pack(fill="both", expand=True)
        for title, text in self.TEXT:
            ttk.Label(frame, text=title, font=("Segoe UI Semibold", 10)).pack(anchor="w", pady=(6, 0))
            ttk.Label(frame, text=text, wraplength=580, justify="left", style="Muted.TLabel").pack(anchor="w")
        ttk.Label(frame, text=f"Logs and settings: {home()}", style="Muted.TLabel").pack(anchor="w", pady=(12, 0))


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    from .log import setup
    setup().info("TradeAxis Connector %s starting (%s)", __version__, " ".join(argv) or "no arguments")
    if not single_instance():
        return 0
    if os.environ.get("TRADEAXIS_CONNECTOR_SMOKE"):  # build check: imports and the window come up, then exit
        app = App(background=False)
        app.root.after(1500, app.quit)
        app.run()
        return 0
    App(background="--background" in argv).run()
    return 0
