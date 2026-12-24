"""TradeAxis Connector window and tray icon (tkinter + pystray). The UI only talks to the Supervisor; it never touches MT5 itself."""

from __future__ import annotations

import ctypes
import os
import sys
import threading
import time
import tkinter as tk
import webbrowser
from tkinter import messagebox, ttk

from . import APP_NAME, __version__
from .store import Settings, home, load_accounts, load_settings, mask, save_settings, valid_server
from .supervisor import Authorization, Detected, Supervisor

INK, MUTED, LINE, BG, ACCENT = "#18181b", "#71717a", "#e4e4e7", "#fafafa", "#2563eb"
STATUS = {
    "connected": "Connected", "synchronizing": "Synchronizing", "waiting": "Starting", "retrying": "Retrying", "failed": "Sync failed",
    "offline": "MT5 closed", "paused": "Paused", "other_account": "Other account signed in", "revoked": "Not authorized",
}
SHOW_FLAG = "show.flag"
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
        self.root.minsize(760, 420)
        self.root.configure(bg=BG)
        self.root.protocol("WM_DELETE_WINDOW", self.hide)
        self.tray = None
        self.auth: Authorization | None = None
        self.style()
        self.build()
        self.supervisor.start()
        self.start_tray()
        if background and load_accounts():
            self.root.withdraw()
        self.root.after(500, self.tick)

    def style(self) -> None:
        style = ttk.Style(self.root)
        style.theme_use("clam")
        style.configure(".", background=BG, foreground=INK, font=("Segoe UI", 10))
        style.configure("Muted.TLabel", foreground=MUTED)
        style.configure("Title.TLabel", font=("Segoe UI Semibold", 15))
        style.configure("Treeview", rowheight=28, fieldbackground="white", bordercolor=LINE)
        style.configure("Treeview.Heading", font=("Segoe UI Semibold", 9), foreground=MUTED)
        style.configure("Accent.TButton", foreground="white", background=ACCENT)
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

        self.welcome = ttk.Frame(self.root, padding=40)
        ttk.Label(self.welcome, text="Connect your MT5 accounts", style="Title.TLabel").pack(anchor="w")
        ttk.Label(self.welcome, style="Muted.TLabel", wraplength=640, justify="left", text=(
            "Open MetaTrader 5 and sign in as you normally do. TradeAxis Connector finds the account each terminal is signed in to and opens "
            "TradeAxis in your browser so you can approve it. It is reporting-only: it never asks for your MT5 password and never places, "
            "changes or closes a trade.")).pack(anchor="w", pady=(8, 16))
        ttk.Button(self.welcome, text="Find my MT5 accounts", style="Accent.TButton", command=self.add_accounts).pack(anchor="w")

        self.table_frame = ttk.Frame(self.root, padding=(18, 10, 18, 0))
        columns = ("account", "broker", "type", "login", "status", "last", "positions", "floating")
        self.table = ttk.Treeview(self.table_frame, columns=columns, show="headings", selectmode="browse")
        for col, title, width in zip(columns, ("Account", "Broker · Platform", "Type", "Login", "Status", "Last sync", "Open", "Floating P&L"),
                                     (170, 190, 60, 80, 150, 90, 50, 110)):
            self.table.heading(col, text=title)
            self.table.column(col, width=width, anchor="w" if col not in ("positions", "floating") else "e")
        self.table.pack(fill="both", expand=True)
        self.table.bind("<<TreeviewSelect>>", lambda _e: self.update_detail())
        self.detail = ttk.Label(self.table_frame, style="Muted.TLabel", wraplength=900, justify="left", padding=(0, 8))
        self.detail.pack(fill="x")
        bar = ttk.Frame(self.table_frame)
        bar.pack(fill="x", pady=(0, 12))
        self.buttons = {
            "sync": ttk.Button(bar, text="Sync now", command=lambda: self.selected_command("sync")),
            "pause": ttk.Button(bar, text="Pause", command=self.toggle_pause),
            "reconnect": ttk.Button(bar, text="Reconnect", command=lambda: self.selected_command("reconnect")),
            "disconnect": ttk.Button(bar, text="Disconnect", command=self.disconnect_selected),
        }
        for button in self.buttons.values():
            button.pack(side="left", padx=(0, 6))
        ttk.Button(bar, text="Pause all", command=lambda: self.supervisor.all("pause")).pack(side="right")
        ttk.Button(bar, text="Resume all", command=lambda: self.supervisor.all("resume")).pack(side="right", padx=6)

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
        self.supervisor.poll()
        if (home() / SHOW_FLAG).exists():
            (home() / SHOW_FLAG).unlink(missing_ok=True)
            self.show()
        rows = self.rows()
        if rows:
            self.welcome.pack_forget()
            self.table_frame.pack(fill="both", expand=True)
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
        self.root.after(1000, self.tick)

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
        self.detail.configure(text=f"MT5 {mask(row['login'])} on {row['server']} ({row['currency']}). {row.get('detail', '')}{extra}")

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

    def quit(self) -> None:
        self.supervisor.stop()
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
            pystray.MenuItem("Open Connector", later(self.show), default=True),
            pystray.MenuItem(lambda _i: self.summary.cget("text")[:60] or "Starting", None, enabled=False),
            pystray.MenuItem("Pause all", later(lambda: self.supervisor.all("pause"))),
            pystray.MenuItem("Resume all", later(lambda: self.supervisor.all("resume"))),
            pystray.MenuItem("Settings", later(lambda: (self.show(), self.open_settings()))),
            pystray.MenuItem("Exit", later(self.quit)),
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
                              text="Looking for MetaTrader 5… Each running terminal is asked which account it is signed in to. Nothing is changed in MT5.")
        self.note.pack(anchor="w", pady=(4, 8))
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
        ttk.Button(bar, text="Set up another MT5 terminal…", command=lambda: SetupGuide(self.top)).pack(side="left", padx=6)
        self.table.bind("<<TreeviewSelect>>", lambda _e: self.connect.state(["!disabled"] if self.eligible_selection() else ["disabled"]))
        self.scan()

    def scan(self) -> None:
        self.note.configure(text="Looking for MetaTrader 5… Each running terminal is asked which account it is signed in to. Nothing is changed in MT5.")
        self.table.delete(*self.table.get_children())

        def work():
            found = self.app.supervisor.detect()
            self.top.after(0, lambda: self.show(found))
        threading.Thread(target=work, daemon=True).start()

    def show(self, found: list[Detected]) -> None:
        self.found = found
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
                                 "One terminal is signed in to one account at a time: to add another account, sign it in to another MT5 terminal "
                                 "(Set up another MT5 terminal…), then scan again." if found else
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
            self.top.after(2500, self.top.destroy)


