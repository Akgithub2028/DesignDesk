"""Native DesignDesk launcher for Python with Tk."""
import hashlib
import json
import os
from pathlib import Path
import queue
import re
import subprocess
import tempfile
import threading
import tkinter as tk
from tkinter import filedialog, simpledialog, ttk
from urllib.parse import parse_qs, urlsplit
import webbrowser


CLI = Path(__file__).resolve().parents[2] / "dist" / "src" / "cli.js"
ID = r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
MAX_TABS = 12


class CliFailure(Exception):
    def __init__(self, result):
        try:
            error = json.loads(result.stderr.strip().splitlines()[-1])
        except (IndexError, ValueError):
            error = {}
        self.code = error.get("code")
        super().__init__(error.get("message", "DesignDesk CLI could not complete the request."))


def environment(origin):
    return {**os.environ, "DESIGNDESK_URL": origin}


def cli(origin, *arguments):
    if not CLI.is_file():
        raise RuntimeError("Build DesignDesk with npm run build before starting the desktop client.")
    result = subprocess.run(["node", str(CLI), *arguments], env=environment(origin),
                            text=True, capture_output=True, timeout=15, check=False)
    if result.returncode:
        raise CliFailure(result)
    return json.loads(result.stdout)


def tab_target(url, origin):
    target = urlsplit(url)
    base = urlsplit(origin)
    match = re.fullmatch("/canvas/(" + ID + ")", target.path)
    frame = parse_qs(target.query).get("frame", [None])[0]
    if ((target.scheme, target.netloc) != (base.scheme, base.netloc) or target.username is not None
            or not match or (frame is not None and not re.fullmatch(ID, frame))):
        raise ValueError("Choose a canvas or frame link from the current DesignDesk instance.")
    return match[1], frame


def state_path(origin, account):
    configured = Path(os.environ.get("XDG_CONFIG_HOME", ""))
    base = configured if configured.is_absolute() else Path.home() / ".config"
    digest = hashlib.sha256((origin + "\n" + account).encode()).hexdigest()
    return base / "designdesk" / "desktop" / (digest + ".json")


def read_tabs(path, origin):
    try:
        with path.open("r", encoding="utf-8") as stream:
            tabs = json.loads(stream.read(32769))
    except FileNotFoundError:
        return []
    if not isinstance(tabs, list) or len(tabs) > MAX_TABS:
        raise ValueError("The saved desktop tabs are invalid.")
    for tab in tabs:
        if not isinstance(tab, dict) or not isinstance(tab.get("name"), str) or not isinstance(tab.get("url"), str):
            raise ValueError("The saved desktop tabs are invalid.")
        tab_target(tab["url"], origin)
    return tabs


def save_tabs(path, tabs):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(tabs, stream, ensure_ascii=False)
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


