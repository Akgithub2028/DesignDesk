"""Exercise AC-MOB-03 on a disposable, booted Android 13+ emulator."""

from contextlib import closing
from http.cookiejar import CookieJar
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import time
import urllib.request
import uuid
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "com.designdesk.mobile"
ORIGIN = "http://10.0.2.2:3390"
HOST_URL = "http://127.0.0.1:3390"
ACTIVITY = PACKAGE + "/.MainActivity"
PERMISSION = "android.permission.POST_NOTIFICATIONS"
UI_DUMP = "/data/local/tmp/designdesk-test.xml"


def adb(*args):
    return subprocess.check_output(["adb", *args], text=True, timeout=30)


def shell(*args):
    return adb("shell", *args)


def wait_for(description, check, timeout=40):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        result = check()
        if result is not None and result is not False:
            return result
        time.sleep(0.35)
    raise AssertionError(f"Timed out waiting for {description}")


def response(path, fields=None, cookie=None, open_url=urllib.request.urlopen):
    headers = {"Origin": ORIGIN}
    data = None
    if fields is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(fields).encode()
    if cookie:
        headers["Cookie"] = cookie
    return open_url(urllib.request.Request(HOST_URL + path, data, headers), timeout=5)


def ui():
    shell("rm", "-f", UI_DUMP)
    result = shell("uiautomator", "dump", UI_DUMP)
    if UI_DUMP in result:
        return list(ET.fromstring(adb("exec-out", "cat", UI_DUMP)).iter("node"))
    return []


def foreground():
    return next((line.strip() for line in shell("dumpsys", "window").splitlines()
                 if "mCurrentFocus=" in line), "Current focus unavailable")


def launch_instance_form():
    def instance_input():
        if PACKAGE + "/" not in foreground():
            return None
        return find(lambda node: node.get("package") == PACKAGE and
                    node.get("class") == "android.widget.EditText")

    for attempt in range(2):
        shell("input", "keyevent", "KEYCODE_WAKEUP")
        shell("wm", "dismiss-keyguard")
        launch = shell("am", "start", "-W", "-S", "-a", "android.intent.action.MAIN",
                       "-c", "android.intent.category.LAUNCHER", "-n", ACTIVITY)
        if "Status: ok" not in launch:
            raise AssertionError(f"DesignDesk activity failed to start:\n{launch}")
        try:
            return wait_for("focused DesignDesk instance input", instance_input, timeout=20)
        except AssertionError:
            focus = foreground()
            print(f"DesignDesk launch attempt {attempt + 1}: {focus}", flush=True)
            if PACKAGE + "/" in focus or attempt == 1:
                dump_result = shell("uiautomator", "dump", UI_DUMP).strip()
                print(f"Activity launch:\n{launch}UI Automator: {dump_result}", flush=True)
                crash = adb("logcat", "-d", "-b", "crash", "-t", "20").strip()
                if crash:
                    print(f"Emulator crash buffer:\n{crash}", flush=True)
                raise
    raise AssertionError("DesignDesk did not launch")


def find(predicate):
    return next((node for node in ui() if predicate(node)), None)


def text_node(text):
    return lambda node: node.get("text") == text


