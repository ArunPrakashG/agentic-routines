import type { Locator } from '@agentic-routines/core';
import { byRef, visible } from './dom';

// Showing a person how to do something themselves: the page dims around one thing at a time, and a card beside it says what to
// do there. The page stays theirs to use. It goes on when they click the thing, or press Next. Like the hand-over card it
// sits in a closed shadow root and only real clicks count, and it never reads or reports what they type.

const CSS = `
:host{all:initial;--ink:#14131f;--soft:#4a4b5c;--card:#fff;--line:rgba(20,19,31,.16);--accent:#3530e0;--on:#fff;--quiet:#eeeff4}
*{box-sizing:border-box}
.hole{position:absolute;left:0;top:0;border-radius:8px;box-shadow:0 0 0 200vmax rgba(20,19,31,.46);opacity:0;transition:opacity .24s cubic-bezier(.2,.8,.2,1)}
.hole.on{opacity:1}
.hole::before{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:0 0 0 2px #fff,0 0 0 5px var(--accent)}
.hole::after{content:"";position:absolute;inset:-5px;border-radius:12px;border:3px solid var(--accent);animation:call 2s cubic-bezier(.2,.8,.2,1) infinite}
@keyframes call{from{opacity:.9;transform:none}70%,to{opacity:0;transform:scale(var(--gx,1.08),var(--gy,1.3))}}
.card{position:absolute;left:0;top:0;width:304px;max-width:calc(100vw - 24px);padding:14px 16px 12px;border-radius:12px;background:var(--card);color:var(--ink);border:1px solid var(--line);box-shadow:0 8px 28px rgba(20,19,31,.32);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;pointer-events:auto}
.tip{position:absolute;width:12px;height:12px;background:var(--card);border:1px solid var(--line);border-right:0;border-bottom:0}
.who{margin:0 0 6px;font-size:12px;color:var(--soft)}
.say{margin:0;overflow-wrap:anywhere;font-size:15px}
.how{margin:6px 0 0;font-size:12px;color:var(--soft)}
.row{display:flex;align-items:center;gap:8px;margin-top:12px}
.row .stop{margin-right:auto}
button{min-height:36px;padding:0 14px;border:0;border-radius:8px;background:var(--quiet);color:var(--ink);font:600 13px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer}
button.stop{padding:0 10px 0 0;background:none;color:var(--soft);font-weight:500}
button.next{background:var(--accent);color:var(--on)}
button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (pointer:coarse){button{min-height:44px}}
@media (prefers-color-scheme:dark){:host{--ink:#ecebf5;--soft:#a9a8bd;--card:#1c1b28;--line:rgba(255,255,255,.18);--accent:#9d99ff;--on:#0e0d16;--quiet:#2b2a3b}}
@media (prefers-reduced-motion:reduce){.hole{transition:none}.hole::after{animation:none;opacity:0}}
`;
// A click that lands in the moment a step appears was meant for what was there before.
const SETTLE_MS = 400;
// Long enough for the page to answer a click before the next thing is pointed at.
const AFTER_CLICK_MS = 450;
const GONE_MS = 4000;
const LOOK_MS = 300;
const PAD = 6;
const GAP = 14;
const EDGE = 12;

export interface GuideStep {
  text: string;
  /** What to point at. The ref is only good in the document it was read from; what it looked like finds it again. */
  ref?: string;
  target?: Locator;
}
export interface GuideShow {
  nonce: string;
  by: string;
  steps: GuideStep[];
  /** Which one to start at. */
  at: number;
}
export type GuideEnd = 'done' | 'stopped' | 'gone';

let end: (() => void) | undefined;
export const hideGuide = () => end?.();

const CLICKED = 'a[href],button,summary,label,input[type=button],input[type=submit],input[type=reset],input[type=image],input[type=checkbox],input[type=radio],[role=button],[role=link],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=checkbox],[role=radio],[role=switch]';

