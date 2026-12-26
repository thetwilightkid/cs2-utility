#!/usr/bin/env python3
"""CS2 utility site: turn raw recordings into lineup cards.

  python tools/lineup.py add CLIP.mp4                 asks a few questions, then does the rest
  python tools/lineup.py add CLIP.mp4 --attach ID     put the clip on a lineup that is already on the site
  python tools/lineup.py add "mirage smoke Window, T spawn, jump.mp4"    everything read from the file name
  python tools/lineup.py watch FOLDER                 same, for every new recording that lands in FOLDER
  python tools/lineup.py import de_mirage.txt         import lineups saved in game with annotation_save
  python tools/lineup.py new FOLDER                   list clips that are not on the site yet
  python tools/lineup.py look CLIP.mp4                stills to identify a clip; "skip CLIP.mp4" ignores it
  python tools/lineup.py push                         commit and upload
  python tools/lineup.py list mirage                  show ids
  python tools/lineup.py remove ID

Add --push to commit and upload straight after.
Needs Python 3.8+, numpy (pip install numpy) and ffmpeg on PATH.
"""
import argparse, json, re, subprocess, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "lineups.json"
MEDIA = ROOT / "media"
STATE = ROOT / "tools" / ".state.json"
MAPS = ["ancient", "anubis", "cache", "dust2", "inferno", "mirage", "nuke", "overpass"]
TYPES = {"smoke": "smoke", "flash": "flash", "molotov": "molotov", "molly": "molotov", "molo": "molotov",
         "incendiary": "molotov", "fire": "molotov", "he": "he", "decoy": "decoy"}
FPS = 20


def die(msg):
    raise SystemExit("Error: " + msg)


def run(cmd):
    r = subprocess.run([str(c) for c in cmd], capture_output=True)
    if r.returncode:
        die(f"{cmd[0]} failed: {r.stderr.decode(errors='replace')[-500:]}")
    return r.stdout


def load():
    return json.loads(DATA.read_text(encoding="utf-8")) if DATA.exists() else []


def save(items):
    items.sort(key=lambda l: (l["map"], l["src"] != "mine", l["type"], l["to"].lower(), l["id"]))
    DATA.write_text("[\n" + ",\n".join(json.dumps(l, ensure_ascii=False) for l in items) + "\n]\n", encoding="utf-8")


def slug(*parts):
    s = "-".join(p for p in parts if p).lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:60]


def new_id(items, *parts):
    base, n = slug(*parts) or "lineup", 2
    ids = {l["id"] for l in items}
    out = base
    while out in ids:
        out, n = f"{base}-{n}", n + 1
    return out


# ---------- throw description ----------

def parse_throw(text):
    """'w jump lmb', 'crouch jump rmb', 'jump', 'run middle' ... -> dict"""
    t = " " + text.lower().replace("+", " ").replace("-", " ") + " "
    has = lambda *w: any(re.search(rf"\b{x}\b", t) for x in w)
    left, right = has("lmb", "left"), has("rmb", "right")
    btn = "LR" if has("lr", "both", "middle") or (left and right) else "R" if right else "L"
    move = "run" if has("run", "running") else "step" if has("step") else "w" if has("w", "walk") else ""
    crouch = "aim" if has("crouchaim") else "hold" if has("crouch", "ctrl", "duck") else ""
    return {"btn": btn, "move": move, "jump": bool(re.search(r"jump|\bjt\b", t)), "crouch": crouch}


# ---------- video ----------

def motion(path):
    import numpy as np
    w, h = 160, 90
    raw = run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"fps={FPS},scale={w}:{h}:flags=area,format=gray",
               "-f", "rawvideo", "-"])
    a = np.frombuffer(raw, np.uint8).reshape(-1, h, w).astype(np.int16)
    # Only the middle of the picture: radar, chat, grenade camera and hands sit outside it.
    a = a[:, 14:52, 40:150]
    return [0.0] + [float(x) for x in np.abs(np.diff(a, axis=0)).mean((1, 2))]