class SetupGuide:
    """A second account needs its own terminal. The safe, official way: install MT5 again into another folder. Nothing is copied from the
    existing terminal (no profiles, configuration or saved logins), and nothing is changed in it."""

    def __init__(self, parent: tk.Misc):
        top = tk.Toplevel(parent)
        top.title("Set up another MT5 terminal")
        top.geometry("640x400")
        top.configure(bg=BG)
        frame = ttk.Frame(top, padding=20)
        frame.pack(fill="both", expand=True)
        ttk.Label(frame, text="Set up another MT5 terminal", style="Title.TLabel").pack(anchor="w")
        steps = (
            "1. Download the MT5 installer from your broker or prop firm (or MetaQuotes).",
            "2. In the installer choose Settings and pick a NEW installation folder, for example "
            "C:\\Program Files\\MetaTrader 5 - Account 2. Never install over an existing terminal.",
            "3. Start the new terminal and sign in to the other account yourself (File › Login to Trade Account). "
            "TradeAxis Connector never asks for or reads that password.",
            "4. Come back here and choose Scan again. The new terminal and its account appear; select it and connect.",
            "Each terminal keeps its own account signed in, so all of them synchronize at the same time, open trades included.",
        )
        for step in steps:
            ttk.Label(frame, text=step, wraplength=580, justify="left").pack(anchor="w", pady=3)
        bar = ttk.Frame(frame)
        bar.pack(fill="x", side="bottom")
        ttk.Button(bar, text="Open the MT5 download page", command=lambda: webbrowser.open(MT5_DOWNLOAD)).pack(side="left")
        ttk.Button(bar, text="Close", command=top.destroy).pack(side="right")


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
        self.autostart = tk.BooleanVar(value=s.start_with_windows)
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
        shots = ttk.Checkbutton(frame, text="Automatic chart screenshots (not available yet: planned, off until you consent per account)")
        shots.state(["disabled", "!selected"])
        shots.pack(anchor="w", pady=(12, 0))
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