class Desktop:
    def __init__(self, root):
        self.root = root
        self.events = queue.SimpleQueue()
        self.busy = False
        self.login_process = None
        self.account = None
        self.connected_origin = None
        self.tabs = []
        self.origin = tk.StringVar(value=os.environ.get("DESIGNDESK_URL", "http://localhost:3000"))
        self.approval = tk.StringVar()
        self.status = tk.StringVar(value="Connect to your DesignDesk instance.")
        self.scope_label = tk.StringVar()
        root.title("DesignDesk")
        root.geometry("760x430")
        root.minsize(720, 350)
        root.protocol("WM_DELETE_WINDOW", self.close)
        panel = ttk.Frame(root, padding=20)
        panel.pack(fill="both", expand=True)
        ttk.Label(panel, text="DesignDesk", font=("TkDefaultFont", 22, "bold")).pack(anchor="w")
        connection = ttk.Frame(panel, padding=(0, 12))
        connection.pack(fill="x")
        ttk.Label(connection, text="Instance").pack(side="left")
        self.address = ttk.Entry(connection, textvariable=self.origin)
        self.address.pack(side="left", fill="x", expand=True, padx=8)
        ttk.Button(connection, text="Resume", command=self.connect).pack(side="left")
        ttk.Button(connection, text="Sign in", command=self.sign_in).pack(side="left")
        ttk.Button(connection, text="Sign out", command=self.sign_out).pack(side="left")
        self.status_bar = ttk.Label(panel, textvariable=self.status, wraplength=540)
        self.status_bar.pack(anchor="w")
        approval = ttk.Frame(panel)
        self.approval_bar = approval
        ttk.Label(approval, text="Device code").pack(side="left")
        ttk.Entry(approval, textvariable=self.approval, width=16, state="readonly").pack(side="left", padx=8)
        ttk.Button(approval, text="Open approval page", command=self.open_approval).pack(side="left")
        ttk.Button(approval, text="Cancel", command=self.cancel_login).pack(side="left")
        ttk.Label(panel, textvariable=self.scope_label).pack(anchor="w", pady=(8, 0))
        self.notebook = ttk.Notebook(panel)
        self.notebook.pack(fill="both", expand=True, pady=(8, 0))
        actions = ttk.Frame(panel, padding=(0, 8))
        actions.pack(fill="x")
        for label, command in (
            ("Add canvas tab", self.add_tab), ("Open in browser", self.open_tab),
            ("Save frame preview", self.save_preview), ("Move left", lambda: self.move(-1)),
            ("Move right", lambda: self.move(1)), ("Close tab", self.remove_tab),
        ):
            ttk.Button(actions, text=label, command=command).pack(side="left", padx=(0, 5))
        root.after(40, self.process_events)

    def process_events(self):
        while not self.events.empty():
            self.events.get()()
        self.root.after(40, self.process_events)

    def run(self, work, done):
        if self.busy:
            return
        self.busy = True
        self.status.set("Working…")

        def finish(result, failure):
            self.busy = False
            try:
                if failure:
                    raise failure
                self.status.set("")
                done(result)
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, CliFailure) as error:
                if isinstance(error, CliFailure) and error.code == "NATIVE_SESSION_REQUIRED":
                    self.disconnect()
                self.status.set(str(error))

        def execute():
            try:
                result = work()
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, CliFailure) as error:
                self.events.put(lambda failure=error: finish(None, failure))
            else:
                self.events.put(lambda: finish(result, None))

        threading.Thread(target=execute, daemon=True).start()

    def connect(self):
        origin = self.origin.get().strip()
        self.run(lambda: self.load_account(origin), self.connected)

    def load_account(self, origin):
        session = cli(origin, "session")
        origin = session["origin"]
        account = session["account"]
        tabs = []
        for tab in read_tabs(state_path(origin, account["id"]), origin):
            try:
                resolved = cli(origin, "resolve-link", "--url", tab["url"], "--account", account["id"])
                tabs.append({**tab, "url": resolved["destination"]})
            except CliFailure as error:
                if error.code not in ("NOT_FOUND", "FRAME_UNAVAILABLE"):
                    raise
        return origin, account, tabs

    def connected(self, result):
        self.connected_origin, self.account, self.tabs = result
        self.origin.set(self.connected_origin)
        self.address.state(["readonly"])
        self.scope_label.set("Signed in as " + self.account["name"])
        self.render()

    def disconnect(self):
        self.connected_origin = self.account = None
        self.address.state(["!readonly"])
        self.scope_label.set("")
        self.tabs = []
        self.render()

    def sign_in(self):
        if self.busy or self.account:
            return
        origin = self.origin.get().strip()

        def work():
            if not CLI.is_file():
                raise RuntimeError("Build DesignDesk before signing in.")
            with subprocess.Popen(["node", str(CLI), "login"], env=environment(origin),
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as process:
                self.login_process = process
                try:
                    initial = process.stderr.readline()
                    data = json.loads(initial)
                    code = data.get("code", "")
                    verification = data.get("verificationUri", "")
                    if re.fullmatch(r"[A-F0-9]{10}", code) and verification.endswith("/native/signin"):
                        self.events.put(lambda: self.show_approval(code, verification))
                    else:
                        raise CliFailure(subprocess.CompletedProcess([], 1, "", initial))
                    _, errors = process.communicate(timeout=305)
                    if process.returncode:
                        if process.returncode < 0:
                            raise RuntimeError("Sign-in canceled.")
                        raise CliFailure(subprocess.CompletedProcess([], process.returncode, "", errors))
                finally:
                    self.login_process = None
                    if process.poll() is None:
                        process.kill()
                    self.events.put(self.approval_bar.pack_forget)
            return self.load_account(origin)

        self.run(work, self.connected)

    def show_approval(self, code, verification):
        self.approval_url = verification
        self.approval.set(code)
        self.approval_bar.pack(anchor="w", after=self.status_bar)
        self.status.set("Enter the code in your browser and approve this device.")

    def open_approval(self):
        webbrowser.open(self.approval_url)

    def cancel_login(self):
        if self.login_process is not None and self.login_process.poll() is None:
            self.login_process.terminate()

    def close(self):
        self.cancel_login()
        self.root.destroy()

    def sign_out(self):
        if not self.account:
            return
        origin = self.connected_origin
        account = self.account["id"]
        path = state_path(origin, account)

        def work():
            cli(origin, "logout", "--account", account)
            path.unlink(missing_ok=True)

        self.run(work, lambda _: self.disconnect())

    def render(self, index=0):
        for tab in self.notebook.tabs():
            self.root.nametowidget(tab).destroy()
        for tab in self.tabs:
            panel = ttk.Frame(self.notebook, padding=14)
            ttk.Label(panel, text=tab["url"], wraplength=620).pack(anchor="w")
            self.notebook.add(panel, text=tab["name"])
        if self.tabs:
            self.notebook.select(min(index, len(self.tabs) - 1))

    def selected(self):
        return self.notebook.index("current") if self.tabs else None

    def change_tabs(self, tabs, index=0):
        try:
            save_tabs(state_path(self.connected_origin, self.account["id"]), tabs)
        except OSError as error:
            self.status.set(str(error))
            return
        self.tabs = tabs
        self.render(index)

    def add_tab(self):
        if self.busy or not self.account:
            return
        if len(self.tabs) >= MAX_TABS:
            self.status.set("Close a tab before adding another.")
            return
        link = simpledialog.askstring("Add canvas tab", "Canvas or frame URL", parent=self.root)
        if not link:
            return
        name = simpledialog.askstring("Tab name", "Name", parent=self.root)
        if not name or not name.strip():
            return
        origin = self.connected_origin
        account = self.account["id"]

        def work():
            return cli(origin, "resolve-link", "--url", link.strip(), "--account", account)["destination"]

        def add(destination):
            if destination in [tab["url"] for tab in self.tabs]:
                self.render(next(i for i, tab in enumerate(self.tabs) if tab["url"] == destination))
            else:
                self.change_tabs([*self.tabs, {"name": name.strip()[:45], "url": destination}], len(self.tabs))

        self.run(work, add)

    def open_tab(self):
        index = self.selected()
        if index is None:
            return
        origin = self.connected_origin
        account = self.account["id"]
        link = self.tabs[index]["url"]
        self.run(lambda: cli(origin, "resolve-link", "--url", link, "--account", account),
                 lambda result: webbrowser.open(result["destination"]))

    def save_preview(self):
        index = self.selected()
        if self.busy or index is None:
            return
        origin = self.connected_origin
        account = self.account["id"]
        canvas, frame = tab_target(self.tabs[index]["url"], origin)
        if frame is None:
            self.status.set("Add a frame link to save a frame preview.")
            return
        file = filedialog.asksaveasfilename(parent=self.root, defaultextension=".html", filetypes=[("HTML", "*.html")])
        if file:
            self.run(lambda: cli(origin, "editor-preview", "--canvas", canvas, "--frame", frame, "--file", file,
                                 "--account", account),
                     lambda result: self.status.set("Saved frame revision " + str(result["revision"]) + "."))

    def move(self, offset):
        index = self.selected()
        if self.busy or index is None or not 0 <= index + offset < len(self.tabs):
            return
        tabs = self.tabs.copy()
        tabs[index + offset], tabs[index] = tabs[index], tabs[index + offset]
        self.change_tabs(tabs, index + offset)

    def remove_tab(self):
        index = self.selected()
        if not self.busy and index is not None:
            self.change_tabs(self.tabs[:index] + self.tabs[index + 1:], index)


if __name__ == "__main__":
    window = tk.Tk()
    Desktop(window)
    window.mainloop()
