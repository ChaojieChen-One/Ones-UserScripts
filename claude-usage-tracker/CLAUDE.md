# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A single-file **Tampermonkey/Greasemonkey userscript** that adds a usage dashboard to `claude.ai`. It reads the values Claude exposes in Settings → Usage from internal API endpoints and re-presents them (session %, weekly %, usage by product, per-model weeklies, routines, usage credits). The only derived number is the pace forecast (`Pace`/`HitAt`), which the UI labels as an estimate. See `README.md` for the user-facing spec.

There is **no build system, package manager, test suite, or linter** — the deliverable is one `.js` file.

## Repository layout

- `claude-usage-tracker.user.js` — the deliverable.
- `README.md` — user-facing spec.
- `CHANGELOG.md` — version history. Bump `@version` in the script header and add an entry for every release, or Tampermonkey won't offer the update.

## Developing & testing

- **Test the real userscript:** Tampermonkey → Create new script → paste → save → reload `claude.ai` while logged in.
- **Quick offline check:** `node --check claude-usage-tracker.user.js`. The render functions are pure string builders, so they can be exercised in Node with stubbed `GM_*`/`document` globals and sample usage JSON.

## Architecture

The userscript is one IIFE, laid out in this order; read top-to-bottom:

1. **Config / constants** — timings, storage keys, and `RAMP`.
2. **Colour ramp** — `RampRgb`/`RampColor` interpolate a single green→red scale that drives every ring, bar, and dot; glow opacity also climbs with %.
3. **Storage + positioning** — `GM_getValue`/`GM_setValue` for persisted state (position, collapsed, hidden, 24h plan cache). Docked position via `FindAnchor`/`DockTo`; floating position is edge-anchored (nearest corner + distance) and scaled by screen width. Custom drag with a movement threshold distinguishes click from drag.
4. **CSS** — injected into a Shadow DOM as one string; web fonts loaded via a Google Fonts `<link>`.
5. **Component builders** — `RingSvg` (dual concentric ring), `PillMini`, `PaceHtml`, `ProductsHtml`, and the weekly/extras panel.
6. **Views** — `ExpandedHtml`, `PillHtml`, `ErrorHtml`, `LoadingHtml`; `Render()` picks one based on docked/floating, open/collapsed, and data/error state.
7. **Data layer** — `ResolveOrgId()` (from the `lastActiveOrg` cookie, else `/api/organizations`) → `BuildState()`; `ParseLimits`/`ParseCredits`/`ParseProducts` accept both the legacy and `limits[]` shapes. Refreshes are triggered by a `fetch` hook on the page's own completion requests, a reset passing, tab focus, and a 2-minute stale check.

### Non-obvious cross-cutting behaviour

- **Docked vs floating:** `POS_KEY` holds `{dock:true}` (default) or a floating `{corner,dx,dy}`. Docked mode never inserts into claude.ai's DOM: `FindAnchor()` finds the message box (first ancestor of the ProseMirror editor with border-radius ≥ 12px, width ≥ 280px and a button inside) and `DockTo()` puts the pill just left of it; `Reposition()` re-runs every 300 ms to follow it. Docked open/closed is in-memory (`dockOpen`), not persisted. If the composer selectors stop matching after a claude.ai redesign, `FindAnchor` is the only thing to fix — the widget falls back to floating meanwhile.
- **Dual ring semantics:** inner ring = 5-hour session, outer ring = weekly; the centre number is the session %, and hovering the ring swaps it to weekly. The collapsed pill shows `session% / weekly%`.
- **No-session-limit accounts:** verified Ultra accounts have no 5-hour limit. `ParseLimits` returns `session.pct === null`; every view must handle `null` (single weekly ring, "No 5-hour limit", pill shows weekly only).
- **Errors don't wipe data:** if a refresh fails after one success, the last state stays on screen with an "update failed" note. The error card only shows when there's never been data.
- **No invented values:** if an endpoint doesn't answer, hide the row (or show "—"). Don't fill in assumed limits.
- **SPA re-mount:** Claude's SPA tears down `document.body` children on navigation, so a `MutationObserver` re-appends the widget host when it disappears.
- **Plan-aware UI:** rows render only when Claude reports them. Usage credits that are *available but off* show an `Off` pill; *unavailable* (Free) is hidden entirely.

### Claude API endpoints the data layer depends on

All called with `credentials: 'include'` against the current claude.ai origin:

- `GET /api/organizations` → fallback org lookup when the `lastActiveOrg` cookie is missing.
- `GET /api/bootstrap/{orgId}/app_start` → plan detection from `capabilities`, `rate_limit_tier`, `raven_type`. Plans: Free, Pro, Max, Ultra (Max 20x was renamed Ultra in Oct 2026), Team/Enterprise.
- `GET /api/organizations/{orgId}/usage` → either legacy `five_hour` / `seven_day` / `seven_day_{model}` with `utilization` + `resets_at`, or `limits[]` with `kind` (`session`, `weekly_all`, `weekly_scoped`), `percent`, `resets_at`. Credits under `spend` or legacy `extra_usage` (cents). Product split under `seven_day_breakdown.rows[]` (`key`: claude_code/chat/cowork/other, `display_name`, `percent`, `percent_of_limit`). Also present but unused so far: `pace`, `indicator` (null on Pro as of Nov 2026).
- `GET /api/organizations/{orgId}/prepaid/credits` → prepaid balance.
- `GET /v1/code/routines/run-budget` → daily routine `used`/`limit`. Requires headers `x-organization-uuid`, `anthropic-version: 2023-06-01`, `anthropic-beta: ccr-triggers-2026-01-30`, `anthropic-client-platform: web_claude_ai`.

> Claude no longer exposes a separate "Claude Design" weekly bucket — it is folded into the single **All models** (`seven_day`) weekly limit. New UI should not reintroduce a Claude Design row.
