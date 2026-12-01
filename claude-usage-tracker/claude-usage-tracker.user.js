// ==UserScript==
// @name         Claude Usage Tracker
// @namespace    https://github.com/ChaojieChen-One/Ones-UserScripts
// @version      3.3.1
// @description  Usage dashboard for claude.ai, docked beside the message box — session/weekly rings, pace forecast, usage by product, per-model limits, routines, usage credits, live reset timers. Reads the values Claude shows in Settings → Usage.
// @author       ChaojieChen-One
// @match        https://claude.ai/*
// @downloadURL  https://raw.githubusercontent.com/ChaojieChen-One/Ones-UserScripts/main/claude-usage-tracker/claude-usage-tracker.user.js
// @updateURL    https://raw.githubusercontent.com/ChaojieChen-One/Ones-UserScripts/main/claude-usage-tracker/claude-usage-tracker.user.js
// @icon         https://claude.ai/favicon.ico
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @run-at       document-start
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    /* === Config === */
    const POLL_MS = 120000, TICK_MS = 1000, REFRESH_DEBOUNCE_MS = 1500, STALE_MS = 60000;
    const ORG_META_TTL_MS = 24 * 3600 * 1000, CREDIT_DIVISOR = 100;
    const SESSION_MS = 5 * 3600 * 1000, WEEK_MS = 7 * 86400 * 1000;
    const POS_KEY = 'cut_pos_v2', COLLAPSE_KEY = 'cut_collapsed', ORG_META_KEY = 'cut_org_meta_v2', HIDDEN_KEY = 'cut_hidden';
    const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,300..600;1,9..144,300..400&family=Instrument+Sans:wght@400;500;600&family=Geist+Mono:wght@400;500;600&display=swap';
    const ROUTINE_HEADERS = { 'anthropic-version': '2023-06-01', 'anthropic-beta': 'ccr-triggers-2026-01-30', 'anthropic-client-platform': 'web_claude_ai' };
    const GREY = '#5e564e', GOLD = '#c9a96e';

    const Esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const Clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    /* === Colour ramp (stop, r, g, b) === */
    const RAMP = [[0, 124, 184, 124], [25, 124, 184, 124], [45, 201, 189, 90], [60, 212, 168, 87], [70, 226, 97, 78], [88, 237, 77, 58], [100, 237, 77, 58]];
    function RampRgb(pct) {
        const p = Clamp(pct, 0, 100);
        for (let i = 1; i < RAMP.length; i++) {
            const a = RAMP[i - 1], b = RAMP[i];
            if (p <= b[0]) {
                const t = (p - a[0]) / Math.max(1, b[0] - a[0]);
                return [1, 2, 3].map((k) => Math.round(a[k] + (b[k] - a[k]) * t));
            }
        }
        return RAMP[RAMP.length - 1].slice(1);
    }
    const RampColor = (pct) => `rgb(${RampRgb(pct).join(', ')})`;
    const RampGlowCss = (pct) => `rgba(${RampRgb(pct).join(', ')}, 0.5)`;
    const RingGlow = (pct) => Math.min(1, 0.3 + (Clamp(pct, 0, 100) / 100) * 0.8).toFixed(3);

    /* === Storage + positioning === */
    function LoadValue(key, fb) { try { const v = GM_getValue(key, undefined); return v === undefined ? fb : v; } catch { return fb; } }
    function SaveValue(key, val) { try { GM_setValue(key, val); } catch { /* quota / private */ } }

    // Default: docked just left of the message box.
    // Dragging it out saves a floating corner position instead; "Dock to message bar" brings it back.
    const DefaultPos = () => ({ dock: true });
    const FLOAT_FALLBACK = { corner: 'bl', dx: 0, dy: 352 }; // used when docked but there's no message bar on the page
    const IsDocked = () => !!LoadValue(POS_KEY, DefaultPos()).dock;
    let dockedNow = false, dockOpen = false;

    const Visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

    // Find the message box (the rounded container around the text input). The pill is placed beside it
    // without touching claude.ai's own DOM, so React re-renders can't wipe it. Null when there's no composer.
    function FindAnchor() {
        const ed = document.querySelector('div[contenteditable="true"].ProseMirror') || document.querySelector('[data-testid="chat-input"]') || document.querySelector('div[contenteditable="true"]');
        if (!ed || !Visible(ed)) return null;
        let el = ed.parentElement;
        for (let i = 0; el && el !== document.body && i < 10; i++, el = el.parentElement) {
            const r = el.getBoundingClientRect();
            if (parseFloat(getComputedStyle(el).borderTopLeftRadius) >= 12 && r.width >= 280 && el.querySelector('button')) return { box: r };
        }
        const f = ed.closest('fieldset, form');
        return f && Visible(f) ? { box: f.getBoundingClientRect() } : null;
    }

    function DockTo(host, a) {
        host.style.transform = 'none';
        host.style.right = host.style.bottom = 'auto';
        const hr = host.getBoundingClientRect(), gap = 12;
        if (!dockOpen) {
            // Original pill, just left of the message box, centred on it.
            host.style.left = Math.max(8, a.box.left - hr.width - gap) + 'px';
            host.style.top = Clamp(a.box.top + (a.box.height - hr.height) / 2, 8, window.innerHeight - hr.height - 8) + 'px';
        } else {
            // Card opens above the message box, lined up with the pill's left edge.
            host.style.left = Clamp(a.box.left - 54 - gap, 8, window.innerWidth - hr.width - 8) + 'px';
            // Above the box if it fits, else below, else as high as the window allows.
            const above = a.box.top - hr.height - gap, below = a.box.bottom + gap;
            host.style.top = (above >= 8 ? above : below + hr.height <= window.innerHeight - 8 ? below : 8) + 'px';
        }
    }

    const ComputeScale = () => Clamp(window.innerWidth / 1600, 0.8, 1.0);
    const ORIGIN = { tl: 'top left', tr: 'top right', bl: 'bottom left', br: 'bottom right' };

    function ApplyPos(host) {
        if (!host) return;
        let pos = LoadValue(POS_KEY, DefaultPos());
        if (pos.dock) {
            const a = dockedNow && FindAnchor();
            if (a) { DockTo(host, a); return; }
            pos = FLOAT_FALLBACK;
        }
        host.style.transform = `scale(${ComputeScale()})`;
        host.style.transformOrigin = ORIGIN[pos.corner] || ORIGIN.br;
        host.style.left = host.style.right = host.style.top = host.style.bottom = 'auto';
        host.style[pos.corner.includes('l') ? 'left' : 'right'] = pos.dx + 'px';
        host.style[pos.corner.includes('t') ? 'top' : 'bottom'] = pos.dy + 'px';
    }

    function PersistCorner(host) {
        const r = host.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight;
        const left = r.left, top = r.top, right = vw - r.right, bottom = vh - r.bottom;
        const vert = top <= bottom ? 't' : 'b', horiz = left <= right ? 'l' : 'r';
        SaveValue(POS_KEY, {
            corner: vert + horiz,
            dx: Math.max(0, Math.round(horiz === 'l' ? left : right)),
            dy: Math.max(0, Math.round(vert === 't' ? top : bottom)),
        });
    }

    let Dragging = false;
    function MakeDraggable(host, handle, onClick) {
        handle.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 || e.target.closest('button')) return;
            e.preventDefault();
            const start = host.getBoundingClientRect(), startX = e.clientX, startY = e.clientY;
            host.style.transformOrigin = 'top left';
            host.style.right = host.style.bottom = 'auto';
            host.style.left = start.left + 'px';
            host.style.top = start.top + 'px';
            let moved = false;
            try { handle.setPointerCapture(e.pointerId); } catch { /* unsupported */ }
            const move = (ev) => {
                const dx = ev.clientX - startX, dy = ev.clientY - startY;
                if (Math.abs(dx) > 4 || Math.abs(dy) > 4) { moved = true; Dragging = true; }
                const r = host.getBoundingClientRect();
                host.style.left = Clamp(start.left + dx, 0, window.innerWidth - r.width) + 'px';
                host.style.top = Clamp(start.top + dy, 0, window.innerHeight - r.height) + 'px';
            };
            const up = () => {
                handle.removeEventListener('pointermove', move);
                handle.removeEventListener('pointerup', up);
                handle.removeEventListener('pointercancel', up);
                try { handle.releasePointerCapture(e.pointerId); } catch { /* released */ }
                Dragging = false;
                if (moved) {
                    // Dragging out of the message bar turns it into a floating widget, keeping open/closed state.
                    if (dockedNow) { SaveValue(COLLAPSE_KEY, !dockOpen); dockOpen = false; }
                    PersistCorner(host);
                    Render();
                } else if (onClick) onClick();
            };
            handle.addEventListener('pointermove', move);
            handle.addEventListener('pointerup', up);
            handle.addEventListener('pointercancel', up);
        });
    }

    /* === CSS (Shadow DOM) === */
    const CSS = `
  :host { --paper:#f5f4ee; --sec:#d6cfc4; --mute:#8b8275; --faint:#5e564e; --line:#3a352f; --line2:#48413a; --ember:#cc785c; --crit:#ed4d3a; all:initial; font-family:'Instrument Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; -webkit-font-smoothing:antialiased; }
  .cut-root, .cut-root * { box-sizing:border-box; margin:0; padding:0; }
  .cut { font-variant-numeric:tabular-nums lining-nums; font-feature-settings:'lnum' 1,'tnum' 1; color:var(--paper); }
  .card { background:linear-gradient(155deg,#2a2521 0%,#221f1c 60%,#1f1d1a 100%); border:1px solid var(--line); border-radius:16px; box-shadow:0 16px 48px rgba(0,0,0,0.5); position:relative; overflow:hidden; color:var(--paper); }
  .card::before { content:''; position:absolute; inset:0; pointer-events:none; background:radial-gradient(circle at 100% 0%,rgba(204,120,92,0.10),transparent 55%); }
  .card::after { content:''; position:absolute; inset:0; pointer-events:none; background-image:radial-gradient(rgba(255,255,255,0.012) 1px,transparent 1px); background-size:3px 3px; opacity:0.5; }
  .card > * { position:relative; z-index:1; }
  .card.expanded { width:360px; padding:14px; }

  .ed-top { display:flex; justify-content:space-between; align-items:center; padding:0 2px 2px; margin-bottom:4px; cursor:move; user-select:none; touch-action:none; }
  .ed-top .left { display:flex; align-items:center; gap:7px; margin-left:6px; }
  .ed-top .dot { width:6px; height:6px; border-radius:99px; background:var(--ember); box-shadow:0 0 6px rgba(204,120,92,0.55); }
  .ed-top .dot.error { background:var(--crit); box-shadow:0 0 6px rgba(237,77,58,0.7); }
  .ed-top .dot.loading { animation:cut-pulse 1.4s infinite; }
  @keyframes cut-pulse { 0%,100% { opacity:0.5; } 50% { opacity:1; } }
  .ed-top .plan { font-family:'Geist Mono',ui-monospace,monospace; font-size:15px; font-weight:500; letter-spacing:0.12em; text-transform:uppercase; color:var(--sec); }
  .ed-top .actions { display:flex; align-items:center; gap:2px; }
  .ed-top .x, .ed-top .refresh { width:18px; height:18px; border-radius:6px; display:flex; align-items:center; justify-content:center; color:#8b8275; cursor:pointer; line-height:1; background:transparent; border:none; font-family:inherit; transition:background 150ms,color 150ms; }
  .ed-top .x { font-size:14px; }
  .ed-top .x:hover, .ed-top .refresh:hover { background:rgba(255,255,255,0.05); color:var(--sec); }
  .ed-top .refresh:active { transform:scale(0.92); }
  .ed-top .refresh svg { width:12px; height:12px; transition:transform 200ms ease; }
  .ed-top .refresh:hover svg { transform:rotate(45deg); }
  .ed-top .refresh.spinning svg { animation:cut-spin 0.8s linear infinite; }
  @keyframes cut-spin { from { transform:rotate(0deg); } to { transform:rotate(360deg); } }

  .ed-grid { display:grid; grid-template-columns:150px 1fr; gap:12px; margin-bottom:12px; align-items:stretch; }
  .ed-leftcol { display:flex; flex-direction:column; justify-content:center; align-items:center; gap:6px; transform:translateY(-5px); }
  .card.ed-free { display:inline-flex; flex-direction:column; width:auto; padding:14px; }
  .ed-solo { display:flex; align-items:center; gap:12px; }
  .ed-solo .cut-timers { font-size:14px; gap:10px; }
  .ed-solo .cut-timers em { font-size:15px; }

  .cut-ringwrap { position:relative; width:150px; height:150px; }
  .cut-ringwrap svg.cut-ring { width:100%; height:100%; display:block; }
  .cut-ring-center { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; pointer-events:none; }
  .cut-pct { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; font-family:'Fraunces',Georgia,serif; color:var(--paper); transition:opacity 0.22s,transform 0.22s; }
  .cut-pct-val { font-weight:500; font-size:44px; line-height:0.92; letter-spacing:-0.04em; }
  .cut-pct.is-wide .cut-pct-val { font-size:32px; }
  .cut-pct-lab { margin-top:6px; font-family:'Geist Mono',monospace; font-size:9px; font-weight:500; letter-spacing:0.2em; text-transform:uppercase; color:var(--mute); }
  .cut-pct .u { font-size:0.4em; font-weight:400; font-style:italic; margin-left:2px; opacity:0.55; }
  .cut-pct.cut-weekly { opacity:0; transform:scale(0.96); }
  .cut-pct.cut-weekly .cut-pct-lab { font-size:6.5px; }
  .cut-ring-hover { fill:none; stroke:transparent; stroke-width:18; pointer-events:stroke; cursor:pointer; }
  .cut-ringwrap:has(.cut-ring-hover:hover) .cut-pct.cut-session { opacity:0; transform:scale(0.96); }
  .cut-ringwrap:has(.cut-ring-hover:hover) .cut-pct.cut-weekly { opacity:1; transform:scale(1); }

  .cut-timers { display:flex; flex-direction:column; align-items:center; gap:6px; font-size:14px; color:rgba(232,220,204,0.72); }
  .cut-timers-item { display:flex; align-items:center; gap:7px; white-space:nowrap; line-height:1; }
  .cut-timers em { font-family:'Fraunces',Georgia,serif; font-style:normal; color:var(--paper); font-size:14px; letter-spacing:-0.02em; }
  .cut-tdot { width:7px; height:7px; border-radius:50%; flex-shrink:0; }
  .cut-timers-item.cut-upd { font-size:10px; color:var(--mute); letter-spacing:0.04em; margin-top:1px; }
  .cut-timers-item.cut-upd em { font-size:10px; color:var(--mute); font-style:italic; }

  .pill-state { font-family:'Geist Mono',monospace; font-size:8.5px; letter-spacing:0.06em; padding:1px 7px; border-radius:3px; text-transform:uppercase; font-weight:500; }
  .pill-on { color:#8fce8f; background:rgba(124,184,124,0.12); border:1px solid rgba(124,184,124,0.32); border-left:0; border-right:0; }
  .pill-off { color:var(--mute); background:rgba(255,255,255,0.03); border:1px solid var(--line2); border-left:0; border-right:0; }

  .ed-week { background:rgba(255,255,255,0.022); border:1px solid var(--line); border-radius:12px; padding:11px 12px; display:flex; flex-direction:column; gap:11px; min-width:0; }
  .ed-inset { background:rgba(255,255,255,0.022); border:1px solid var(--line); border-radius:12px; padding:9px 12px 12px; flex:1; margin:0 -13px -12px; display:flex; flex-direction:column; }
  .ed-inset .in-title { font-family:'Geist Mono',monospace; font-size:13px; font-weight:500; letter-spacing:0.18em; text-transform:uppercase; color:var(--mute); text-align:center; }
  .ed-inset .ed-rows { margin:auto 0; padding-top:14px; }
  .prod { display:flex; flex-direction:column; gap:9px; padding-top:10px; }
  .prod-bar { display:flex; height:8px; border-radius:999px; overflow:hidden; background:rgba(110,100,90,0.5); box-shadow:inset 0 0 0 1px rgba(245,244,238,0.06); }
  .prod-bar i { display:block; height:100%; transition:width 0.4s; }
  .prod-legend { display:grid; grid-template-columns:7px minmax(0,1fr) auto; gap:6px 8px; align-items:center; font-size:12px; color:var(--sec); }
  .prod-legend .sw { width:7px; height:7px; border-radius:2px; }
  .prod-legend .pv { font-family:'Geist Mono',monospace; font-size:10.5px; font-weight:500; text-align:right; }
  .prod-legend .pv.zero { color:var(--mute); font-weight:400; }
  .ed-inset.has-prod .ed-rows { margin:0; padding-top:10px; margin-top:auto; border-top:1px solid var(--line); }
  .ed-inset.has-prod .ed-rows:empty { display:none; }
  .ed-inset.has-prod .in-title { font-size:10px; }
  .ed-rows { display:flex; flex-direction:column; gap:10px; }
  .na { color:var(--mute); font-style:italic; font-family:'Fraunces',serif; font-size:12px; }
  .ed-week .wtop { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; }
  .ed-week .wname { font-family:'Fraunces',serif; font-style:italic; font-weight:500; font-size:15px; line-height:1; }
  .ed-week .wname small { display:block; font-style:normal; color:var(--mute); font-size:9px; letter-spacing:0.16em; text-transform:uppercase; margin-top:6px; font-weight:500; font-family:'Geist Mono',monospace; }
  .ed-week .wpct { font-family:'Fraunces',serif; font-weight:300; font-size:26px; line-height:0.9; letter-spacing:-0.04em; }
  .ed-week .wpct .u { font-size:12px; font-style:italic; font-weight:400; opacity:0.6; margin-left:1px; }
  .ed-week .wbar { height:5px; border-radius:999px; background:rgba(110,100,90,0.5); box-shadow:inset 0 0 0 1px rgba(245,244,238,0.06); overflow:hidden; }
  .ed-week .wbar i { display:block; height:100%; border-radius:999px; transition:width 0.4s; }

  .ed-row { min-width:0; }
  .ed-row .r-top { display:flex; align-items:center; justify-content:space-between; gap:6px; }
  .ed-row:has(.track, .ed-seg) .r-top { margin-bottom:6px; }
  .ed-week .r-lab { display:flex; align-items:center; gap:7px; font-size:13px; font-weight:500; color:var(--sec); white-space:nowrap; flex:none; }
  .ed-week .sw { width:7px; height:7px; border-radius:2px; flex:none; }
  .ed-week .r-val { font-family:'Geist Mono',monospace; font-size:10.5px; font-weight:500; color:var(--sec); flex:0 1 auto; min-width:0; text-align:right; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .ed-week .r-val small { color:var(--mute); font-weight:400; }
  .ed-week .track { height:3px; border-radius:999px; background:rgba(110,100,90,0.5); box-shadow:inset 0 0 0 1px rgba(245,244,238,0.06); overflow:hidden; }
  .ed-week .track i { display:block; height:100%; border-radius:999px; transition:width 0.4s; }
  .ed-seg { display:grid; grid-template-columns:repeat(5,1fr); gap:3px; }
  .ed-seg .pip { height:4px; border-radius:999px; background:rgba(110,100,90,0.5); box-shadow:inset 0 0 0 1px rgba(245,244,238,0.06); overflow:hidden; }
  .ed-seg .pip i { display:block; height:100%; border-radius:999px; transition:width 0.4s; }

  .card.collapsed { width:auto; display:inline-flex; flex-direction:column; align-items:center; gap:11px; padding:18px 8px; border-radius:999px; cursor:pointer; transition:transform 150ms; user-select:none; touch-action:none; }
  .card.collapsed:hover { transform:translateY(-1px); }
  .pill-mini { width:42px; height:42px; border-radius:99px; flex:none; position:relative; }
  .pill-mini .arc-outer, .pill-mini .arc-inner, .pill-mini .core { position:absolute; inset:0; border-radius:99px; }
  .pill-mini .arc-inner { inset:6px; }
  .pill-mini .core { inset:14px; background:#221f1c; z-index:1; }
  .card.collapsed .num { font-family:'Fraunces',serif; font-style:italic; font-size:19px; font-weight:500; letter-spacing:-0.02em; }
  .card.collapsed .num .pct { font-size:11.5px; margin-left:1px; opacity:0.9; }
  .card.collapsed .dot { width:6px; height:6px; border-radius:99px; background:var(--ember); box-shadow:0 0 6px rgba(204,120,92,0.55); }
  .card.collapsed .dot.loading { animation:cut-pulse 1.4s infinite; }

  .pace { font-family:'Geist Mono',monospace; font-size:9.5px; letter-spacing:0.03em; margin-top:7px; }
  .pace em { font-style:normal; color:inherit; font-family:inherit; font-size:inherit; letter-spacing:inherit; }
  .cut-timers .pace { margin-top:0; text-align:center; }
  .cut-timers-item.cut-stale, .cut-timers-item.cut-stale em { color:var(--crit); }
  .cut-pct.cut-solo .cut-pct-val { font-size:40px; }
  .card.collapsed .dot.error { background:var(--crit); box-shadow:0 0 6px rgba(237,77,58,0.7); }
  .err { padding:6px 14px 16px; font-family:'Fraunces',serif; font-size:13px; color:var(--paper); text-align:center; line-height:1.5; }
  .err .msg { color:var(--crit); font-style:italic; }
  .err .detail { font-size:10.5px; color:var(--mute); margin-top:6px; font-family:'Geist Mono',monospace; }
  .err .retry { display:inline-block; margin-top:12px; padding:5px 12px; border-radius:6px; background:rgba(255,255,255,0.05); border:1px solid var(--line2); color:var(--sec); cursor:pointer; font-family:'Instrument Sans',sans-serif; font-size:11px; transition:background 150ms; }
  .err .retry:hover { background:rgba(255,255,255,0.08); }
  `;

    /* === Component builders === */
    function RingSvg(weekly, session) {
        const ring = (r, sw, pct) => {
            const c = 2 * Math.PI * r, da = c.toFixed(2), off = (c * (1 - Clamp(pct, 0, 100) / 100)).toFixed(2), col = RampColor(pct);
            return `<circle cx="65" cy="65" r="${r}" fill="none" stroke="rgba(72,65,58,0.45)" stroke-width="${sw}"/><circle cx="65" cy="65" r="${r}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-dasharray="${da}" stroke-dashoffset="${off}" filter="url(#cut-ring-glow)" opacity="${RingGlow(pct)}"/><circle cx="65" cy="65" r="${r}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-dasharray="${da}" stroke-dashoffset="${off}"/>`;
        };
        // No 5-hour limit → one thick weekly ring, no hover swap.
        if (session == null) return `<svg class="cut-ring" viewBox="-10 -10 150 150" style="transform:rotate(-90deg)"><defs><filter id="cut-ring-glow" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="3.2"/></filter></defs>${ring(55, 14, weekly)}</svg>`;
        return `<svg class="cut-ring" viewBox="-10 -10 150 150" style="transform:rotate(-90deg)"><defs><filter id="cut-ring-glow" x="-25%" y="-25%" width="150%" height="150%"><feGaussianBlur stdDeviation="3.2"/></filter></defs>${ring(59, 10, weekly)}${ring(45, 7, session)}<circle class="cut-ring-hover" cx="65" cy="65" r="59"/></svg>`;
    }

    function PillMini(weekly, session) {
        const colW = RampColor(weekly), colH = RampColor(session ?? 0), s = session ?? 0;
        const inner = session == null ? '' : `<span class="arc-inner" style="background: conic-gradient(${colH} 0% ${s}%, #221f1c ${s}% 100%)"></span>`;
        return `<span class="pill-mini"><span class="arc-outer" style="background: conic-gradient(${colW} 0% ${weekly}%, rgba(72,65,58,0.45) ${weekly}% 100%)"></span>${inner}<span class="core"></span></span>`;
    }

    // "On pace for ~X% by reset" / "Hits 100% in ~2d 4h" — an estimate, styled as one.
    function PaceHtml(pct, resetsAt, windowMs, label = '') {
        const proj = Pace(pct, resetsAt, windowMs);
        if (proj == null) return '';
        const hit = HitAt(pct, resetsAt, windowMs);
        const txt = hit ? `${label}at this pace, limit in <em data-reset="${Esc(hit)}">${Humanize(hit)}</em>` : `${label}on pace for ~${Math.min(proj, 999)}%`;
        return `<div class="pace" style="color:${proj >= 100 ? 'var(--crit)' : 'var(--mute)'}">${txt}</div>`;
    }

    const RowHtml = ({ label, swatch, value, meter, cls }) => `<div class="ed-row${cls ? ' ' + cls : ''}"><div class="r-top"><span class="r-lab"><span class="sw" style="background:${swatch}"></span>${label}</span><span class="r-val">${value}</span></div>${meter || ''}</div>`;

    const Bar = (pct) => `<div class="track"><i style="width:${Clamp(pct, 0, 100)}%;background:${RampColor(pct)}"></i></div>`;

    function ModelRowsHtml(models) {
        if (!models || !models.length) return '';
        return models.map((m) => RowHtml({ label: Esc(m.name), swatch: RampColor(m.pct), value: `${m.pct}<small>%</small>`, meter: Bar(m.pct) })).join('');
    }

    function CreditRowsHtml(cr) {
        if (!cr || !cr.available) return [];
        const on = cr.enabled;
        const rows = [RowHtml({ label: 'Usage credits', swatch: on ? '#7cb87c' : GREY, value: `<span class="pill-state ${on ? 'pill-on' : 'pill-off'}">${on ? 'On' : 'Off'}</span>` })];
        if (!on) return rows;
        const Money = (v) => (v % 1 === 0 ? String(v) : v.toFixed(2));
        const pct = cr.cap ? (cr.spent / cr.cap) * 100 : 0;
        const Days = (iso) => { const t = new Date(iso).getTime(); if (isNaN(t)) return ''; const d = Math.floor(Math.max(0, t - Date.now()) / 86400e3); return d > 0 ? `${d}d` : Humanize(iso); };
        const reset = cr.resetsAt ? `<small> · ${Days(cr.resetsAt)}</small>` : '';
        rows.push(RowHtml({ label: 'Spent', swatch: RampColor(pct), value: `$${Money(cr.spent)}<small>/$${Money(cr.cap)}</small>${reset}`, meter: Bar(pct) }));
        if (cr.balance != null) rows.push(RowHtml({ label: 'Balance', swatch: GOLD, value: `$${Money(cr.balance)}` }));
        return rows;
    }

    function WeeklyPanelHtml(s) {
        const w = s.weekly, rows = [];
        if (s.routines) {
            if (s.routines.limit > 0) {
                const rPct = (s.routines.used / s.routines.limit) * 100, frac = s.routines.used / s.routines.limit;
                const segs = Array.from({ length: 5 }, (_, i) => `<span class="pip"><i style="width:${Clamp(frac * 5 - i, 0, 1) * 100}%;background:${RampColor(rPct)}"></i></span>`).join('');
                rows.push(RowHtml({ label: 'Routines', swatch: RampColor(rPct), value: `${s.routines.used}<small> / ${s.routines.limit}</small>`, meter: `<div class="ed-seg">${segs}</div>` }));
            } else {
                rows.push(RowHtml({ label: 'Routines', swatch: GREY, value: '<span class="na">N/A</span>' }));
            }
        }
        rows.push(...CreditRowsHtml(s.credits));
        return `<div class="ed-week"><div><div class="wtop"><div class="wname">Weekly<small>All models</small></div><div class="wpct" style="color:${RampColor(w)}">${w}<span class="u">%</span></div></div><div class="wbar" style="margin-top:9px"><i style="width:${Clamp(w, 0, 100)}%;background:${RampColor(w)}"></i></div>${PaceHtml(w, s.weeklyResetAt, WEEK_MS)}</div><div class="ed-inset${s.products ? ' has-prod' : ''}"><div class="in-title">${s.products ? 'By product' : 'More'}</div>${s.products ? ProductsHtml(s.products) : ''}<div class="ed-rows">${ModelRowsHtml(s.models)}${rows.join('')}</div></div></div>`;
    }

    function ProductsHtml(list) {
        const sorted = list.slice().sort((a, b) => b.pct - a.pct);
        const bar = sorted.filter((p) => p.pct > 0).map((p) => `<i style="width:${p.pct}%;background:${p.color}"></i>`).join('');
        const legend = sorted.map((p) => `<span class="sw" style="background:${p.color}"></span><span>${p.name}</span><span class="pv${p.pct ? '' : ' zero'}">${p.pct}%</span>`).join('');
        return `<div class="prod"><div class="prod-bar">${bar}</div><div class="prod-legend">${legend}</div></div>`;
    }

    const HasBreakdown = (s) => (s.products && s.products.length > 0) || (s.routines && s.routines.limit > 0) || (s.credits && s.credits.available) || (s.models && s.models.length > 0);

    function RingHtml(s) {
        const weeklyFace = (cls) => `<div class="cut-pct ${cls}${s.weekly >= 100 ? ' is-wide' : ''}"><span class="cut-pct-val">${s.weekly}<span class="u">%</span></span><span class="cut-pct-lab">Weekly</span></div>`;
        if (s.session == null) return `<div class="cut-ringwrap">${RingSvg(s.weekly, null)}<div class="cut-ring-center">${weeklyFace('cut-solo')}</div></div>`;
        return `<div class="cut-ringwrap">${RingSvg(s.weekly, s.session)}<div class="cut-ring-center"><div class="cut-pct cut-session${s.session >= 100 ? ' is-wide' : ''}"><span class="cut-pct-val">${s.session}<span class="u">%</span></span><span class="cut-pct-lab">Session</span></div>${weeklyFace('cut-weekly')}</div></div>`;
    }

    const SessionTimer = (s) => s.session == null
        ? `<span class="cut-timers-item"><span class="cut-tdot" style="background:${GREY}"></span>No 5-hour limit</span>`
        : `<span class="cut-timers-item"><span class="cut-tdot" style="background:${RampColor(s.session)};box-shadow:0 0 8px ${RampGlowCss(s.session)}"></span>Session · <em data-reset="${Esc(s.sessionResetAt || '')}">${Humanize(s.sessionResetAt)}</em></span>`;

    // Keeps showing the last good numbers when a refresh fails, with a quiet "update failed" note.
    const UpdatedText = (s) => lastError
        ? `<span class="cut-timers-item cut-upd cut-stale">update failed · <em data-updated="${s.updatedAt || ''}">${AgoText(s.updatedAt)}</em></span>`
        : `<span class="cut-timers-item cut-upd">updated <em data-updated="${s.updatedAt || ''}">just now</em></span>`;

    const TimersHtml = (s) => `<div class="cut-timers">${SessionTimer(s)}<span class="cut-timers-item"><span class="cut-tdot" style="background:${RampColor(s.weekly)};box-shadow:0 0 7px ${RampGlowCss(s.weekly)}"></span>Weekly · <em data-reset="${Esc(s.weeklyResetAt || '')}">${Humanize(s.weeklyResetAt)}</em></span>${s.session != null ? PaceHtml(s.session, s.sessionResetAt, SESSION_MS, 'session ') : ''}${UpdatedText(s)}</div>`;

    const HeaderHtml = (s) => `<div class="ed-top"><div class="left"><span class="dot${lastError ? ' error' : ''}"></span><span class="plan">${Esc(s.plan)}</span></div><div class="actions"><button class="refresh" title="Refresh"><svg viewBox="0 0 16 16" fill="none"><path d="M2 8a6 6 0 0 1 10.5-3.97M14 8a6 6 0 0 1-10.5 3.97" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M12.5 1.5v3.2h-3.2M3.5 14.5v-3.2h3.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button><button class="x" title="Collapse">&minus;</button></div></div>`;


    function ExpandedHtml(s) {
        if (!HasBreakdown(s)) return `<div class="cut card ed-free">${HeaderHtml(s)}<div class="ed-solo">${RingHtml(s)}${TimersHtml(s)}</div></div>`;
        return `<div class="cut card expanded">${HeaderHtml(s)}<div class="ed-grid"><div class="ed-leftcol">${RingHtml(s)}${TimersHtml(s)}</div>${WeeklyPanelHtml(s)}</div></div>`;
    }

    const PillHtml = (s) => `<div class="cut card collapsed">${PillMini(s.weekly, s.session)}${s.session != null ? `<span class="num">${s.session}<span class="pct">%</span></span>` : ''}<span class="num">${s.weekly}<span class="pct">%</span></span></div>`;

    const ErrorHtml = (detail) => `<div class="cut card" style="width:236px;"><div class="ed-top" style="padding:11px 12px 8px;margin-bottom:0;"><div class="left"><span class="dot error"></span><span class="plan">Error</span></div><div class="actions"><button class="x" title="Collapse">&times;</button></div></div><div class="err"><div class="msg">Couldn't fetch usage</div><div class="detail">${Esc(detail)}</div><button class="retry">Try again</button></div></div>`;

    const PillStatusHtml = (err) => `<div class="cut card collapsed" title="${err ? Esc(err) : 'Loading usage'}"><span class="dot ${err ? 'error' : 'loading'}"></span><span class="num" style="font-size:12px;color:var(--mute)">${err ? 'error' : '…'}</span></div>`;

    const LoadingHtml = () => `<div class="cut card collapsed" style="cursor:default"><span class="dot loading"></span><span class="num" style="font-size:14px;color:var(--mute)">Loading…</span></div>`;

    /* === Data layer ===
       Org from the lastActiveOrg cookie (avoids ghost/work orgs), plan from
       /api/bootstrap (cached 24h), usage parsed in both the legacy
       five_hour/seven_day shape and the newer limits[] shape. */
    const BASE = location.origin;
    const Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function FetchJson(path, opts = {}) {
        const res = await fetch(BASE + path, {
            method: opts.method || 'GET',
            headers: Object.assign({ Accept: 'application/json' }, opts.headers || {}),
            credentials: 'include',
        });
        if (!res.ok) { const e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
        return res.json();
    }

    // Network / 429 / 5xx get two retries with jittered backoff; auth errors surface immediately.
    async function GetJsonRetry(path, opts) {
        let delay = 800;
        for (let attempt = 0; ; attempt++) {
            try {
                return await FetchJson(path, opts);
            } catch (e) {
                if (attempt >= 2 || !(!e.status || e.status === 429 || e.status >= 500)) throw e;
                await Sleep(delay + Math.random() * 400);
                delay *= 2;
            }
        }
    }

    function GetCookieOrgId() {
        const m = document.cookie.match(/(?:^|;\s*)lastActiveOrg=([^;]+)/);
        return m ? decodeURIComponent(m[1]) : null;
    }

    async function ResolveOrgId() {
        const fromCookie = GetCookieOrgId();
        if (fromCookie) return fromCookie;
        const orgs = await GetJsonRetry('/api/organizations');
        if (!Array.isArray(orgs) || orgs.length === 0) throw new Error('No organization');
        const chat = orgs.find((o) => (o.capabilities || []).includes('chat'));
        return (chat || orgs[0]).uuid;
    }

    async function GetPlan(orgId) {
        const cached = LoadValue(ORG_META_KEY, null);
        if (cached && cached.orgId === orgId && cached.expires > Date.now()) return cached.plan;
        try {
            const boot = await GetJsonRetry(`/api/bootstrap/${orgId}/app_start?statsig_hashing_algorithm=djb2`);
            const memberships = (boot && boot.account && boot.account.memberships) || [];
            const org = memberships.map((m) => m.organization).find((o) => o && o.uuid === orgId) || {};
            const caps = org.capabilities || [];
            const plan = PlanName(org, caps);
            SaveValue(ORG_META_KEY, { orgId, plan, expires: Date.now() + ORG_META_TTL_MS });
            return plan;
        } catch {
            if (cached && cached.orgId === orgId) return cached.plan;
            return 'Claude'; // unknown — don't guess a plan
        }
    }

    // Oct 2026: "Max 5x" became "Max" and "Max 20x" became "Ultra".
    function PlanName(org, caps) {
        const tier = String(org.rate_limit_tier || '') + ' ' + String(org.billing_type || '');
        if (org.raven_type) return /enterprise/i.test(String(org.raven_type)) ? 'Enterprise' : 'Team';
        if (caps.includes('claude_ultra') || /ultra|20x/i.test(tier)) return 'Ultra';
        if (caps.includes('claude_max')) return 'Max';
        if (caps.includes('claude_pro')) return 'Pro';
        return 'Free';
    }

    // Parse both the legacy top-level shape and the newer limits[] array.
    // session.pct === null means the account has no 5-hour limit (verified Ultra, since Oct 2026).
    function ParseLimits(usage) {
        const out = { session: { pct: null, resetsAt: null }, weekly: { pct: 0, resetsAt: null }, models: [] };
        if (Array.isArray(usage.limits) && usage.limits.length) {
            for (const lim of usage.limits) {
                const entry = { pct: Math.round(lim.percent ?? lim.utilization ?? 0), resetsAt: lim.resets_at || null };
                if (lim.kind === 'session') out.session = entry;
                else if (lim.kind === 'weekly_all') out.weekly = entry;
                else if (lim.kind === 'weekly_scoped') out.models.push(Object.assign({ name: (lim.scope && lim.scope.model && lim.scope.model.display_name) || 'Model' }, entry));
            }
            // Some plans expose only per-model weeklies — surface the most constrained.
            if (out.weekly.resetsAt == null && out.models.length) out.weekly = out.models.reduce((a, b) => (b.pct > a.pct ? b : a));
            return out;
        }
        const fh = usage.five_hour, sd = usage.seven_day || {};
        if (fh && fh.utilization != null) out.session = { pct: Math.round(fh.utilization), resetsAt: fh.resets_at || null };
        out.weekly = { pct: Math.round(sd.utilization || 0), resetsAt: sd.resets_at || null };
        for (const [key, label] of [['seven_day_fable', 'Fable'], ['seven_day_opus', 'Opus'], ['seven_day_sonnet', 'Sonnet']]) {
            const o = usage[key];
            if (o && o.utilization != null) out.models.push({ name: label, pct: Math.round(o.utilization || 0), resetsAt: o.resets_at || null });
        }
        return out;
    }

    // "This week's usage by product" (Settings → Usage). The field name isn't documented, so look for
    // either an object keyed by product or an array of {product/name, percent/share}, up to 3 levels deep.
    const PRODUCTS = [['code', 'Claude Code', '#cc785c'], ['chat', 'Chats', '#7cb87c'], ['cowork', 'Cowork', '#c9a96e'], ['other', 'Other', '#8a9bb5']];
    const ProductKey = (k) => { k = String(k).toLowerCase(); return /code/.test(k) ? 'code' : /cowork/.test(k) ? 'cowork' : /chat/.test(k) ? 'chat' : /other/.test(k) ? 'other' : null; };
    const NumOf = (v) => typeof v === 'number' ? v : v && typeof v === 'object' ? ['percent', 'percentage', 'share', 'fraction', 'pct', 'value', 'utilization'].map((k) => v[k]).find((x) => typeof x === 'number') : undefined;
    function ParseProducts(usage) {
        // Known shape (Nov 2026): seven_day_breakdown.rows = [{key, display_name, percent, percent_of_limit}].
        const rows = usage.seven_day_breakdown && usage.seven_day_breakdown.rows;
        if (Array.isArray(rows) && rows.length) {
            const color = (k) => (PRODUCTS.find(([key]) => key === ProductKey(k)) || [0, 0, '#8a9bb5'])[2];
            return rows.filter((r) => r && typeof r.percent === 'number').map((r) => ({
                key: String(r.key || ''), name: Esc(r.display_name || r.key || 'Other'), color: color(r.key || ''), pct: Math.round(r.percent),
            }));
        }
        // Fallback for other shapes: search by name.
        const tryObj = (o) => {
            if (!o || typeof o !== 'object') return null;
            const found = {};
            if (Array.isArray(o)) {
                for (const it of o) {
                    if (!it || typeof it !== 'object') return null;
                    const key = ProductKey(it.request_kind ?? it.product ?? it.name ?? it.key ?? it.surface ?? it.type ?? it.kind ?? ''), n = NumOf(it);
                    if (key && n != null) found[key] = (found[key] || 0) + n;
                }
            } else {
                for (const k in o) { if (/^seven_day|^five_hour/.test(k)) continue; const key = ProductKey(k), n = NumOf(o[k]); if (key && n != null) found[key] = (found[key] || 0) + n; }
            }
            const keys = Object.keys(found);
            if (keys.length < 2) return null; // one match is more likely a coincidence than the breakdown
            const sum = keys.reduce((a, k) => a + found[k], 0);
            const scale = sum > 0 && sum <= 1.01 ? 100 : 1; // fractions → %
            return PRODUCTS.map(([key, name, color]) => ({ key, name, color, pct: Math.round((found[key] || 0) * scale) }));
        };
        const walk = (o, depth) => {
            if (!o || typeof o !== 'object' || depth > 3) return null;
            for (const k in o) {
                if (!/product|surface|breakdown|by_|request_kind/i.test(k)) continue;
                const r = tryObj(o[k]); if (r) return r;
            }
            for (const k in o) { const r = o[k] && typeof o[k] === 'object' ? walk(o[k], depth + 1) : null; if (r) return r; }
            return null;
        };
        return walk(usage, 0);
    }

    // Credits: legacy extra_usage{used_credits,monthly_limit} or newer spend{used/limit.amount_minor}, both cents.
    function ParseCredits(usage) {
        const Cents = (v) => ((typeof v === 'object' ? v && v.amount_minor : v) || 0) / CREDIT_DIVISOR;
        const sp = usage.spend;
        if (sp && (sp.limit != null || sp.used != null)) {
            return { available: true, enabled: sp.enabled !== false, spent: Cents(sp.used), cap: Cents(sp.limit), resetsAt: sp.resets_at || null, balance: null };
        }
        const ex = usage.extra_usage;
        if (ex) {
            return { available: true, enabled: !!ex.is_enabled, spent: Cents(ex.used_credits), cap: Cents(ex.monthly_limit), resetsAt: ex.resets_at || null, balance: null };
        }
        return { available: false };
    }

    function PickNum(obj, key) {
        if (obj == null || typeof obj !== 'object') return null;
        if (typeof obj[key] === 'number') return obj[key];
        for (const k in obj) { const v = obj[k]; if (v && typeof v === 'object' && typeof v[key] === 'number') return v[key]; }
        return null;
    }

    async function FetchPrepaidBalance(orgId) {
        try {
            const r = await FetchJson(`/api/organizations/${orgId}/prepaid/credits`);
            const amount = PickNum(r, 'amount') ?? PickNum(r, 'amount_minor');
            return amount == null ? null : amount / CREDIT_DIVISOR;
        } catch { return null; }
    }

    async function FetchRoutines(orgId) {
        try {
            const r = await FetchJson('/v1/code/routines/run-budget', { headers: Object.assign({ 'x-organization-uuid': orgId }, ROUTINE_HEADERS) });
            const limit = PickNum(r, 'limit');
            if (limit == null || limit <= 0) return { used: 0, limit: 0 };
            return { used: PickNum(r, 'used') ?? 0, limit };
        } catch { return { used: 0, limit: 0 }; }
    }

    function Humanize(iso) {
        const t = new Date(iso).getTime();
        if (isNaN(t)) return '—';
        let s = Math.max(0, Math.floor((t - Date.now()) / 1000));
        const d = Math.floor(s / 86400); s -= d * 86400;
        const h = Math.floor(s / 3600); s -= h * 3600;
        const m = Math.floor(s / 60); s -= m * 60;
        if (d > 0) return `${d}d ${h}h`;
        if (h > 0) return `${h}h ${m}m`;
        if (m > 0) return `${m}m ${s}s`;
        return `${s}s`;
    }

    // Straight-line forecast: where usage lands at reset if you keep the pace you've had so far
    // this window. Labelled as an estimate in the UI. Null when too early to say.
    function Pace(pct, resetsAt, windowMs) {
        if (pct == null || !resetsAt) return null;
        const left = new Date(resetsAt).getTime() - Date.now();
        if (isNaN(left)) return null;
        const elapsed = Clamp(1 - left / windowMs, 0, 1);
        if (elapsed < 0.1 || pct <= 0) return null;
        return Math.round(pct / elapsed);
    }

    // When the limit is hit at the current pace (ISO), or null if it won't be before reset.
    function HitAt(pct, resetsAt, windowMs) {
        const proj = Pace(pct, resetsAt, windowMs);
        if (proj == null || proj < 100 || pct >= 100) return null;
        const reset = new Date(resetsAt).getTime(), start = reset - windowMs;
        const rate = pct / (Date.now() - start);
        return new Date(Date.now() + (100 - pct) / rate).toISOString();
    }

    function AgoText(ts) {
        const s = Math.floor((Date.now() - ts) / 1000);
        if (!ts || isNaN(s) || s < 5) return 'just now';
        if (s < 60) return `${s}s ago`;
        if (s < 3600) return `${Math.floor(s / 60)}m ago`;
        return `${Math.floor(s / 3600)}h ago`;
    }

    async function BuildState() {
        const orgId = await ResolveOrgId();
        const usage = await GetJsonRetry(`/api/organizations/${orgId}/usage`);
        const limits = ParseLimits(usage), credits = ParseCredits(usage), products = ParseProducts(usage);
        const [plan, routinesRaw, balance] = await Promise.all([
            GetPlan(orgId),
            FetchRoutines(orgId),
            credits.available && credits.enabled ? FetchPrepaidBalance(orgId) : Promise.resolve(null),
        ]);
        credits.balance = balance;
        // No invented fallback: if the budget endpoint doesn't answer, the Routines row is hidden.
        const routines = routinesRaw && routinesRaw.limit > 0 ? routinesRaw : null;
        return {
            plan,
            session: limits.session.pct,
            weekly: limits.weekly.pct,
            sessionResetAt: limits.session.resetsAt,
            weeklyResetAt: limits.weekly.resetsAt,
            models: limits.models,
            products,
            routines,
            credits,
            updatedAt: Date.now(),
        };
    }

    /* === Render + mount + loop === */
    let host = null, shadow = null, rootEl = null;
    let lastState = null, lastError = null, inFlight = false, lastFetchAt = 0, refreshTimer = null;
    const RefreshedResets = new Set();

    // Refresh on the page's own completion / conversation-reload / Code-session requests.
    const TRIGGER_RE = /\/chat_conversations\/[^/?]+(?:\/completion|\/retry_completion|\?[^#]*tree=True)|\/v1\/sessions\/[^/]+\/events/;

    function ScheduleRefresh() {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(RefreshNow, REFRESH_DEBOUNCE_MS);
    }

    function HookPageFetch() {
        const w = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
        try {
            const orig = w.fetch;
            if (!orig || orig.__cutHooked) return;
            const hooked = function (input) {
                const p = orig.apply(this, arguments);
                try {
                    const url = typeof input === 'string' ? input : (input && input.url) || '';
                    if (TRIGGER_RE.test(url)) p.then(ScheduleRefresh, () => {});
                } catch { /* never break the page */ }
                return p;
            };
            hooked.__cutHooked = true;
            w.fetch = hooked;
        } catch { /* CSP / sandbox — fallback interval covers us */ }
    }

    function ApplyHidden() { if (host) host.style.display = LoadValue(HIDDEN_KEY, false) ? 'none' : ''; }

    function SetCollapsed(v) { SaveValue(COLLAPSE_KEY, v); Render(); }
    function SetDockOpen(v) { if (dockOpen !== v) { dockOpen = v; Render(); } }

    // Docked mode follows the message bar as it moves/grows, and switches to floating when it disappears.
    function Reposition() {
        if (!host || Dragging || document.hidden || !IsDocked()) return;
        const anc = FindAnchor(), has = !!anc && anc.box.left >= 70;
        if (has !== dockedNow) Render(); else if (has) ApplyPos(host);
    }

    function Render() {
        if (!rootEl || Dragging) return;
        const anc = IsDocked() && FindAnchor();
        dockedNow = !!anc && anc.box.left >= 70;
        if (dockedNow) {
            rootEl.innerHTML = !dockOpen
                ? (lastState ? PillHtml(lastState) : PillStatusHtml(lastError))
                : (lastError && !lastState ? ErrorHtml(lastError) : !lastState ? LoadingHtml() : ExpandedHtml(lastState));
        } else {
            const collapsed = LoadValue(COLLAPSE_KEY, false);
            rootEl.innerHTML = lastError && !lastState ? ErrorHtml(lastError) : !lastState ? LoadingHtml() : collapsed ? PillHtml(lastState) : ExpandedHtml(lastState);
        }
        WireEvents();
        ApplyPos(host);
    }

    function Tick() {
        if (!rootEl || Dragging) return;
        rootEl.querySelectorAll('em[data-reset]').forEach((em) => {
            const iso = em.getAttribute('data-reset');
            em.textContent = Humanize(iso);
            const t = new Date(iso).getTime();
            if (!isNaN(t) && t <= Date.now() && !RefreshedResets.has(iso)) { RefreshedResets.add(iso); ScheduleRefresh(); }
        });
        rootEl.querySelectorAll('em[data-updated]').forEach((em) => { em.textContent = AgoText(Number(em.getAttribute('data-updated'))); });
    }

    function WireEvents() {
        const refresh = rootEl.querySelector('.refresh');
        if (refresh) refresh.addEventListener('click', (e) => { e.stopPropagation(); refresh.classList.add('spinning'); RefreshNow(); });
        const x = rootEl.querySelector('.x');
        if (x) x.addEventListener('click', (e) => { e.stopPropagation(); if (dockedNow) SetDockOpen(false); else SetCollapsed(true); });
        const retry = rootEl.querySelector('.retry');
        if (retry) retry.addEventListener('click', (e) => { e.stopPropagation(); RefreshNow(); });
        const header = rootEl.querySelector('.ed-top');
        if (header) MakeDraggable(host, header, null);
        const pill = rootEl.querySelector('.card.collapsed');
        if (pill && (lastState || dockedNow)) MakeDraggable(host, pill, () => (dockedNow ? SetDockOpen(true) : SetCollapsed(false)));
    }

    async function RefreshNow() {
        if (inFlight) return;
        inFlight = true;
        try {
            lastState = await BuildState();
            lastError = null;
            lastFetchAt = Date.now();
        } catch (e) {
            lastError = e && (e.status === 401 || e.status === 403) ? 'Not logged in' : (e && e.message) || 'Unknown error';
        } finally {
            inFlight = false;
            Render();
        }
    }

    function RefreshIfStale() {
        if (!document.hidden && Date.now() - lastFetchAt >= STALE_MS) RefreshNow();
    }

    function Mount() {
        host = document.createElement('div');
        host.id = 'cut-host';
        host.style.cssText = 'position:fixed;z-index:2147483600;';
        shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = CSS;
        rootEl = document.createElement('div');
        rootEl.className = 'cut-root';
        shadow.append(style, rootEl);
        document.body.appendChild(host);
        ApplyPos(host);
        ApplyHidden();
        if (!document.getElementById('cut-fonts')) {
            const link = document.createElement('link');
            link.id = 'cut-fonts';
            link.rel = 'stylesheet';
            link.href = FONTS_HREF;
            document.head.appendChild(link);
        }
    }

    function ObserveBody() {
        new MutationObserver(() => {
            if (host && !document.body.contains(host)) { document.body.appendChild(host); ApplyPos(host); }
        }).observe(document.body, { childList: true });
    }

    let resizeTimer = null;
    function OnResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => (IsDocked() ? Reposition() : ApplyPos(host)), 150); }

    function RegisterMenu() {
        GM_registerMenuCommand('Refresh now', () => RefreshNow());
        GM_registerMenuCommand('Toggle collapsed', () => (dockedNow ? SetDockOpen(!dockOpen) : SetCollapsed(!LoadValue(COLLAPSE_KEY, false))));
        GM_registerMenuCommand('Dock to message bar (reset position)', () => { GM_deleteValue(POS_KEY); dockOpen = false; Render(); });
        GM_registerMenuCommand('Hide / show widget', () => { SaveValue(HIDDEN_KEY, !LoadValue(HIDDEN_KEY, false)); ApplyHidden(); });
    }

    function Init() {
        if (document.getElementById('cut-host')) return;
        Mount();
        Render();
        RefreshNow();
        setInterval(RefreshIfStale, POLL_MS);
        setInterval(Tick, TICK_MS);
        ObserveBody();
        RegisterMenu();
        window.addEventListener('resize', OnResize);
        setInterval(Reposition, 300);
        // Docked card closes on outside click or Esc, like a popover.
        document.addEventListener('pointerdown', (e) => { if (dockedNow && dockOpen && !e.composedPath().includes(host)) SetDockOpen(false); }, true);
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dockedNow && dockOpen) SetDockOpen(false); });
        document.addEventListener('visibilitychange', RefreshIfStale);
    }

    // Hook fetch at document-start so the first completion isn't missed; mount once the DOM exists.
    HookPageFetch();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', Init);
    else Init();
})();
