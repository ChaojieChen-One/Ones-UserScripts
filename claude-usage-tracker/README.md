# Claude Usage Tracker

A Tampermonkey/Greasemonkey userscript that adds a small usage dashboard to **claude.ai**, docked next to the message box, for tracking your Claude usage and limits at a glance.

It reads the exact values Claude already exposes under **Settings → Usage** and re-presents them in a compact, always-visible widget. The only thing it calculates itself is the **pace forecast**, and that's labelled as an estimate.

> Unofficial. Not affiliated with Anthropic. Claude is a product of Anthropic; this is a personal browser enhancement that only reads and displays information locally.

## Features

- **Lives beside the message box** — by default the pill (session % / weekly %) sits just left of the message box. Click it to open the full card above the box; click outside or press Esc to close.
- **Or float it anywhere** — drag the pill out and it becomes the floating widget, edge-anchored and remembered. *Dock to message bar* in the menu puts it back. Pages without a message box fall back to floating.
- **Dual usage rings** — inner ring = 5-hour session, outer ring = weekly. Hover to swap the centre figure between session and weekly.
- **No-session-limit mode** — verified Ultra accounts have no 5-hour limit, so the widget shows a single weekly ring and "No 5-hour limit".
- **Reset timers** — live countdowns to the next session and weekly reset.
- **Pace forecast** — "on pace for ~80%" or "at this pace, limit in 1d 12h", based on how fast you've used the current window. A straight-line estimate, not a promise.
- **Usage by product** — this week's split across Claude Code, Chats, Cowork and Other, like Settings → Usage.
- **Per-model weekly limits** — e.g. Fable, when your plan has a separate cap for it.
- **Routines budget** — daily routine `used / limit`, when Claude reports one.
- **Usage credits** — spend `used / limit` and prepaid balance when enabled.
- **Keeps the last good numbers** if a refresh fails, with an "update failed" note instead of wiping the card.
- **Refreshes when you send a message**, plus a 2-minute check while the tab is visible.
- **Severity colour ramp** — one green → red scale drives every ring, bar, and dot.
- **Tampermonkey menu commands** — refresh, collapse, dock/reset position, hide/show.
- **Auto-updates** from the raw GitHub file.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) (Violentmonkey or Greasemonkey also work).
2. Click to install: **[claude-usage-tracker.user.js](https://raw.githubusercontent.com/ChaojieChen-One/Ones-UserScripts/main/claude-usage-tracker/claude-usage-tracker.user.js)**.
3. Click **Install**, then open `https://claude.ai`.

If your manager doesn't detect the raw file: Tampermonkey → **Create a new script** → delete the template → paste the file → `Ctrl + S` → reload claude.ai.

## Usage

- **Click** the pill beside the message box to open the card; **−**, Esc, or clicking elsewhere closes it.
- **Drag** the pill or the card header out to float it; it snaps to the nearest corner.
- **Hover** the ring to swap the centre number between session and weekly.
- **Tampermonkey menu**: *Refresh now*, *Toggle collapsed*, *Dock to message bar (reset position)*, *Hide / show widget*.

If you're not logged in (or the usage endpoints are unreachable) on first load, the widget shows an error card.

## Supported plans

Plan names follow Anthropic's October 2026 rename (Max 5x → **Max**, Max 20x → **Ultra**).

| Plan              | Session ring | Weekly ring | Per-model | Routines | Usage credits |
| ----------------- | :----------: | :---------: | :-------: | :------: | :-----------: |
| Free              | ✅           | ✅          | —         | —        | —             |
| Pro               | ✅           | ✅          | if listed | if reported | ✅         |
| Max               | ✅           | ✅          | if listed | if reported | ✅         |
| Ultra (verified)  | — (no limit) | ✅          | if listed | if reported | ✅         |
| Team / Enterprise | ✅           | ✅          | if listed | if reported | ✅         |

## Notes

- It depends on claude.ai's **internal, undocumented** endpoints. It handles both the older and newer response shapes, but a future change on Anthropic's side can break it until the script is updated.
- It doesn't modify anything or bypass any limit. Position, collapsed/hidden state, and a 24-hour plan cache are stored through your userscript manager (`GM_setValue`).
- Fonts load from Google Fonts.

## Development

Single file, no build step. See [`CLAUDE.md`](./CLAUDE.md) for architecture and the endpoints it depends on.

## Licence

[MIT](../LICENSE)