export function showGuide(g: GuideShow, find: (target: Locator) => Element | undefined) {
  hideGuide();
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(CSS);
  root.adoptedStyleSheets = [sheet];
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  const hole = make('div', 'hole');
  const card = make('div', 'card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'How to do this');
  const tip = make('div', 'tip');
  const who = make('p', 'who');
  const say = make('p', 'say');
  say.setAttribute('aria-live', 'polite');
  const how = make('p', 'how');
  const row = make('div', 'row');
  const stop = make('button', 'stop', 'Stop');
  const back = make('button', 'back', 'Back');
  const next = make('button', 'next', 'Next');
  for (const b of [stop, back, next]) b.type = 'button';
  row.append(stop, back, next);
  card.append(tip, who, say, how, row);
  root.append(hole, card);
  // Above everything, including a page's own dialogs.
  host.setAttribute('popover', 'manual');
  const lay = 'all:initial;position:fixed;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;background:none;overflow:hidden;display:block;pointer-events:none;z-index:2147483647';
  host.style.cssText = lay;

  let at = g.at;
  let el: Element | undefined;
  let shownAt = 0;
  let lostAt = 0;
  let moving = false;
  let frame = 0;
  let over = false;
  let lookedAt = 0;

  /** The thing a step is about, looked for again when the page has drawn it anew. */
  const locate = (s: GuideStep) => {
    try {
      const it = s.ref ? byRef(s.ref) : undefined;
      if (it && visible(it)) return it;
    } catch {
      // Not there any more.
    }
    if (!s.target || Date.now() - lookedAt < LOOK_MS) return undefined;
    lookedAt = Date.now();
    return find(s.target);
  };

  // Everything outside a modal dialog is dead to clicks, so while one is open the card has to be in there too.
  const home = () => el?.closest('dialog[open]') ?? [...document.querySelectorAll('dialog:modal')].pop() ?? document.body ?? document.documentElement;
  const place = () => {
    const parent = home();
    if (host.parentNode !== parent) parent.append(host);
    try {
      if (!host.matches(':popover-open')) host.showPopover();
    } catch {
      // A browser without popovers: the z-index does what it can.
    }
  };

  const tell = (m: object) => void browser.runtime.sendMessage({ nonce: g.nonce, ...m }).catch(() => {});
  const finish = (why: GuideEnd) => {
    if (over) return;
    close();
    tell({ t: 'guide.end', why, at });
  };

  function close() {
    over = true;
    cancelAnimationFrame(frame);
    clearInterval(slow);
    window.removeEventListener('click', onClick, true);
    host.remove();
    if (end === close) end = undefined;
  }

  function show(i: number) {
    at = i;
    moving = false;
    shownAt = Date.now();
    lostAt = 0;
    const s = g.steps[i];
    lookedAt = 0;
    el = locate(s);
    who.textContent = g.steps.length > 1 ? `${g.by} · Step ${i + 1} of ${g.steps.length}` : g.by;
    say.textContent = s.text;
    back.style.display = i === 0 ? 'none' : '';
    next.textContent = i === g.steps.length - 1 ? 'Done' : 'Next';
    place();
    arrive();
    tell({ t: 'guide.step', at: i });
    draw();
  }

  /** Found it: bring it on screen and say what moves the guide on. */
  function arrive() {
    how.textContent = !el ? '' : el.matches(CLICKED) ? `Click it, or press ${next.textContent}.` : /^(input|textarea|select)$/i.test(el.tagName) || (el as HTMLElement).isContentEditable ? `Fill it in, then press ${next.textContent}.` : '';
    how.style.display = how.textContent ? '' : 'none';
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 80 || r.bottom > innerHeight - 80 || r.left < 0 || r.right > innerWidth) el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }

  function go(i: number) {
    if (i >= g.steps.length) finish('done');
    else show(i);
  }

  let drawn = '';
  function draw() {
    if (over) return;
    if (host.parentNode !== home()) place();
    const s = g.steps[at];
    if (s.target && !moving) {
      if (!el?.isConnected || !visible(el)) {
        el = locate(s);
        if (el) {
          place();
          arrive();
        } else {
          lostAt ||= Date.now();
          if (Date.now() - lostAt > GONE_MS) return finish('gone');
        }
      } else lostAt = 0;
    }
    const r = el?.isConnected ? el.getBoundingClientRect() : undefined;
    const box = r && r.width + r.height > 0 ? { x: r.x - PAD, y: r.y - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 } : undefined;
    const W = document.documentElement.clientWidth || innerWidth;
    const H = innerHeight;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const now = JSON.stringify([box, W, H, cw, ch]);
    if (now === drawn) return;
    drawn = now;
    hole.classList.toggle('on', !!box);
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
    if (!box) {
      card.style.transform = `translate(${Math.round(W - cw - 16)}px,16px)`;
      tip.style.display = 'none';
      return;
    }
    hole.style.transform = `translate(${box.x}px,${box.y}px)`;
    hole.style.width = `${box.w}px`;
    hole.style.height = `${box.h}px`;
    // The call to look here grows by the same few pixels whatever the shape.
    hole.style.setProperty('--gx', String(1 + 20 / box.w));
    hole.style.setProperty('--gy', String(1 + 20 / box.h));
    const mid = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    // Under it, else over it, else beside it: the first with room. With none, the bottom of the screen, on top of it.
    const side = box.y + box.h + GAP + ch + EDGE <= H ? 'under' : box.y - GAP - ch >= EDGE ? 'over' : box.x + box.w + GAP + cw + EDGE <= W ? 'right' : box.x - GAP - cw >= EDGE ? 'left' : 'none';
    const upright = side === 'under' || side === 'over' || side === 'none';
    const x = clamp(upright ? mid.x - Math.min(cw / 2, 60) : side === 'right' ? box.x + box.w + GAP : box.x - GAP - cw, EDGE, W - cw - EDGE);
    const y = clamp(side === 'under' ? box.y + box.h + GAP : side === 'over' ? box.y - GAP - ch : side === 'none' ? H - ch - EDGE : mid.y - ch / 2, EDGE, H - ch - EDGE);
    card.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
    const seen = box.y + box.h > 0 && box.y < H && side !== 'none';
    tip.style.display = seen ? '' : 'none';
    if (seen) {
      const tx = clamp(mid.x - x - 7, 14, cw - 28);
      const ty = clamp(mid.y - y - 7, 14, ch - 28);
      const turn = { under: 45, over: 225, right: -45, left: 135 }[side as 'under' | 'over' | 'right' | 'left'];
      Object.assign(tip.style, { left: `${side === 'right' ? -7 : side === 'left' ? cw - 7 : tx}px`, top: `${side === 'under' ? -7 : side === 'over' ? ch - 7 : ty}px`, transform: `rotate(${turn}deg)` });
    }
  }

  const real = (fn: () => void) => (e: MouseEvent) => {
    if (e.isTrusted && !moving && Date.now() - shownAt >= SETTLE_MS) fn();
  };
  stop.addEventListener('click', real(() => finish('stopped')));
  back.addEventListener('click', real(() => go(at - 1)));
  next.addEventListener('click', real(() => go(at + 1)));

  // They did it. The page gets the click as usual, and a moment to act on it.
  function onClick(e: MouseEvent) {
    if (!e.isTrusted || moving || !el || !el.matches(CLICKED) || !e.composedPath().includes(el)) return;
    moving = true;
    const i = at;
    // Said now, since the page may be leaving.
    tell({ t: 'guide.step', at: i + 1 });
    setTimeout(() => !over && go(i + 1), AFTER_CLICK_MS);
  }
  window.addEventListener('click', onClick, true);

  const loop = () => {
    draw();
    if (!over) frame = requestAnimationFrame(loop);
  };
  // A window that is not being drawn has no frames, and what is pointed at can still go.
  const slow = setInterval(draw, 500);
  end = close;
  show(at);
  frame = requestAnimationFrame(loop);
}