def find_moments(d, crouch_aim=False):
    n = len(d)
    if n < FPS:
        die("clip is shorter than one second")
    # A teleport or edit is one huge jump with calm frames on both sides. A mouse flick is spread out.
    cuts = [i for i in range(3, n - 3) if d[i] > 30 and max(d[i-2], d[i+2]) < 0.35 * d[i]]
    cut = next((i for i in reversed(cuts) if i > n * 0.3), None)
    end = cut or int(n * 0.8)
    segs, s = [], None
    for i in range(1, end + 1):
        if i < end and d[i] < 0.6:
            s = i if s is None else s
        elif s is not None:
            if i - s >= 0.25 * FPS:
                segs.append((s, i))
            s = None
    later = [g for g in segs if g[0] > 0.6 * FPS] or segs
    if not later:
        die("found no moment where the crosshair stays still. Pass --aim SECONDS")
    best = max(later, key=lambda g: g[1] - g[0])
    release = best[1]
    aim = best
    if crouch_aim:
        earlier = [g for g in later if g[1] <= best[0]]
        aim = earlier[-1] if earlier else best
    # Early in the hold: crosshair is settled and the hands are still down.
    aim_t = (aim[0] + min(3, (aim[1] - aim[0]) // 2)) / FPS
    return {"stand": 0.1, "aim": aim_t, "release": release / FPS, "cut": cut / FPS if cut else None,
            "land": (n - 5) / FPS, "length": n / FPS}


def make_media(video, lid, m, result=True):
    MEDIA.mkdir(exist_ok=True)
    # A new name each time, so that browsers never show an old cached clip.
    stem = f"{lid}-{int(time.time()) % 10**7:x}"
    big = "scale=1280:-2"
    for name, vf in (("stand", big), ("aim", "crop=iw/3:ih/3," + big), ("wide", big), ("land", big)):
        if name == "land" and not result:
            continue
        t = m["aim"] if name == "wide" else m[name]
        run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.3f}", "-i", video, "-frames:v", "1", "-vf", vf,
             "-c:v", "libwebp", "-quality", "80", MEDIA / f"{stem}-{name}.webp"])
    run(["ffmpeg", "-v", "error", "-y", "-i", video, "-an", "-vf", "fps=30,scale=-2:720", "-c:v", "libx264",
         "-preset", "slow", "-crf", "27", "-pix_fmt", "yuv420p", "-movflags", "+faststart", MEDIA / f"{stem}.mp4"])
    out = {k: f"media/{stem}-{k}.webp" for k in ("stand", "aim", "wide", "land") if k != "land" or result}
    out["clip"] = f"media/{stem}.mp4"
    return out


