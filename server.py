#!/usr/bin/python3
"""Omarchy Command Center: live system state for one local page. Standard library only.

Listens on 127.0.0.1 only. Sampling runs only while a page is open.
"""
import collections, glob, json, mimetypes, os, re, shutil, subprocess, threading, time, tomllib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(os.environ.get("PORT", 8765))
HOSTS = {f"{h}:{PORT}" for h in ("command.localhost", "localhost", "127.0.0.1")}
HERE = Path(__file__).resolve().parent
CURRENT = Path.home() / ".local/state/omarchy/current"
NOTES = Path.home() / ".local/state/omarchy-command-center/crash-notes.json"
ICON = HERE / "icon.png"
TICK = 1.0


def read(path, default=""):
    try:
        return Path(path).read_text(errors="replace").strip()
    except OSError:
        return default


def num(path):
    try:
        return float(read(path))
    except ValueError:
        return None


def run(*cmd, timeout=15):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


# --- sensors: found once, read every tick -----------------------------------
def find_sensors():
    found = {}
    for h in sorted(glob.glob("/sys/class/hwmon/hwmon*")):
        name = read(f"{h}/name")
        for t in sorted(glob.glob(f"{h}/temp*_input")):
            found.setdefault((name, read(t.replace("_input", "_label"))), t)
        for f in sorted(glob.glob(f"{h}/fan*_input")):
            found.setdefault(("fan", ""), f)
    for z in sorted(glob.glob("/sys/class/thermal/thermal_zone*")):
        found.setdefault(("zone", read(f"{z}/type")), f"{z}/temp")

    def pick(*tests):
        for test in tests:
            for key, path in found.items():
                if test(*key):
                    return path

    return {
        "cpu": pick(lambda n, l: n == "coretemp" and l.startswith("Package"),
                    lambda n, l: n in ("k10temp", "zenpower"),
                    lambda n, l: n == "zone" and l == "x86_pkg_temp"),
        "gpu": pick(lambda n, l: n in ("amdgpu", "nouveau", "xe")),
        "mem": pick(lambda n, l: n in ("spd5118", "jc42"), lambda n, l: n == "zone" and l == "TMEM"),
        "board": pick(lambda n, l: n.startswith("pch_"), lambda n, l: n.startswith(("nct", "it8", "asus")),
                      lambda n, l: n == "acpitz"),
        "disk": pick(lambda n, l: n in ("nvme", "drivetemp"), lambda n, l: n == "zone" and l == "NGFF"),
        "wifi": pick(lambda n, l: n.startswith(("iwlwifi", "ath", "mt7"))),
        "fan": found.get(("fan", "")),
    }


SENSORS = find_sensors()
NVIDIA = shutil.which("nvidia-smi")
AMD_BUSY = next(iter(glob.glob("/sys/class/drm/card*/device/gpu_busy_percent")), None)
RC6 = next(iter(glob.glob("/sys/class/drm/card*/gt/gt0/rc6_residency_ms")), None)


def temp(which):
    v = num(SENSORS[which]) if SENSORS[which] else None
    return round(v / 1000, 1) if v is not None and v > 0 else None


def cpu_times():
    out = []
    for line in read("/proc/stat").splitlines():
        if not line.startswith("cpu"):
            break
        v = [int(x) for x in line.split()[1:9]]
        out.append((sum(v), v[3] + v[4]))
    return out


def gpu_engines():
    """Busy nanoseconds per engine from DRM fdinfo, counted once per client."""
    clients = {}
    for p in filter(str.isdigit, os.listdir("/proc")):
        try:
            for fd in os.listdir(f"/proc/{p}/fd"):
                try:
                    if not os.readlink(f"/proc/{p}/fd/{fd}").startswith("/dev/dri"):
                        continue
                    t = Path(f"/proc/{p}/fdinfo/{fd}").read_text()
                except OSError:
                    continue
                cid = re.search(r"drm-client-id:\s*(\d+)", t)
                if cid:
                    clients[cid[1]] = {k: int(v) for k, v in re.findall(r"drm-engine-([a-z-]+):\s*(\d+) ns", t)}
        except OSError:
            continue
    return clients


