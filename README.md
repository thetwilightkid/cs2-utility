# CS2 utility lineups

Site: https://thetwilightkid.github.io/cs2-utility/

Pick a map, tap where the grenade should land, see where to stand, where to aim and what to press.

## Let Claude do it

Open this folder in the Code tab of the Claude desktop app and say "new clips". `CLAUDE.md` tells it what to do.
While recording, type the throw in game chat (`w jump rmb`) so that it can be read from the clip.

## Add a lineup from a recording yourself

One-time setup on Windows: `winget install Python.Python.3.12`, `winget install Gyan.FFmpeg`, then `pip install numpy`.

```
python tools/lineup.py add clip.mp4 --push
```

It asks for map, landing spot, position and throw. It then finds the aim and the result by itself, crops the aim, compresses the clip and uploads.

| Task | Command |
|---|---|
| Process every new recording | `python tools/lineup.py watch "C:\Videos\Counter-strike 2" --push` |
| No questions, all in the file name | `add "ancient smoke Donut, main, jump.mp4"` |
| Put a clip on a lineup already on the site | `add clip.mp4 --attach ancient-smoke-donut` |
| Save the position too | `add clip.mp4 --pos "setpos ...;setang ..."` (paste of `getpos`) |
| Wrong moment picked | `--aim-at 2.5 --stand-at 0.2 --land-at 8` (seconds) |
| Add text | `--stand-text "..." --aim-text "..." --note-text "..."` |
| Import from the game | `import my_ancient.txt` |
| See ids, delete | `list ancient`, `remove ID` |

Throw words: `lmb`, `rmb`, `lmb rmb`, `jump`, `w`, `step`, `run`, `crouch`, `crouchaim` (crouch only to aim).

### How to record

1. Look at the standing spot from a step away and hold still.
2. Step in, aim, hold still for a full second before pulling the pin.
3. Throw, then teleport to a view of the landing spot.
4. Wait until the smoke is fully open. The last frame becomes the result picture.

## Files

- `data/lineups.json`: all lineups. Written by the tool, safe to edit by hand.
- `data/maps.json`: maps, radar calibration and the "learn these first" lists.
- `media/`: pictures and clips. `cfg/practice.cfg`: practice server.

Preview on your computer: `python -m http.server`, then open http://localhost:8000

## Credits

Text-only lineups marked "Community guide" come from [CS2-annotations](https://github.com/ReneRebsdorf/CS2-annotations) (MIT, see `data/COMMUNITY-LINEUPS-LICENSE.txt`). Radars, map icons and calibration are Valve's, taken from [cs2-map-icons](https://github.com/MurkyYT/cs2-map-icons).
