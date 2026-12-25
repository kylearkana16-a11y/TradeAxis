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
from tkinter import font as tkfont
from tkinter import messagebox, ttk

from . import APP_NAME, __version__
from . import capture as shots
from .store import Settings, home, load_accounts, load_settings, mask, save_settings, valid_server
from .detect import terminals
from .supervisor import Authorization, Detected, Supervisor
from .terminals import SetupError, create, create_shortcuts, is_managed, launch, target_of
from .view import CODE_LENGTH, DARK, LIGHT, clean_code, grouped, last_sync, summary, view
from .worker import same_path

P = dict(DARK)  # the palette in use (Settings > Appearance)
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


# ---------- drawing ----------

def title_bar(window: tk.Misc) -> None:
    """The Windows title bar in the palette's brightness (Windows 10 20H1 and later; ignored elsewhere)."""
    if sys.platform != "win32":
        return
    try:
        window.update_idletasks()
        handle = ctypes.windll.user32.GetParent(window.winfo_id())
        dark = ctypes.c_int(int(P["canvas"] == DARK["canvas"]))
        ctypes.windll.dwmapi.DwmSetWindowAttribute(handle, 20, ctypes.byref(dark), ctypes.sizeof(dark))
    except (OSError, AttributeError):
        pass


def dialog(parent: tk.Misc, title: str, size: str) -> tk.Toplevel:
    top = tk.Toplevel(parent)
    top.title(title)
    top.geometry(size)
    top.configure(bg=P["canvas"])
    title_bar(top)
    return top


def logo(parent: tk.Misc, size: int = 30) -> tk.Canvas:
    """The dashboard's mark (src/app/icon.svg)."""
    c = tk.Canvas(parent, width=size, height=size, bg=P["canvas"], highlightthickness=0)
    k, r_ = size / 30, 8 * size / 30
    n = size - 1
    c.create_polygon(r_, 0, n - r_, 0, n, 0, n, r_, n, n - r_, n, n, n - r_, n, r_, n, 0, n, 0, n - r_, 0, r_, 0, 0, smooth=True, fill=P["primary"])
    c.create_line(7.9 * k, 7 * k, 7.9 * k, 22.1 * k, 23 * k, 22.1 * k, fill=P["primaryText"], width=1.8 * k)
    line = (10, 16.5, 15, 11.7, 18.1, 14, 24, 7.6, 24, 11.9, 22.3, 10.9, 18.4, 17.1, 15, 14.6, 12, 19)
    c.create_polygon(*[v * k for v in line], fill=P["primaryText"])
    return c


class Mark(tk.Canvas):
    """The state of one thing: a dot, a turning ring while the connector really works on it, or a check after TradeAxis confirmed it.
    Nothing is drawn while the window is hidden."""

    SIZE = 16

    def __init__(self, parent: tk.Misc, bg: str):
        super().__init__(parent, width=self.SIZE, height=self.SIZE, bg=bg, highlightthickness=0)
        self.shape, self.color, self.frame, self.job = "", "", 0, None

    def set(self, shape: str, color: str) -> None:
        if (shape, color) == (self.shape, self.color):
            return
        self.shape, self.color, self.frame = shape, color, 0
        if self.job:
            self.after_cancel(self.job)
            self.job = None
        self.draw()

    def draw(self) -> None:
        self.job = None
        self.delete("all")
        s, color = self.SIZE, P[self.color]
        if self.shape == "dot":
            self.create_oval(5, 5, s - 5, s - 5, fill=color, outline=color)
        elif self.shape == "ring":
            self.create_oval(2, 2, s - 3, s - 3, outline=P["line"], width=2)
            self.create_arc(2, 2, s - 3, s - 3, start=-self.frame * 30 % 360, extent=100, style="arc", outline=color, width=2)
            self.frame += 1
            self.job = self.after(80 if self.winfo_viewable() else 1000, self.draw)
        elif self.shape == "check":  # drawn in about half a second, then still
            part = min(1.0, (self.frame + 1) / 9)
            self.create_arc(1, 1, s - 2, s - 2, start=90, extent=-359.9 * min(1.0, part * 1.6), style="arc", outline=color, width=2)
            points = [(4.5, 8), (7, 10.5), (11.5, 5.5)]
            drawn = max(0.0, (part - 0.5) * 2)
            if drawn > 0:
                (x0, y0), (x1, y1), (x2, y2) = points
                a = min(1.0, drawn * 2)
                line = [x0, y0, x0 + (x1 - x0) * a, y0 + (y1 - y0) * a]
                if drawn > 0.5:
                    b = (drawn - 0.5) * 2
                    line += [x1 + (x2 - x1) * b, y1 + (y2 - y1) * b]
                self.create_line(*line, fill=color, width=2, capstyle="round", joinstyle="round")
            self.frame += 1
            if part < 1:
                self.job = self.after(60, self.draw)


