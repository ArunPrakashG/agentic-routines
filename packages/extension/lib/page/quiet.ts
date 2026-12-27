import { dialogOn } from './dialogs';
import { heldBy, noteSpawned, sleep } from './tabs';

// Staying out of the person's way. Chrome asks the window manager for its window in three cases, and some window managers
// say yes and switch the person to it (Hyprland, sway, X11 ones): a press that reaches the tab a window shows, a tab or window
// opened by a page, and a new window, whether or not it was asked to stay in the background. A press in a tab behind another
// asks nothing, and neither does a background tab that this extension opens.

/** The person is in another window, or another program. */
async function elsewhere(windowId: number) {
  return !(await browser.windows.get(windowId).catch(() => ({ focused: true }))).focused;
}

/** Whether a press in this tab would bring the browser in front of what the person is doing. */
export async function wouldRaise(tabId: number) {
  const tab = await browser.tabs.get(tabId);
  return tab.active && (await elsewhere(tab.windowId));
}

let linux: Promise<boolean> | undefined;
/** On Linux the window manager can give focus to a new window, or to one that asks to be noticed, whatever the browser meant. */
export const windowsTakeFocus = () => (linux ??= browser.runtime.getPlatformInfo().then((p) => p.os === 'linux', () => false));

/**
 * Put another tab of the window in front, so that a press in this one asks for nothing. What comes back puts it in front
 * again. A tab another agent works in is left alone, and one the browser has unloaded would load again, so neither is used.
 */
async function stepBack(tabId: number): Promise<() => Promise<void>> {
  const { windowId } = await browser.tabs.get(tabId);
  const others = (await browser.tabs.query({ windowId })).filter((t) => t.id !== undefined && t.id !== tabId && !t.discarded && !heldBy(t.id) && !dialogOn(t.id));
  others.sort((a, b) => ((b as { lastAccessed?: number }).lastAccessed ?? 0) - ((a as { lastAccessed?: number }).lastAccessed ?? 0));
  const blank = others.length ? undefined : (await browser.tabs.create({ url: 'about:blank', active: false, windowId })).id;
  const front = blank ?? others[0].id!;
  await browser.tabs.update(front, { active: true });
  return async () => {
    // Showing a tab with a dialog open asks for the window too, so that waits for the answer.
    while (dialogOn(tabId)) await sleep(300);
    // The person may have picked another tab meanwhile. That one stays.
    const still = await browser.tabs.get(front).then((t) => t.active, () => false);
    if (still) await browser.tabs.update(tabId, { active: true }).catch(() => {});
    if (blank !== undefined) await browser.tabs.remove(blank).catch(() => {});
  };
}

interface Back {
  ready: Promise<() => Promise<void>>;
  uses: number;
  timer?: ReturnType<typeof setTimeout>;
}
const back = new Map<number, Back>();
// A double click is two presses. One step back does for both.
const LINGER_MS = 250;

/** Keep a tab behind another until the returned function is called. Does nothing for a tab whose presses raise nothing. */
export async function behindAnother(tabId: number): Promise<() => void> {
  let b = back.get(tabId);
  if (!b) {
    if (!(await wouldRaise(tabId))) return () => {};
    b = back.get(tabId) ?? { ready: stepBack(tabId), uses: 0 };
    back.set(tabId, b);
  }
  const held = b;
  clearTimeout(held.timer);
  held.uses++;
  const restore = await held.ready;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--held.uses) return;
    held.timer = setTimeout(() => {
      back.delete(tabId);
      void restore();
    }, LINGER_MS);
  };
}

type Opened = { id: number; url?: string; close?: boolean };

/**
 * In the page: tabs it opens are told to the extension instead of opened, for a while. Runs in the page's own world, since that
 * is where window.open is. What it is told can only open what the page could have opened anyway.
 */