def trimmed(video, start, end):
    """A copy with only start..end, so that a desktop, menu or chat box around the throw never gets published."""
    out = ROOT / "tools" / ".look" / "trim.mp4"
    out.parent.mkdir(parents=True, exist_ok=True)
    run(["ffmpeg", "-v", "error", "-y", "-ss", f"{start:.3f}", "-i", video, "-t", f"{end - start:.3f}", "-an",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p", out])
    return out


def drop_media(l):
    for p in (l.get("media") or {}).values():
        (ROOT / p).unlink(missing_ok=True)


# ---------- position from the console ----------

GETPOS = re.compile(r"setpos(?:_exact)?\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*;\s*setang\s+(-?[\d.]+)\s+(-?[\d.]+)")


def parse_pos(text):
    return [([float(m[1]), float(m[2]), float(m[3])], m[0]) for m in GETPOS.finditer(text or "")]


def read_console(path):
    """getpos lines written since the last time we looked (needs the -condebug launch option)."""
    p, st = Path(path), state()
    if not p.exists():
        print(f"  note: {p} not found, no position saved")
        return []
    size, off = p.stat().st_size, st.get("offset", 0)
    with p.open("rb") as f:
        f.seek(off if off <= size else 0)
        found = parse_pos(f.read().decode("utf-8", "replace"))
    STATE.write_text(json.dumps({**st, "offset": size}), encoding="utf-8")
    return found


# ---------- commands ----------

CLIPS = {".mp4", ".mkv", ".mov"}


def state():
    return json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}


def clip_key(f):
    return f"{f.name}:{f.stat().st_size}"


def mark_done(f):
    st = state()
    st["done"] = sorted(set(st.get("done", [])) | {clip_key(Path(f))})
    STATE.write_text(json.dumps(st), encoding="utf-8")


def pending(folder):
    """Clips not handled yet, oldest first. Files touched in the last 10 seconds may still be recording."""
    done = set(state().get("done", []))
    fs = [f for f in Path(folder).rglob("*") if f.suffix.lower() in CLIPS]
    return sorted((f for f in fs if clip_key(f) not in done and time.time() - f.stat().st_mtime > 10),
                  key=lambda f: f.stat().st_mtime)


def look(video, out):
    """One sheet with the whole clip, plus full size stills of the start, the aim and the result."""
    video, out = Path(video), Path(out)
    video.exists() or die(f"{video} not found")
    out.mkdir(parents=True, exist_ok=True)
    d = motion(video)
    m = find_moments(d)
    step = max(0.5, m["length"] / 20)
    run(["ffmpeg", "-v", "error", "-y", "-i", video, "-vf", f"fps=1/{step:.3f},scale=640:-2,tile=4x5",
         "-frames:v", "1", out / "sheet.jpg"])
    for k in ("stand", "aim", "land"):
        run(["ffmpeg", "-v", "error", "-y", "-ss", f"{m[k]:.3f}", "-i", video, "-frames:v", "1", out / f"{k}.jpg"])
    print(f"{video.name}: {m['length']:.1f}s, aim {m['aim']:.2f}s, throw {m['release']:.2f}s, "
          f"teleport {'%.2fs' % m['cut'] if m['cut'] else 'not found'}")
    print("sheet frames are", f"{step:.2f}s apart. Files:", *(out / f"{k}.jpg" for k in ("sheet", "stand", "aim", "land")))


def ask(q, default=""):
    a = input(f"  {q}{f' [{default}]' if default else ''}: ").strip()
    return a or default


def from_name(path):
    parts = [p.strip() for p in re.split(r"[,_]", path.stem)]
    words = parts[0].split()
    if len(words) >= 3 and words[0].lower() in MAPS and words[1].lower() in TYPES:
        return {"map": words[0].lower(), "type": TYPES[words[1].lower()], "to": " ".join(words[2:]),
                "from": parts[1] if len(parts) > 1 else "", "throw": parts[2] if len(parts) > 2 else ""}
    return {}


def add(a, items):
    video = Path(a.video)
    if not video.exists():
        die(f"{video} not found")
    print(f"\n{video.name}")
    guess = from_name(video)
    target = None
    if a.attach:
        target = next((l for l in items if l["id"] == a.attach), None) or die(f"no lineup with id {a.attach}")
    else:
        g = lambda k: getattr(a, "from_" if k == "from" else k) or guess.get(k)
        typed = lambda k, q, d="": g(k) if g(k) is not None else ask(q, d)
        mp = typed("map", "map (" + " ".join(MAPS) + ")").lower().replace("de_", "")
        mp in MAPS or die(f"unknown map {mp}")
        ty = TYPES.get(typed("type", "grenade (smoke flash molotov he decoy)", "smoke").lower()) or die("unknown grenade")
        to = typed("to", "where it lands")
        fr = typed("from", "where you stand")
        th = parse_throw(typed("throw", "throw, e.g. 'jump', 'w jump rmb', 'crouch lmb', 'crouchaim jump'", "lmb"))
        side = (a.side or ("CT" if "ct" in fr.lower().split() else "T")).upper()
        target = {"id": new_id(items, mp, ty, to, "from", fr), "map": mp, "type": ty, "side": side, "to": to,
                  "from": fr, "throw": th, "stand": "", "aim": "", "note": "", "pos": None, "land": None,
                  "cmd": "", "src": "mine"}
        items.append(target)
    for k in ("stand", "aim", "note"):
        v = getattr(a, k + "_text")
        if v:
            target[k] = v
    if a.throw and a.attach:
        target["throw"] = parse_throw(a.throw)

    spots = parse_pos(a.pos) or (read_console(a.console) if a.console else [])
    if spots:
        target["pos"], target["cmd"] = spots[0]
        if len(spots) > 1:
            target["land"] = spots[-1][0]
    if not target.get("land"):
        twin = next((l for l in items if l is not target and l["map"] == target["map"] and l.get("land")
                     and l["to"].lower() == target["to"].lower()), None)
        if twin:
            target["land"] = twin["land"]

    src, start = video, 0.0
    if a.trim:
        start, end = a.trim
        0 <= start < end or die("--trim needs START END in seconds")
        src = trimmed(video, start, end)
    m = find_moments(motion(src), target["throw"]["crouch"] == "aim")
    for k in ("aim", "stand", "land"):
        v = getattr(a, k + "_at")
        if v is not None:
            m[k] = v - start          # given in seconds of the original recording
            0 <= m[k] < m["length"] or die(f"--{k}-at is outside the clip")
    print("  aim {aim:.2f}s, throw {release:.2f}s, result {land:.2f}s of {length:.1f}s".format(**m)
          + ("" if m["cut"] else "  (no teleport found: check the result picture)"))
    media = make_media(src, target["id"], m, result=target["type"] != "flash")   # a white screen says nothing
    drop_media(target)
    target["media"], target["src"] = media, "mine"
    save(items)
    mark_done(video)
    size = sum((ROOT / p).stat().st_size for p in media.values())
    print(f"  saved {target['id']}: {video.stat().st_size/1e6:.1f} MB -> {size/1e6:.1f} MB")
    return target


def parse_kv3(s):
    s = re.sub(r"<!--.*?-->", "", s.lstrip("\ufeff"), flags=re.S)
    t = re.findall(r'"(?:\\.|[^"\\])*"|[{}\[\],=]|[^\s{}\[\],="]+', s)
    i = 0

    def val():
        nonlocal i
        x = t[i]; i += 1
        if x == "{":
            d = {}
            while t[i] != "}":
                if t[i] == ",":
                    i += 1; continue
                k = t[i].strip('"'); i += 2
                d[k] = val()
            i += 1
            return d
        if x == "[":
            a = []
            while t[i] != "]":
                if t[i] == ",":
                    i += 1; continue
                a.append(val())
            i += 1
            return a
        if x[0] == '"':
            return x[1:-1]
        if x in ("true", "false"):
            return x == "true"
        try:
            return float(x)
        except ValueError:
            return x
    return val()


def text_of(node, key):
    v = (node or {}).get(key)
    v = v.get("Text", "") if isinstance(v, dict) else ""
    v = re.sub(r"\s*(\\+n)\s*", "\n", v).strip()
    return "" if v.startswith("#") else v


def import_annotations(path, src="mine"):
    d = parse_kv3(Path(path).read_text(encoding="utf-8-sig"))
    nodes = [v for k, v in d.items() if k.startswith("MapAnnotationNode") and isinstance(v, dict)]
    mp = str(d.get("MapName", Path(path).stem)).replace("de_", "")
    kinds = {"smoke": "smoke", "flash": "flash", "molotov": "molotov", "incendiary": "molotov", "fire": "molotov",
             "he": "he", "hegrenade": "he", "decoy": "decoy"}
    for n in nodes:
        if n.get("SubType") != "main" or n.get("GrenadeType") not in kinds:
            continue
        kids = {k.get("SubType"): k for k in nodes if k.get("MasterNodeId") == n.get("Id")}
        dest, aim = kids.get("destination"), kids.get("aim_target")
        title, stand, atext = text_of(n, "Title"), text_of(n, "Desc"), text_of(aim, "Desc")
        if re.match(r"setpos", stand):
            stand = ""
        if not title:        # Valve's own guides use names such as #ivy_main_title
            raw = (n.get("Title") or {}).get("Text", "")
            title = re.sub(r"_(main|title|smoke)\b|_(main|title)(?=_)", "", raw.strip("#")).replace("_", " ").strip().capitalize()
        if not title:
            continue
        first, _, rest = title.partition("\n")
        if src == "mine":
            short = re.sub(r"^(smoke|flash|molotov|molo|molly|he|decoy)\s+|\s+(smoke|flash|molotov|molo|molly)$", "", first, flags=re.I)
            first = short[:1].upper() + short[1:] or first
        words = (atext + " " + stand).lower()
        said = re.search(r"left.?click|middle|right.?click", words)
        th = {"btn": "LR" if "middle" in words else "R" if re.search(r"right.?click", words) else "L" if said else "",
              "move": "run" if re.search(r"\brun", words) else "step" if re.search(r"\bstep\b.{0,12}(jump|throw)", words)
              else "w" if re.search(r"\bw ?\+|walk", words) else "",
              "jump": bool(n.get("JumpThrow")), "crouch": "aim" if re.search(r"crouch", words) else ""}
        p = [round(x, 1) for x in n["Position"]]
        cmd = f"setpos_exact {p[0]} {p[1]} {p[2]}"
        if aim and aim.get("Angles"):
            cmd += f";setang {aim['Angles'][0]:.2f} {aim['Angles'][1]:.2f}"
        col = n.get("Color") or [255]
        yield {"map": mp, "type": kinds[n["GrenadeType"]], "side": "T" if col[0] > 200 else "CT", "to": first,
               "from": rest.replace("\n", " "), "throw": th, "stand": stand.replace("\n", " "),
               "aim": atext.replace("\n", ". ").replace("..", "."), "note": "", "pos": p,
               "land": [round(x, 1) for x in dest["Position"]] if dest else None, "cmd": cmd, "src": src}


def push(msg):
    run(["git", "-C", ROOT, "add", "data", "media"])
    if subprocess.run(["git", "-C", str(ROOT), "diff", "--cached", "--quiet"]).returncode == 0:
        return print("  nothing to upload")
    run(["git", "-C", ROOT, "commit", "-m", msg])
    run(["git", "-C", ROOT, "push"])
    print("  uploaded. GitHub Pages refreshes in a minute or so")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for name in ("add", "watch"):
        p = sub.add_parser(name)
        p.add_argument("video" if name == "add" else "folder")
        p.add_argument("--map"); p.add_argument("--type"); p.add_argument("--to")
        p.add_argument("--from", dest="from_"); p.add_argument("--throw"); p.add_argument("--side")
        p.add_argument("--attach", help="id of an existing lineup")
        p.add_argument("--stand-text"); p.add_argument("--aim-text"); p.add_argument("--note-text")
        p.add_argument("--pos", help="paste of getpos; a second one is the landing spot")
        p.add_argument("--console", help="path to console.log, to read getpos by itself")
        for k in ("stand", "aim", "land"):
            p.add_argument(f"--{k}-at", type=float, metavar="SEC", help=f"override the {k} moment")
        p.add_argument("--trim", type=float, nargs=2, metavar=("START", "END"), help="use only this part of the recording")
        p.add_argument("--push", action="store_true")
    p = sub.add_parser("new"); p.add_argument("folder")
    p = sub.add_parser("look"); p.add_argument("video"); p.add_argument("--out", default=str(ROOT / "tools" / ".look"))
    p = sub.add_parser("skip"); p.add_argument("video")
    sub.add_parser("push")
    p = sub.add_parser("import"); p.add_argument("file"); p.add_argument("--push", action="store_true")
    p = sub.add_parser("list"); p.add_argument("map", nargs="?")
    p = sub.add_parser("remove"); p.add_argument("id"); p.add_argument("--push", action="store_true")
    a = ap.parse_args()
    items = load()

    if a.cmd == "add":
        t = add(a, items)
        a.push and push(f"Add {t['id']}")
    elif a.cmd == "watch":
        folder = Path(a.folder)
        folder.is_dir() or die(f"{folder} is not a folder")
        exts = {".mp4", ".mkv", ".mov"}
        clips = lambda: {f for f in folder.rglob("*") if f.suffix.lower() in exts}
        seen = clips()
        print(f"Watching {folder}. Ctrl+C to stop.")
        while True:
            time.sleep(2)
            for f in sorted(clips() - seen):
                size = -1
                while f.stat().st_size != size:      # still being written
                    size = f.stat().st_size; time.sleep(2)
                seen.add(f)
                a.video = f
                try:
                    items = load()
                    t = add(a, items)
                    a.push and push(f"Add {t['id']}")
                except SystemExit as e:
                    print(" ", e, "- skipped")
    elif a.cmd == "new":
        Path(a.folder).is_dir() or die(f"{a.folder} is not a folder")
        print("\n".join(str(f) for f in pending(a.folder)) or "no new clips")
    elif a.cmd == "look":
        look(a.video, a.out)
    elif a.cmd == "skip":
        mark_done(a.video); print("skipped", a.video)
    elif a.cmd == "push":
        push("Update lineups")
    elif a.cmd == "import":
        have = {(l["map"], l["type"], tuple(l["pos"] or ()), l["to"]) for l in items}
        n = 0
        for l in import_annotations(a.file):
            if (l["map"], l["type"], tuple(l["pos"]), l["to"]) in have:
                continue
            l["id"] = new_id(items, l["map"], l["type"], l["to"], l["from"] and "from " + l["from"])
            items.append(l); n += 1
        save(items)
        print(f"{n} new lineups")
        a.push and push(f"Import {n} lineups")
    elif a.cmd == "list":
        for l in items:
            if not a.map or l["map"] == a.map:
                print(f"{l['id']:60} {'clip' if l.get('media') else '-'}")
    elif a.cmd == "remove":
        l = next((l for l in items if l["id"] == a.id), None) or die("no such id")
        drop_media(l); items.remove(l); save(items)
        print("removed", a.id)
        a.push and push(f"Remove {a.id}")


if __name__ == "__main__":
    for out in (sys.stdout, sys.stderr):      # Windows would garble Russian names otherwise
        out.reconfigure(encoding="utf-8", errors="replace")
    try:
        main()
    except KeyboardInterrupt:
        print()