def disk_bytes():
    r = w = 0
    for line in read("/proc/diskstats").splitlines():
        f = line.split()
        if re.fullmatch(r"sd[a-z]+|nvme\d+n\d+|vd[a-z]+|mmcblk\d+", f[2]):
            r += int(f[5]) * 512
            w += int(f[9]) * 512
    return r, w


def default_iface():
    for line in read("/proc/net/route").splitlines()[1:]:
        f = line.split()
        if f[1] == "00000000":
            return f[0]


def net_bytes(iface):
    base = f"/sys/class/net/{iface}/statistics"
    return int(num(f"{base}/rx_bytes") or 0), int(num(f"{base}/tx_bytes") or 0)


def proc_table():
    page, out = os.sysconf("SC_PAGE_SIZE"), {}
    for p in filter(str.isdigit, os.listdir("/proc")):
        s = read(f"/proc/{p}/stat")
        if s:
            name, rest = s[s.index("(") + 1:s.rindex(")")], s[s.rindex(")") + 2:].split()
            out[p] = (name, int(rest[11]) + int(rest[12]), int(rest[21]) * page)
    return out


def battery():
    for b in sorted(glob.glob("/sys/class/power_supply/BAT*")):
        g = lambda k: num(f"{b}/{k}") or 0
        full = g("charge_full") or g("energy_full")
        design = g("charge_full_design") or g("energy_full_design")
        watts = g("power_now") / 1e6 or g("voltage_now") * g("current_now") / 1e12
        return {"pct": g("capacity"), "status": read(f"{b}/status"), "watts": round(abs(watts), 1),
                "health": round(100 * full / design) if design else None}