class Scroll(ttk.Frame):
    """A column that scrolls when it does not fit; the wheel works anywhere over it."""

    def __init__(self, parent: tk.Misc):
        super().__init__(parent)
        self.canvas = tk.Canvas(self, bg=P["canvas"], highlightthickness=0)
        self.bar = ttk.Scrollbar(self, orient="vertical", command=self.canvas.yview)
        self.body = ttk.Frame(self.canvas)
        self.item = self.canvas.create_window(0, 0, window=self.body, anchor="nw")
        self.canvas.configure(yscrollcommand=self.moved)
        self.canvas.pack(side="left", fill="both", expand=True)
        self.body.bind("<Configure>", lambda _e: self.canvas.configure(scrollregion=self.canvas.bbox("all")))
        self.canvas.bind("<Configure>", lambda e: self.canvas.itemconfigure(self.item, width=e.width))
        self.bind("<Enter>", lambda _e: self.canvas.bind_all("<MouseWheel>", self.wheel))
        self.bind("<Leave>", lambda _e: self.canvas.unbind_all("<MouseWheel>"))

    def moved(self, first: str, last: str) -> None:
        self.bar.set(first, last)
        if float(first) <= 0 and float(last) >= 1:
            self.bar.pack_forget()
        elif not self.bar.winfo_ismapped():
            self.bar.pack(side="right", fill="y", before=self.canvas)

    def wheel(self, event: tk.Event) -> None:
        if self.bar.winfo_ismapped():
            self.canvas.yview_scroll(int(-event.delta / 120), "units")


