# Changelog

All notable changes to Claude Usage Tracker are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.3.1] — 2026-11-30

### Fixed
- By product now reads Claude's actual field, `seven_day_breakdown.rows` (`key`, `display_name`, `percent`), so it shows up. Labels come from Claude.

### Changed
- Moved to the `ChaojieChen-One/Ones-UserScripts` repository; install and auto-update links point there.

## [3.3.0] — 2026-11-30

### Added
- "By product" section in the card (Claude Code / Chats / Cowork / Other, as on Settings → Usage): stacked bar plus legend, largest first. Replaces the "More" heading when Claude sends the breakdown; other rows (per-model, routines, credits) sit under it.

## [3.2.0] — 2026-11-30

### Added
- Docked mode (new default): the pill sits just left of the message box, centred on it, at full size (no shrinking on narrow windows). Clicking opens the card above the box as a popover (closes on outside click, Esc, or −).
- Drag the pill or card out to switch to the floating widget; *Dock to message bar* in the menu switches back. Pages without a message box, or without room beside it, fall back to floating automatically.

### Changed
- Position storage key bumped (`cut_pos_v2`) so existing installs start docked.
- *Reset position* menu item is now *Dock to message bar (reset position)*.

## [3.1.0] — 2026-11-30

### Added
- Pace forecast under the weekly bar and session timer ("on pace for ~X%" / "at this pace, limit in …"), labelled as an estimate.
- Support for accounts with no 5-hour limit (verified Ultra): single weekly ring, "No 5-hour limit", weekly-only pill.
- *Hide / show widget* menu command.
- Fable in the legacy per-model weekly fields.

### Changed
- Plan names follow Anthropic's Oct 2026 rename: Max 5x → Max, Max 20x → Ultra. Enterprise is shown separately from Team.
- "Credits" row renamed "Usage credits" to match Claude's own wording.
- A failed refresh keeps the last numbers on screen with an "update failed" note instead of replacing the card with an error.
- Collapse button is now "−" so it doesn't look like close.

### Removed
- Invented fallbacks: no more fake `0 / 5` Routines on Pro when the endpoint fails, and plan shows "Claude" instead of guessing "Free".

## [2.x – 3.0.0]

Not recorded. Notable changes visible in the code: data moved to `GM_*` storage, plan detection via `/api/bootstrap`, `limits[]` response support, fetch-hook refresh, live-ticking timers, and the 7-day chart was removed.

## [1.0.0] — 2026-06-03

Initial release: floating, draggable usage widget for claude.ai with session/weekly rings, reset timers, routines and extra-usage tracking, a local 7-day chart, collapsible pill mode, and a green → red severity colour ramp.