function catchOpens(key: string, ms: number) {
  const w = window as any;
  const queue: Opened[] = [];
  let wake: (() => void) | undefined;
  let until = Date.now() + ms;
  let ids = 0;
  const native = window.open;
  const tell = (o: Opened) => {
    queue.push(o);
    wake?.();
  };
  const address = (url: unknown) => {
    try {
      const u = new URL(String(url), document.baseURI);
      return /^https?:$/.test(u.protocol) ? u.href : undefined;
    } catch {
      return undefined;
    }
  };
  // A name can be a frame of this page, and then nothing new opens.
  const isNew = (name: string) => {
    if (!name || /^_(self|top|parent)$/i.test(name)) return false;
    return /^_blank$/i.test(name) || ![...document.querySelectorAll('iframe, frame')].some((f) => (f as HTMLIFrameElement).name === name);
  };

  const patched = function (this: unknown, url?: unknown, name?: unknown, features?: unknown) {
    const how = String(features ?? '');
    // Many pages open an empty tab first, so that the click still counts, and send it on a moment later.
    const blank = url === undefined || url === null || /^(about:blank)?$/i.test(String(url).trim());
    const to = blank ? 'about:blank' : address(url);
    // A sized window is usually a sign-in, which answers to the page that opened it. Only the browser can open that kind.
    if (!to || !isNew(String(name ?? '_blank')) || /(^|[,\s])(popup|width|height|innerwidth|innerheight|left|top|screenx|screeny)\b/i.test(how)) return native.apply(window, arguments as any);
    const id = ++ids;
    if (!blank) tell({ id, url: to });
    // Nothing can send on an empty tab the page has no hold of, so there is nothing to open.
    if (/\bno(opener|referrer)\b/i.test(how)) return null;
    // A stand-in for the new tab: a page takes null for a blocked popup, and may send the tab on or close it.
    until = Math.max(until, Date.now() + 30_000);
    let closed = false;
    // An empty tab the page writes into itself has to be the browser's own.
    let real: Window | null | undefined;
    const own = () => (real ??= native.call(window, 'about:blank', '_blank'));
    const go = (v: unknown) => {
      if (closed) return;
      const u = address(v);
      if (u && !real) return tell({ id, url: u });
      // A file the page made, say, which only a tab it opened can show.
      const w = blank ? own() : undefined;
      if (w) w.location.href = u ?? String(v);
    };
    const place = { get href() { return to; }, set href(v: unknown) { go(v); }, assign: go, replace: go, reload() {}, toString: () => to };
    return {
      get closed() { return real ? real.closed : closed; },
      close() { if (real) real.close(); else if (!closed) tell({ id, close: true }); closed = true; },
      get document() { return blank && !closed ? own()?.document : undefined; },
      focus() {}, blur() {}, postMessage() {}, opener: window, name: String(name ?? ''),
      get location() { return place; },
      set location(v: unknown) { go(v); },
    };
  };
  window.open = patched as typeof window.open;

  // A link that opens a tab, once the page has had its say about the click.
  const decide = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button) return;
    const a = e.composedPath().find((n) => n instanceof Element && n.matches('a[href], area[href]')) as HTMLAnchorElement | undefined;
    if (!a || a.hasAttribute('download') || !isNew(a.target || document.querySelector('base')?.target || '')) return;
    const to = typeof a.href === 'string' ? address(a.href) : undefined;
    if (!to) return;
    e.preventDefault();
    tell({ id: ++ids, url: to });
  };
  // One the page stops on the way up never gets to the window, so that is where it is decided.
  const first = (e: MouseEvent) => {
    for (const name of ['stopPropagation', 'stopImmediatePropagation'] as const)
      Object.defineProperty(e, name, {
        configurable: true,
        value() {
          decide(e);
          Event.prototype[name].call(e);
        },
      });
  };
  window.addEventListener('click', first, true);
  window.addEventListener('click', decide);

  const end = () => {
    if (window.open === patched) window.open = native;
    window.removeEventListener('click', first, true);
    window.removeEventListener('click', decide);
    delete w[key];
  };
  Object.defineProperty(w, key, {
    configurable: true,
    value: {
      more: () => (until = Math.max(until, Date.now() + ms)),
      async next() {
        while (!queue.length && Date.now() < until) await new Promise<void>((r) => { wake = r; setTimeout(r, 200); });
        const o = queue.shift();
        if (!o) end();
        return o ?? null;
      },
    },
  });
}

// Long enough for a page that asks its server where to go before it opens the tab.
const CATCH_MS = 3000;
const catching = new Map<string, string>();

/** Before input that could make a page open a tab, while the person is elsewhere: such a tab opens behind the others. */
export async function openBehind(tabId: number, frameId = 0): Promise<void> {
  const tab = await browser.tabs.get(tabId);
  if (!/^https?:/.test(tab.url ?? '') || !(await elsewhere(tab.windowId))) return;
  const target = { tabId, frameIds: [frameId] };
  const run = <A extends unknown[], R>(func: (...a: A) => R, args: A) =>
    browser.scripting.executeScript({ target, world: 'MAIN', func, args } as any).then((r) => r[0]?.result as Awaited<R> | undefined);
  const at = `${tabId}:${frameId}`;
  const now = catching.get(at);
  // Still there from the last click, unless the page has changed.
  if (now && (await run((k: string) => (window as any)[k]?.more(), [now]).catch(() => undefined))) return;
  const key = `_${crypto.randomUUID().replaceAll('-', '')}`;
  try {
    await run(catchOpens, [key, CATCH_MS]);
  } catch {
    // A page that takes no scripts opens its tabs itself.
    return;
  }
  catching.set(at, key);
  void (async () => {
    const tabs = new Map<number, number>();
    for (;;) {
      const o = await run((k: string) => (window as any)[k]?.next() as Promise<Opened | null>, [key]).catch(() => undefined);
      if (!o) break;
      const known = tabs.get(o.id);
      if (o.close) {
        if (known !== undefined) await browser.tabs.remove(known).catch(() => {});
      } else if (o.url && /^https?:/.test(o.url)) {
        if (known !== undefined) await browser.tabs.update(known, { url: o.url }).catch(() => {});
        else {
          const from = await browser.tabs.get(tabId).catch(() => undefined);
          const t = await browser.tabs.create({ url: o.url, active: false, ...(from ? { openerTabId: tabId, windowId: from.windowId, index: from.index + 1 } : {}) }).catch(() => undefined);
          if (t?.id === undefined) continue;
          tabs.set(o.id, t.id);
          // The browser says a tab opened before it says from where.
          noteSpawned(tabId, t.id, o.url);
        }
      }
    }
    if (catching.get(at) === key) catching.delete(at);
  })();
}