class Card:
    """One authorized account. Widgets are made once and only changed texts are written, so nothing flickers."""

    def __init__(self, app: "App", key: str):
        self.app, self.key, self.shown, self.words, self.checked = app, key, {}, "", 0.0
        bg = P["surface"]
        self.outer = tk.Frame(app.list.body, bg=P["line"])
        self.outer.pack(fill="x", pady=(0, 10))
        box = tk.Frame(self.outer, bg=bg, padx=16, pady=12)
        box.pack(fill="both", expand=True, padx=1, pady=1)
        label = lambda parent, **k: tk.Label(parent, bg=bg, fg=k.pop("fg", P["text"]), anchor="w", justify="left", **k)  # noqa: E731
        top = tk.Frame(box, bg=bg)
        top.pack(fill="x")
        self.name = label(top, font=("Segoe UI Semibold", 11))
        self.name.pack(side="left")
        self.mode = tk.Label(top, font=("Segoe UI Semibold", 8), padx=7, pady=1)
        self.mode.pack(side="left", padx=8)
        self.state = label(top, font=("Segoe UI Semibold", 9))
        self.state.pack(side="right")
        self.mark = Mark(top, bg)
        self.mark.pack(side="right", padx=(0, 5))
        self.where = label(box, fg=P["muted"], font=("Segoe UI", 9))
        self.where.pack(fill="x", pady=(2, 0))
        self.figures = label(box, font=("Segoe UI", 9))
        self.figures.pack(fill="x", pady=(6, 0))
        self.detail = label(box, fg=P["muted"], font=("Segoe UI", 9), wraplength=600)
        box.bind("<Configure>", lambda e: self.detail.configure(wraplength=max(240, e.width - 40)))
        self.bar = bar = tk.Frame(box, bg=bg)
        bar.pack(fill="x", pady=(10, 0))
        self.main = ttk.Button(bar, text="Sync Now", command=self.act)
        self.main.pack(side="left")
        self.pause = ttk.Button(bar, text="Pause", command=self.toggle)
        self.pause.pack(side="left", padx=6)
        ttk.Button(bar, text="Disconnect", command=lambda: app.disconnect(key)).pack(side="left")
        self.more = ttk.Button(bar, text="More", command=self.menu)
        self.more.pack(side="right")

    def put(self, widget: tk.Widget, **values) -> None:
        for name, value in values.items():
            if self.shown.get((widget, name)) != value:
                self.shown[(widget, name)] = value
                widget.configure(**{name: value})

    def update(self, row: dict, now: float) -> None:
        self.row = row
        v = view(row, now)
        if v.words == "Connected" and self.words in ("Synchronizing", "Ready to sync"):
            self.checked = now  # TradeAxis accepted the synchronization
        self.words = v.words
        done = now - self.checked < 4 and v.words == "Connected"
        self.put(self.name, text=row["label"] or mask(row["login"]))
        real = row["environment"] == "real"
        self.put(self.mode, text={"real": "REAL", "demo": "DEMO"}.get(row["environment"], "MT5"), bg=P["yellowBg"] if real else P["subtle"],
                 fg=P["warn"] if real else P["muted"])
        self.put(self.state, text="Synchronized" if done else v.words, fg=P[v.color])
        self.mark.set("check" if done else "ring" if v.busy else "dot", v.color)
        self.put(self.where, text=f"MT5 {mask(row['login'])} · {row['server']}")
        line = last_sync(row.get("lastSuccess") or row.get("savedSync") or 0, now)
        if v.live and row.get("floating") is not None:
            count = row.get("positions", 0)
            line += f"   ·   {count} open position{'' if count == 1 else 's'}   ·   Floating P&L {row['floating']} {row['currency']}"
        self.put(self.figures, text=line)
        self.put(self.detail, text=v.detail)
        if v.detail and not self.detail.winfo_ismapped():
            self.detail.pack(fill="x", pady=(4, 0), before=self.bar)
        elif not v.detail:
            self.detail.pack_forget()
        self.put(self.main, text=v.action, style="Accent.TButton" if v.can_act and v.action != "Sync Now" else "TButton")
        self.main.state(["!disabled"] if v.can_act else ["disabled"])
        self.put(self.pause, text="Resume" if row["paused"] else "Pause")
        self.pause.state(["disabled"] if row.get("status") == "revoked" else ["!disabled"])

    def act(self) -> None:
        if self.row.get("status") == "revoked":
            self.app.entry.focus_set()
            return
        self.main.state(["disabled"])  # until the next status: one click, one synchronization
        self.app.supervisor.command(self.key, "sync")

    def toggle(self) -> None:
        self.app.supervisor.command(self.key, "resume" if self.row["paused"] else "pause")

    def menu(self) -> None:
        menu = tk.Menu(self.app.root, tearoff=False, bg=P["surface"], fg=P["text"], activebackground=P["subtle"], activeforeground=P["text"], bd=0)
        where = f"/accounts/{self.row['accountId']}" if self.row.get("accountId") else "/accounts"
        menu.add_command(label="Open in TradeAxis", command=lambda: webbrowser.open(self.app.settings.server_url + where))
        menu.add_command(label="Reconnect to MT5", command=lambda: self.app.supervisor.command(self.key, "reconnect"))
        if self.row.get("capture", "disabled") not in ("disabled", "not_permitted"):  # switched on in TradeAxis, where all its settings are
            menu.add_command(label="Install the screenshot component…", command=lambda: ScreenshotDialog(self.app, self.row))
        menu.tk_popup(self.more.winfo_rootx(), self.more.winfo_rooty() + self.more.winfo_height() + 2)

    def destroy(self) -> None:
        self.outer.destroy()


# ---------- the window ----------