def tap(node):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
    shell("input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))


def press(text):
    tap(wait_for(text, lambda: find(text_node(text))))


def permission_button(name):
    button = ":id/permission_" + name + "_button"
    resources = {"com.android.permissioncontroller" + button, "com.google.android.permissioncontroller" + button}
    return lambda node: node.get("resource-id") in resources


def notification_active():
    return any(line.strip().startswith("0|" + PACKAGE + "|29|")
               for line in shell("cmd", "notification", "list").splitlines())


def exercise(database):
    def registrations():
        with closing(sqlite3.connect(f"file:{database}?mode=ro", uri=True)) as db:
            return db.execute("SELECT count(*) FROM native_task_monitors WHERE task_id = ?", (task,)).fetchone()[0]

    password = "android notification fixture password"
    cookies = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookies))
    with response("/register", {"name": "Android fixture", "email": "android@example.test", "password": password},
                  open_url=opener.open) as reply:
        assert reply.status == 200
    cookie = "; ".join(f"{item.name}={item.value}" for item in cookies)
    assert cookie, "Registration did not create a browser session"
    with response("/api/v1/canvas", {"title": "Notification acceptance canvas"}, cookie) as reply:
        canvas = json.load(reply)["canvas"]
    page = canvas["pages"][0]
    tasks = "/api/v1/canvas/" + canvas["id"] + "/design-tasks"
    with response(tasks, {"action": "queue", "page": page["id"], "brief": "Notification fixture",
                          "drafts": 1, "requestId": str(uuid.uuid4())}, cookie) as reply:
        task = json.load(reply)["id"]

    apk = ROOT / "integrations/android/build/designdesk-debug.apk"
    adb("install", "-r", str(apk))
    assert shell("pm", "clear", PACKAGE).strip() == "Success"
    shell("pm", "clear-permission-flags", PACKAGE, PERMISSION, "user-set", "user-fixed")
    edit = launch_instance_form()
    tap(edit)
    shell("input", "text", ORIGIN)
    shell("input", "keyevent", "KEYCODE_BACK")
    press("Sign in to edit")

    def approval_code():
        shell("am", "start", "--activity-reorder-to-front", "-n", ACTIVITY)
        node = find(lambda item: re.fullmatch(r"[A-F0-9]{10}", item.get("text", "")))
        return node.get("text") if node is not None else None

    code = wait_for("browser approval code", approval_code)
    with response("/native/signin", {"code": code, "password": password, "access": "edit"}, cookie) as reply:
        assert reply.status == 200
    press("Notification acceptance canvas")
    press(page["title"])
    press("Design tasks")

    press("Watch task in background")
    tap(wait_for("system notification denial", lambda: find(permission_button("deny"))))
    wait_for("permission denial message", lambda: find(text_node(
        "Notification permission is required to watch a task in the background.")))
    assert registrations() == 0, "Denial registered a task monitor"
    assert not notification_active(), "Denial posted a notification"
    print("Android denied permission without registering a monitor or posting a notification", flush=True)

    press("Watch task in background")
    tap(wait_for("system notification grant", lambda: find(permission_button("allow"))))
    wait_for("a single registered task monitor", lambda: registrations() == 1)
    wait_for("ongoing notification", notification_active)
    print("Android granted permission, registered one monitor and posted its notification", flush=True)

    with response(tasks, {"action": "stop", "task": task}, cookie) as reply:
        assert reply.status == 200
    wait_for("monitor retirement and notification removal", lambda: registrations() == 0 and not notification_active())
    print("Stopping the task retired the monitor and removed the notification", flush=True)


def main():
    api = int(shell("getprop", "ro.build.version.sdk").strip())
    if api < 33 or shell("getprop", "ro.kernel.qemu").strip() != "1":
        raise RuntimeError("Use a disposable Android 13+ emulator")
    shell("wm", "size", "560x1000")
    shell("wm", "density", "140")
    shell("svc", "power", "stayon", "true")
    shell("locksettings", "set-disabled", "true")
    with tempfile.TemporaryDirectory(prefix="designdesk-android-") as temp:
        database = Path(temp) / "fixture.sqlite"
        with subprocess.Popen(
            ["node", "dist/src/legacy-index.js"], cwd=ROOT,
            env={**os.environ, "NODE_ENV": "test", "HOST": "127.0.0.1", "PORT": "3390",
                 "APP_ORIGIN": ORIGIN, "DATABASE_PATH": str(database)},
        ) as server:
            try:
                def ready():
                    if server.poll() is not None:
                        raise RuntimeError("DesignDesk fixture server exited")
                    try:
                        with response("/health/ready") as reply:
                            return json.load(reply)["storage"] == "writable"
                    except urllib.error.URLError:
                        return False

                wait_for("fixture server readiness", ready)
                exercise(database)
            finally:
                server.terminate()
                server.wait(timeout=25)


if __name__ == "__main__":
    main()