def theme():
    try:
        colors = tomllib.loads(read(CURRENT / "theme/colors.toml"))
    except tomllib.TOMLDecodeError:
        colors = {}
    colors = {k: v for k, v in colors.items() if isinstance(v, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", v) or k == "mode"}
    slug = read(CURRENT / "theme.name")
    bg = os.path.realpath(CURRENT / "background")
    return {"slug": slug, "name": slug.replace("-", " ").title(), "colors": colors,
            "wallpaper": os.path.basename(bg), "wall_id": str(int(os.path.getmtime(bg))) if os.path.exists(bg) else ""}


# --- slow facts, refreshed in the background --------------------------------
SIGNALS = {
    4: ("SIGILL", "Hit an illegal instruction. In browsers this is usually a deliberate abort after an internal check failed, not a CPU fault."),
    5: ("SIGTRAP", "Stopped itself on a trap instruction, usually a failed internal check."),
    6: ("SIGABRT", "Aborted itself, usually after a failed assertion or an error it could not handle."),
    7: ("SIGBUS", "Touched memory that could not be backed, such as a truncated mapped file or a full disk."),
    8: ("SIGFPE", "Attempted an impossible calculation, such as dividing by zero."),
    11: ("SIGSEGV", "Read or wrote memory it was not allowed to use, usually a bug in the program or a plugin."),
}


def load_notes():
    try:
        return json.loads(NOTES.read_text())
    except (OSError, ValueError):
        return {}


def crashes():
    try:
        rows = json.loads(run("coredumpctl", "list", "-r", "-n", "300", "--json=short", "--no-pager") or "[]")
    except ValueError:
        return None
    rows.sort(key=lambda r: -r["time"])
    notes, out = load_notes(), []
    for r in rows:
        sig, why = SIGNALS.get(r["sig"], (f"Signal {r['sig']}", "Ended by a signal this page has no explanation for."))
        key = f"{r['pid']}-{r['time']}"
        exe = r.get("exe") or "unknown"
        out.append({"key": key, "pid": r["pid"], "time": r["time"] / 1e6, "name": os.path.basename(exe), "exe": exe,
                    "sig": r["sig"], "signal": sig, "cause": notes.get(key) or why, "diagnosed": key in notes})
    week = [c for c in out if c["time"] > time.time() - 7 * 86400]
    return {"last": out[0] if out else None, "recent": out[1:6], "week_total": len(week),
            "week": collections.Counter(c["name"] for c in week).most_common(5)}


def cpu_name():
    m = re.search(r"model name\s*:\s*(.+)", read("/proc/cpuinfo"))
    return re.sub(r"\((R|TM)\)|CPU|@.*", "", m[1]).replace("  ", " ").strip() if m else "CPU"


def gpu_name():
    if NVIDIA:
        n = run(NVIDIA, "--query-gpu=name", "--format=csv,noheader").splitlines()
        if n:
            return n[0]
    for line in run("lspci").splitlines():
        if re.search(r"VGA|3D|Display", line):
            m = re.findall(r"\[([^\]]+)\]", line)
            return m[-1] if m else line.split(": ", 1)[-1][:40]
    return "GPU"


def slow_facts():
    dmi = "/sys/class/dmi/id/"
    pend = run("pacman", "-Qu")
    db = max((os.path.getmtime(f) for f in glob.glob("/var/lib/pacman/sync/core.db")), default=0)
    return {
        "host": os.uname().nodename, "kernel": os.uname().release,
        "omarchy": run("omarchy", "version"), "font": run("omarchy", "font", "current"),
        "machine": f"{read(dmi + 'sys_vendor')} {read(dmi + 'product_name')}".strip(),
        "board": read(dmi + "board_name"), "bios": read(dmi + "bios_version"),
        "cpu_name": cpu_name(), "gpu_name": gpu_name(),
        "packages": len(glob.glob("/var/lib/pacman/local/*/")),
        "pending": len(pend.splitlines()), "pending_checked": db,
        "themes": run("omarchy", "theme", "list").splitlines(),
        "crash": crashes(),
    }


class Hub:
    def __init__(self):
        self.cond = threading.Condition()
        self.clients = 0
        self.state, self.seq = {}, 0
        self.slow, self.refresh = {}, threading.Event()
        self.history = collections.deque(maxlen=300)
        threading.Thread(target=self.guard, args=(self.fast_loop,), daemon=True).start()
        threading.Thread(target=self.guard, args=(self.slow_loop,), daemon=True).start()

    def guard(self, loop):
        while True:
            try:
                loop()
            except Exception as e:
                print(f"{loop.__name__}: {e!r}", flush=True)
                time.sleep(2)

    def wait_for_client(self):
        with self.cond:
            self.cond.wait_for(lambda: self.clients > 0)

    def slow_loop(self):
        while True:
            self.wait_for_client()
            self.slow = slow_facts()
            self.refresh.clear()
            self.refresh.wait(30)

    def fast_loop(self):
        prev, ticks, gpu, procs, top = None, 0, None, None, []
        eng_t = proc_t = 0
        ncpu, hz = os.cpu_count(), os.sysconf("SC_CLK_TCK")
        while True:
            if self.clients == 0:
                self.wait_for_client()
                prev = gpu = procs = None
                self.history.clear()
            now, iface = time.monotonic(), default_iface()
            cur = (now, cpu_times(), disk_bytes(), net_bytes(iface) if iface else (0, 0), iface)
            if prev is None:
                prev, gpu, eng_t, procs, proc_t = cur, gpu_engines(), now, proc_table(), now
                gpu_pct = None
                time.sleep(0.5)
                continue
            dt = now - prev[0]
            use = [round(100 * (1 - (b[1] - a[1]) / max(1, b[0] - a[0])), 1) for a, b in zip(prev[1], cur[1])]
            rate = lambda i: [max(0, round((b - a) / dt)) for a, b in zip(prev[i], cur[i])]
            disk, net = rate(2), rate(3) if prev[4] == iface else [0, 0]
            prev = cur

            gpu_temp, shared = temp("gpu"), False
            if NVIDIA:
                f = run(NVIDIA, "--query-gpu=utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits", timeout=3).split(",")
                if len(f) == 2:
                    gpu_pct, gpu_temp = float(f[0]), float(f[1])
            elif AMD_BUSY:
                gpu_pct = num(AMD_BUSY)
            elif RC6 and now - eng_t >= 1.8:
                e2, span = gpu_engines(), (now - eng_t) * 1e9
                busy = collections.Counter()
                for c, eng in e2.items():
                    for k, v in eng.items():
                        busy[k] += max(0, v - gpu[c].get(k, 0)) if c in gpu else 0
                gpu_pct = round(min(100, 100 * max(busy.values(), default=0) / span), 1)
                gpu, eng_t = e2, now
            if gpu_temp is None and RC6:
                gpu_temp, shared = temp("cpu"), True

            if now - proc_t >= 2.8:
                p2, agg = proc_table(), {}
                for p, (name, t, rss) in p2.items():
                    a = agg.setdefault(name, [0, 0, 0])
                    a[0] += max(0, t - procs[p][1]) if p in procs and procs[p][0] == name else 0
                    a[1] += rss
                    a[2] += 1
                span = (now - proc_t) * hz * ncpu
                rows = [{"name": n, "cpu": round(100 * a[0] / span, 1), "mem": a[1], "n": a[2]} for n, a in agg.items()]
                top = sorted(rows, key=lambda r: (-r["cpu"], -r["mem"]))[:8]
                procs, proc_t = p2, now

            mi = {k: int(v) * 1024 for k, v in re.findall(r"^(\w+):\s+(\d+) kB", read("/proc/meminfo"), re.M)}
            fs = os.statvfs("/")
            fast = {
                "t": time.time(),
                "cpu": {"pct": use[0], "threads": use[1:], "temp": temp("cpu"), "load": os.getloadavg(),
                        "mhz": round(max((num(f) or 0 for f in glob.glob("/sys/devices/system/cpu/cpu*/cpufreq/scaling_cur_freq")), default=0) / 1000)},
                "gpu": {"pct": gpu_pct, "temp": gpu_temp, "shared": shared},
                "mem": {"used": mi["MemTotal"] - mi["MemAvailable"], "total": mi["MemTotal"], "temp": temp("mem"),
                        "swap": mi["SwapTotal"] - mi["SwapFree"], "swap_total": mi["SwapTotal"]},
                "board": {"temp": temp("board"), "io": sum(disk) + sum(net)},
                "disk": {"read": disk[0], "write": disk[1], "temp": temp("disk"),
                         "used": (fs.f_blocks - fs.f_bfree) * fs.f_frsize, "total": fs.f_blocks * fs.f_frsize},
                "net": {"down": net[0], "up": net[1], "iface": iface, "temp": temp("wifi")},
                "fan": num(SENSORS["fan"]) if SENSORS["fan"] else None,
                "battery": battery(), "uptime": float(read("/proc/uptime").split()[0]), "top": top,
            }
            mem_pct = round(100 * fast["mem"]["used"] / fast["mem"]["total"], 1)
            self.history.append([round(fast["t"]), use[0], gpu_pct, mem_pct, fast["cpu"]["temp"], fast["mem"]["temp"], fast["board"]["temp"]])
            with self.cond:
                self.state = {"fast": fast, "slow": self.slow, "theme": theme()}
                self.seq += 1
                self.cond.notify_all()
            ticks += 1
            time.sleep(max(0.1, TICK - (time.monotonic() - now)))


HUB = Hub()


# --- actions: a fixed list, never a command from the page -------------------
def spawn(*cmd):
    subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


ACTIONS = {
    "update": lambda b: spawn("omarchy", "launch", "floating", "terminal", "with", "presentation", "omarchy update"),
    "btop": lambda b: spawn("omarchy", "launch", "or", "focus", "tui", "btop"),
    "screenshot": lambda b: spawn("omarchy", "capture", "screenshot"),
    "nightlight": lambda b: spawn("omarchy", "toggle", "nightlight"),
    "lock": lambda b: spawn("omarchy", "system", "lock"),
    "wallpaper": lambda b: spawn("omarchy", "theme", "bg", "next"),
}


def act_theme(b):
    if b.get("name") not in HUB.slow.get("themes", []):
        raise ValueError("That theme is not installed.")
    spawn("omarchy", "theme", "set", b["name"])


def last_crash():
    last = (HUB.slow.get("crash") or {}).get("last")
    if not last:
        raise ValueError("There is no crash on record.")
    return last


def act_diagnose(b):
    c = last_crash()
    spawn("omarchy", "agent", "crash", str(c["pid"]), c["name"], c["exe"], c["signal"])


def act_note(b):
    c, text = last_crash(), str(b.get("text", "")).strip()[:600]
    if b.get("key") != c["key"]:
        raise ValueError("A newer crash has been recorded. Check it and try again.")
    notes = load_notes()
    notes.pop(c["key"], None)
    if text:
        notes[c["key"]] = text
    NOTES.parent.mkdir(parents=True, exist_ok=True)
    tmp = NOTES.with_suffix(".tmp")
    tmp.write_text(json.dumps(notes, indent=2) + "\n")
    tmp.replace(NOTES)
    HUB.refresh.set()


ACTIONS |= {"theme": act_theme, "diagnose": act_diagnose, "note": act_note}


class Handler(BaseHTTPRequestHandler):
    server_version = "CommandCenter"
    sys_version = ""

    def log_message(self, *a):
        pass

    def reply(self, code, body, ctype="application/json", cache="no-store"):
        body = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        for k, v in {"Content-Type": ctype, "Content-Length": len(body), "Cache-Control": cache,
                     "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
                     "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'"}.items():
            self.send_header(k, str(v))
        self.end_headers()
        self.wfile.write(body)

    def local(self):
        # Refusing unknown Host names stops other websites reaching this through DNS rebinding.
        if self.headers.get("Host") in HOSTS:
            return True
        self.reply(403, '{"error":"unknown host"}')

    def do_GET(self):
        if not self.local():
            return
        path = self.path.split("?")[0]
        files = {"/": "index.html", "/app.js": "app.js", "/style.css": "style.css"}
        if path in files:
            f = HERE / files[path]
            self.reply(200, f.read_bytes(), (mimetypes.guess_type(f.name)[0] or "text/plain") + "; charset=utf-8")
        elif path == "/icon.png" and ICON.is_file():
            self.reply(200, ICON.read_bytes(), "image/png", "max-age=86400")
        elif path == "/wallpaper":
            bg = Path(os.path.realpath(CURRENT / "background"))
            kind = mimetypes.guess_type(bg.name)[0] or ""
            if bg.is_file() and kind.startswith("image/"):
                self.reply(200, bg.read_bytes(), kind, "max-age=86400")
            else:
                self.reply(404, "{}")
        elif path == "/events":
            self.events()
        else:
            self.reply(404, "{}")

    def events(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with HUB.cond:
            HUB.clients += 1
            HUB.cond.notify_all()
            seen, sent_history, last_slow = HUB.seq, False, None
        try:
            while True:
                with HUB.cond:
                    HUB.cond.wait_for(lambda: HUB.seq != seen, timeout=10)
                    fresh, seen, s = HUB.seq != seen, HUB.seq, HUB.state
                if not fresh:
                    self.wfile.write(b": waiting\n\n")
                else:
                    msg = {"fast": s["fast"], "theme": s["theme"]}
                    if s["slow"] and s["slow"] is not last_slow:
                        msg["slow"] = last_slow = s["slow"]
                    if not sent_history:
                        msg["history"], sent_history = list(HUB.history), True
                    self.wfile.write(f"data: {json.dumps(msg)}\n\n".encode())
                self.wfile.flush()
        except OSError:
            pass
        finally:
            with HUB.cond:
                HUB.clients -= 1

    def do_POST(self):
        if not self.local():
            return
        # Another site cannot send this header or a matching Origin.
        if self.headers.get("X-Command-Center") != "1" or self.headers.get("Origin") != f"http://{self.headers['Host']}":
            return self.reply(403, '{"error":"not allowed"}')
        try:
            size = int(self.headers.get("Content-Length") or 0)
            if size > 4096:
                return self.reply(413, '{"error":"too large"}')
            body = json.loads(self.rfile.read(size) or b"{}")
            action = ACTIONS.get(self.path.removeprefix("/do/"))
            if not action or not isinstance(body, dict):
                return self.reply(404, '{"error":"unknown action"}')
            action(body)
            self.reply(200, '{"ok":true}')
        except (ValueError, OSError) as e:
            self.reply(400, json.dumps({"error": str(e)}))


if __name__ == "__main__":
    try:
        srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError as e:
        raise SystemExit(f"Cannot listen on 127.0.0.1:{PORT}: {e.strerror}")
    srv.daemon_threads = True
    print(f"http://command.localhost:{PORT}", flush=True)
    srv.serve_forever()