class App:
    def __init__(self, background: bool):
        self.settings = load_settings()
        self.supervisor = Supervisor(self.settings)
        self.root = tk.Tk()
        self.root.title(APP_NAME)
        self.root.geometry("760x640")
        self.root.minsize(620, 480)
        if getattr(sys, "frozen", False):
            try:
                self.root.iconbitmap(default=sys.executable)
            except tk.TclError:
                pass
        self.root.protocol("WM_DELETE_WINDOW", self.hide)
        self.tray = None
        self.closing = False
        self.hinted = False
        self.redeeming = False
        self.summary_text = "Starting"
        self.cards: dict[str, Card] = {}
        self.build()
        self.supervisor.start()
        self.start_tray()
        if background and load_accounts():
            self.root.withdraw()
        on_quit_request(lambda: self.root.after(0, self.quit))
        self.root.after(500, self.tick)

    def style(self) -> None:
        P.update(LIGHT if self.settings.theme == "light" else DARK)
        self.root.configure(bg=P["canvas"])
        for name in ("TkDefaultFont", "TkTextFont", "TkMenuFont"):
            tkfont.nametofont(name).configure(family="Segoe UI", size=10)
        style = ttk.Style(self.root)
        style.theme_use("clam")
        flat = lambda c: {"bordercolor": c, "lightcolor": c, "darkcolor": c}  # noqa: E731
        style.configure(".", background=P["canvas"], foreground=P["text"], font=("Segoe UI", 10), troughcolor=P["subtle"], **flat(P["line"]))
        style.configure("Muted.TLabel", foreground=P["muted"], font=("Segoe UI", 9))
        style.configure("Title.TLabel", font=("Segoe UI Semibold", 14))
        style.configure("Section.TLabel", font=("Segoe UI Semibold", 11))
        style.configure("TLabelframe", background=P["canvas"], **flat(P["line"]))
        style.configure("TLabelframe.Label", background=P["canvas"], foreground=P["text"], font=("Segoe UI Semibold", 10))
        style.configure("Treeview", rowheight=30, fieldbackground=P["surface"], background=P["surface"], foreground=P["text"], **flat(P["line"]))
        style.map("Treeview", background=[("selected", P["hover"])], foreground=[("selected", P["text"])])
        style.configure("Treeview.Heading", font=("Segoe UI Semibold", 9), foreground=P["muted"], background=P["canvas"], relief="flat", padding=(4, 6))
        style.map("Treeview.Heading", background=[("active", P["canvas"])])
        style.configure("TButton", background=P["surface"], foreground=P["text"], focuscolor=P["muted"], padding=(12, 5), **flat(P["line"]))
        style.map("TButton", background=[("disabled", P["canvas"]), ("pressed", P["hover"]), ("active", P["subtle"])], foreground=[("disabled", P["faint"])],
                  bordercolor=[("focus", P["muted"])])
        style.configure("Accent.TButton", background=P["primary"], foreground=P["primaryText"], focuscolor=P["primaryText"], **flat(P["primary"]))
        style.map("Accent.TButton", background=[("disabled", P["subtle"]), ("pressed", P["muted"]), ("active", P["primaryHover"])],
                  foreground=[("disabled", P["faint"])], bordercolor=[("disabled", P["line"])], lightcolor=[("disabled", P["subtle"])], darkcolor=[("disabled", P["subtle"])])
        style.configure("Link.TButton", background=P["canvas"], foreground=P["muted"], padding=(4, 2), font=("Segoe UI", 9), **flat(P["canvas"]))
        style.map("Link.TButton", background=[("active", P["canvas"])], foreground=[("active", P["text"])], bordercolor=[("focus", P["muted"])])
        for name in ("TEntry", "TSpinbox", "TCombobox"):
            style.configure(name, fieldbackground=P["surface"], foreground=P["text"], insertcolor=P["text"], background=P["surface"], arrowcolor=P["muted"],
                            selectbackground=P["hover"], selectforeground=P["text"], padding=6, **flat(P["line"]))
            style.map(name, bordercolor=[("focus", P["muted"])], fieldbackground=[("readonly", P["surface"])], foreground=[("readonly", P["text"])])
        for option, color in (("background", P["surface"]), ("foreground", P["text"]), ("selectBackground", P["hover"]), ("selectForeground", P["text"])):
            self.root.option_add(f"*TCombobox*Listbox.{option}", color)
        for name in ("TCheckbutton", "TRadiobutton"):
            style.configure(name, indicatorbackground=P["surface"], indicatorforeground=P["primaryText"], upperbordercolor=P["muted"], lowerbordercolor=P["muted"])
            style.map(name, background=[("active", P["canvas"])], indicatorbackground=[("selected", P["primary"])])
        style.configure("Horizontal.TProgressbar", troughcolor=P["subtle"], background=P["primary"], thickness=6, **flat(P["subtle"]))
        style.configure("Vertical.TScrollbar", troughcolor=P["canvas"], background=P["hover"], arrowcolor=P["muted"], width=10, **flat(P["canvas"]))

    def build(self) -> None:
        for child in self.root.winfo_children():
            child.destroy()
        self.cards = {}
        self.style()
        title_bar(self.root)
        top = ttk.Frame(self.root, padding=(20, 16, 20, 12))
        top.pack(fill="x")
        logo(top).pack(side="left", padx=(0, 10))
        names = ttk.Frame(top)
        names.pack(side="left")
        ttk.Label(names, text="TradeAxis Connector", style="Title.TLabel").pack(anchor="w")
        self.summary = ttk.Label(names, style="Muted.TLabel")
        self.summary.pack(anchor="w")
        ttk.Button(top, text="Help", command=self.help).pack(side="right")
        ttk.Button(top, text="Settings", command=self.open_settings).pack(side="right", padx=6)

        # Closing the window and exiting are different things: both are named here, and Exit is in the tray menu as well.
        foot = ttk.Frame(self.root, padding=(20, 8, 20, 12))
        foot.pack(side="bottom", fill="x")
        ttk.Separator(self.root).pack(side="bottom", fill="x")
        ttk.Label(foot, style="Muted.TLabel", text="Closing this window keeps synchronization\nrunning in the tray.").pack(side="left")
        ttk.Button(foot, text="Exit connector", command=self.exit).pack(side="right")
        ttk.Button(foot, text="Run in background", command=self.hide).pack(side="right", padx=6)
        self.leave = ttk.Button(foot, text="Disconnect This PC", command=lambda: self.disconnect_pc(self.root))
        self.leave.pack(side="right")

        edge = tk.Frame(self.root, bg=P["line"])
        edge.pack(fill="x", padx=20)
        box = tk.Frame(edge, bg=P["surface"], padx=16, pady=12)
        box.pack(fill="x", padx=1, pady=1)
        tk.Label(box, text="Connection code", bg=P["surface"], fg=P["text"], font=("Segoe UI Semibold", 11)).pack(anchor="w")
        tk.Label(box, text="In TradeAxis, open Accounts > Connect MT5, select your accounts and choose Generate Connection Code.", bg=P["surface"], fg=P["muted"],
                 font=("Segoe UI", 9)).pack(anchor="w", pady=(1, 8))
        line = tk.Frame(box, bg=P["surface"])
        line.pack(fill="x")
        self.code = tk.StringVar()
        self.entry = ttk.Entry(line, textvariable=self.code, width=17, font=("Consolas", 15))
        self.entry.pack(side="left")
        self.entry.bind("<KeyRelease>", self.typed)
        self.entry.bind("<<Paste>>", lambda _e: self.root.after_idle(self.typed))
        self.entry.bind("<Return>", lambda _e: self.connect())
        self.connect_button = ttk.Button(line, text="Connect", style="Accent.TButton", command=self.connect, state="disabled")
        self.connect_button.pack(side="left", padx=8, fill="y")
        self.connect_mark = Mark(line, P["surface"])
        other = ttk.Button(line, text="Other ways to connect", command=self.add_accounts)
        other.pack(side="right")
        self.connect_note = tk.Label(box, bg=P["surface"], fg=P["muted"], font=("Segoe UI", 9), anchor="w", justify="left", wraplength=660)

        bar = ttk.Frame(self.root, padding=(20, 14, 20, 8))
        bar.pack(fill="x")
        ttk.Label(bar, text="Accounts", style="Section.TLabel").pack(side="left")
        self.all_buttons = [
            ttk.Button(bar, text="Resume All", command=lambda: self.supervisor.all("resume")),
            ttk.Button(bar, text="Pause All", command=lambda: self.supervisor.all("pause")),
        ]
        for button in self.all_buttons:
            button.pack(side="right", padx=(6, 0))
        self.ready_button = ttk.Button(bar, text="Sync all open accounts", style="Accent.TButton", command=lambda: self.supervisor.sync_ready())

        self.list = Scroll(self.root)
        self.list.pack(fill="both", expand=True, padx=20)
        self.welcome = ttk.Label(self.list.body, style="Muted.TLabel", justify="left", text=(
            "No account is connected yet.\n\n"
            "1.  Enter the code from TradeAxis above.\n"
            "2.  Open MetaTrader 5 and sign in to the first account.\n"
            "3.  Click Sync This Account here. For the next account, sign in to it in MT5 and repeat.\n\n"
            "Reporting-only: the connector never asks for your MT5 password and never places, changes or closes a trade."))

    # ---------- the connection code ----------

    def typed(self, _event=None) -> None:
        code = clean_code(self.code.get())
        if self.code.get() != grouped(code):
            self.code.set(grouped(code))
            self.entry.icursor("end")
        self.connect_button.state(["!disabled"] if len(code) == CODE_LENGTH and not self.redeeming else ["disabled"])

    def say(self, text: str, color: str = "muted") -> None:
        self.connect_note.configure(text=text, fg=P[color])
        if text:
            self.connect_note.pack(fill="x", pady=(8, 0))
        else:
            self.connect_note.pack_forget()

    def connect(self) -> None:
        code = clean_code(self.code.get())
        if len(code) != CODE_LENGTH or self.redeeming:
            return
        self.redeeming = True
        self.connect_button.state(["disabled"])
        self.connect_mark.pack(side="left")
        self.connect_mark.set("ring", "text")
        self.say("Checking the code with TradeAxis…")

        def work():
            result = self.supervisor.redeem(code)
            self.root.after(0, lambda: self.connected(*result))
        threading.Thread(target=work, daemon=True).start()

    def connected(self, accounts: list[dict], refused: list[dict], error: str) -> None:
        self.redeeming = False
        if error or not accounts:
            self.connect_mark.pack_forget()
            self.connect_mark.set("", "text")
            self.say(error or "TradeAxis connected no account with this code. " + " ".join(f"{x.get('label', '')}: {x.get('error', '')}" for x in refused), "negative")
            self.typed()
            return
        try:
            self.supervisor.adopt(accounts)
        except OSError as problem:
            self.connect_mark.pack_forget()
            self.say(f"The authorization could not be saved on this PC ({problem.strerror}). Generate a new code and try again.", "negative")
            return
        self.code.set("")
        self.connect_mark.set("check", "positive")
        names = f"{len(accounts)} account{'' if len(accounts) == 1 else 's'} authorized. Open each one in MT5, then click Sync This Account."
        self.say(names + "".join(f"\n{x.get('label', '')}: {x.get('error', '')}" for x in refused), "warn" if refused else "positive")
        self.refresh()

    # ---------- refresh ----------

    def rows(self) -> list[dict]:
        out = []
        for state in load_accounts():
            status = self.supervisor.status.get(state.key, {})
            out.append({**status, "key": state.key, "label": state.label or status.get("label", ""), "login": state.login, "server": state.server,
                        "company": state.company, "environment": state.environment, "currency": state.currency, "paused": state.paused,
                        "awaiting": state.awaiting, "accountId": state.account_id, "savedSync": float(state.extra.get("lastSuccess") or 0)})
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
        rows, now = self.rows(), time.time()
        text = summary(rows, now)
        if text != self.summary_text:
            self.summary_text = text
            if self.tray is not None:
                self.tray.title = f"{APP_NAME}: {text}"[:120]
        if self.root.state() == "withdrawn":
            return  # in the tray: nothing to draw
        self.summary.configure(text=text)
        for key in set(self.cards) - {r["key"] for r in rows}:
            self.cards.pop(key).destroy()
        for row in rows:
            if row["key"] not in self.cards:
                self.cards[row["key"]] = Card(self, row["key"])
            self.cards[row["key"]].update(row, now)
        if rows:
            self.welcome.pack_forget()
        else:
            self.welcome.pack(anchor="w", pady=8)
        for button in (*self.all_buttons, self.leave):
            button.state(["!disabled"] if rows else ["disabled"])
        if sum(r.get("status") == "ready" and not r["paused"] for r in rows) > 1:
            self.ready_button.pack(side="right", padx=(6, 0))
        else:
            self.ready_button.pack_forget()

    # ---------- actions ----------

    def disconnect(self, key: str) -> None:
        row = next((r for r in self.rows() if r["key"] == key), None)
        if row and messagebox.askyesno(APP_NAME, f"Disconnect {row['label'] or mask(row['login'])}?\n\nSynchronization stops and this PC's "
                                       "authorization for it is revoked. Every synchronized trade, journal note and snapshot stays in TradeAxis."):
            token = self.supervisor.release(key)
            self.refresh()
            self.in_background(lambda: self.supervisor.revoke(token), lambda text: self.say(text))

    def disconnect_pc(self, parent: tk.Misc) -> None:
        if messagebox.askyesno(APP_NAME, "Disconnect every account on this PC?\n\nTradeAxis revokes this PC's authorizations; every synchronized "
                               "record stays. You can connect again later with a new code.", parent=parent):
            tokens = [self.supervisor.release(state.key) for state in load_accounts()]
            self.refresh()
            self.in_background(lambda: [self.supervisor.revoke(t) for t in tokens],
                               lambda texts: self.say(next((t for t in texts if "could not" in t), "Every account on this PC is disconnected.")))

    def in_background(self, work, done) -> None:
        """Network requests never freeze the window."""
        def run():
            result = work()
            if not self.closing:
                self.root.after(0, lambda: done(result))
        threading.Thread(target=run, daemon=True).start()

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
            pystray.MenuItem(lambda _i: self.summary_text[:60], None, enabled=False),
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
        self.top = dialog(app.root, "Add MT5 accounts", "860x460")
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
        self.top = dialog(app.root, "Authorize in your browser", "620x320")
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
            self.state.configure(text="The approval was not completed within 10 minutes. Close this and try again.")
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
        top = self.top = dialog(parent, "Set up another MT5 terminal", "700x520")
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
        top = self.top = dialog(app.root, "Automatic screenshots", "620x430")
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
        top = self.top = dialog(app.root, "Settings", "580x520")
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
        look = ttk.Frame(frame)
        look.pack(anchor="w", pady=(12, 0))
        ttk.Label(look, text="Appearance").pack(side="left", padx=(0, 10))
        self.theme = tk.StringVar(value=s.theme)
        ttk.Radiobutton(look, text="Dark", value="dark", variable=self.theme).pack(side="left", padx=(0, 10))
        ttk.Radiobutton(look, text="Light", value="light", variable=self.theme).pack(side="left")
        ttk.Label(frame, style="Muted.TLabel", wraplength=500, justify="left", text=(
            "Automatic screenshots are set in TradeAxis only: account page > Connection.")).pack(anchor="w", pady=(12, 0))
        ttk.Label(frame, style="Muted.TLabel", text=f"Data folder: {home()}").pack(anchor="w", pady=(12, 0))
        bar = ttk.Frame(frame)
        bar.pack(fill="x", side="bottom")
        ttk.Button(bar, text="Disconnect This PC", command=lambda: self.app.disconnect_pc(self.top)).pack(side="left")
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
                                positions_seconds=int(self.pos.get()), account_seconds=int(self.acc.get()), low_resource=self.low.get(), theme=self.theme.get()).bounded()
        except (tk.TclError, ValueError):
            messagebox.showerror(APP_NAME, "Enter whole seconds.", parent=self.top)
            return
        try:
            set_autostart(settings.start_with_windows)
        except OSError as error:
            messagebox.showerror(APP_NAME, f"Windows refused the startup setting ({error.strerror}).", parent=self.top)
            return
        save_settings(settings)
        changed = settings.theme != self.app.settings.theme
        self.app.settings = settings
        self.app.supervisor.apply_settings(settings)
        self.top.destroy()
        if changed:
            self.app.build()
            self.app.refresh()


class HelpDialog:
    TEXT = (
        ("Connection code", "Made in TradeAxis under Accounts > Connect MT5 for the accounts you select there. It works once, for 10 minutes. "
         "Each account it names stays authorized on this PC until you disconnect it, so routine synchronization needs no new code."),
        ("Ready to sync / Sync This Account", "The account is open in MT5 now. Its first synchronization starts when you click; after that it goes on by itself."),
        ("Waiting for MT5", "The account is not open in any MT5 terminal on this PC. TradeAxis keeps its last synchronized data. Sign in to it in MT5; the "
         "connector notices it and never switches accounts itself."),
        ("Offline or Stale", "MT5 was closed, or TradeAxis has not confirmed a synchronization for some minutes. Nothing is lost: everything missed is sent later."),
        ("Sync failed", "The account's card explains why, for example a server or currency changed in TradeAxis. Correct it, then click Sync Now."),
        ("Not authorized", "The account was disconnected in TradeAxis, or its authorization ended after 90 days without use. Enter a new code."),
        ("Several accounts at once", "One MT5 terminal is signed in to one account at a time. For more at the same time, use Other ways to connect > Set up "
         "another MT5 terminal; every running terminal is synchronized on its own."),
        ("Safety", "Reporting-only: no trading, no passwords, no account switching. You may also tick MT5 > Tools > Options > Expert Advisors > "
         "'Disable automatic trading via external Python API'; the connector keeps working."),
    )

    def __init__(self, parent: tk.Misc):
        top = dialog(parent, "Help and troubleshooting", "660x620")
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
