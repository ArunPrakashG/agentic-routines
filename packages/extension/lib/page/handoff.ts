import type { GuideEnd, GuideStep } from './guide';
import { windowsTakeFocus } from './quiet';
import { settings } from './settings';
import { ask } from './tabs';

// A tab handed to the person for a login, a code, a payment or a bot check. While it is theirs no tool and no replay can
// touch it, and nothing runs that costs anything: the call that asked only waits. A real click on the card or the toolbar
// button gives it back, and what they typed never reaches us.
// A guide is the same with more to show: the page points at one thing after another and says what to do there.

const MAX_REASON = 300;

export interface Handed {
  continued: boolean;
  how?: 'card' | 'toolbar' | 'guide';
  closed?: boolean;
  /** The wait ran out and the card is still up: asking again picks it up. */
  waiting?: boolean;
  /** A guide: the step they were on, counted from one, and why it ended if not at its end. */
  step?: number;
  left?: 'stopped' | 'gone';
}

interface Waiting {
  tabId: number;
  nonce: string;
  reason: string;
  by: string;
  session?: string;
  guide?: { steps: GuideStep[]; at: number; shown: boolean };
  done: Promise<Handed>;
  finish: (h: Handed) => void;
}
const waiting = new Map<number, Waiting>();
let changed: (tabId: number, reason?: string) => void = () => {};
/** Told when a hand-over starts or ends, for the badge and notifications. */
export const onHandoffChange = (fn: typeof changed) => void (changed = fn);

export const handedOver = (tabId: number) => waiting.has(tabId);
export const guiding = (tabId: number) => !!waiting.get(tabId)?.guide;
export const handedTo = (session?: string) => [...waiting.values()].find((w) => w.session === session)?.tabId;

async function show(w: Waiting) {
  const g = w.guide;
  if (g) {
    // The last click left the page, and there is nothing more to show.
    if (g.at >= g.steps.length) return void close(w.tabId, { continued: true, how: 'guide', step: g.steps.length });
    // A ref means something else in the next document.
    const steps = g.shown ? g.steps.map(({ text, target }) => ({ text, target })) : g.steps;
    g.shown = true;
    return void (await ask(w.tabId, { t: 'guide', show: { nonce: w.nonce, by: w.by, steps, at: g.at } }).catch(() => {}));
  }
  const tab = await browser.tabs.get(w.tabId);
  let origin = tab.url ?? '';
  try {
    origin = new URL(origin).origin;
  } catch {
    // Shown as it is.
  }
  await ask(w.tabId, { t: 'card', show: { nonce: w.nonce, origin, reason: w.reason, by: w.by } }).catch(() => {
    // A restricted page cannot show it. The toolbar button still works, and the badge says WAIT.
  });
}

/** Give the tab to the person. Resolves when they give it back, the tab closes or `waitMs` runs out, which leaves the card up. */
export function handOver(tabId: number, o: { reason: string; by: string; session?: string; waitMs: number; guide?: GuideStep[] }): Promise<Handed> {
  // New steps start a guide over.
  if (o.guide && waiting.get(tabId)?.guide) close(tabId, { continued: false });
  let w = waiting.get(tabId);
  if (!w) {
    let finish!: (h: Handed) => void;
    const done = new Promise<Handed>((res) => (finish = res));
    w = { tabId, nonce: crypto.randomUUID(), reason: o.reason.slice(0, MAX_REASON), by: o.by, session: o.session, guide: o.guide && { steps: o.guide, at: 0, shown: false }, done, finish };
    waiting.set(tabId, w);
    changed(tabId, w.reason);
    void show(w);
    if (settings().handoffNotifications) {
      void browser.notifications?.create(`handoff-${tabId}`, { type: 'basic', iconUrl: browser.runtime.getURL('/icon/128.png'), title: w.guide ? `${w.by} is showing you how` : `${w.by} needs you`, message: w.guide?.steps[0].text ?? w.reason }).catch(() => {});
    }
    // They have to be able to see it. A flash, not a stolen window: they may be busy somewhere else. Where a flash would steal
    // it, the notification is what tells them.
    void browser.tabs
      .update(tabId, { active: true })
      .then(async (t) => t && !(await windowsTakeFocus()) && browser.windows.update(t.windowId, { drawAttention: true }))
      .catch(() => {});
  }
  return Promise.race([w.done, new Promise<Handed>((res) => setTimeout(() => res({ continued: false, waiting: true }), o.waitMs))]);
}

function close(tabId: number, h: Handed) {
  const w = waiting.get(tabId);
  if (!w) return false;
  waiting.delete(tabId);
  w.finish(h);
  changed(tabId);
  void ask(tabId, w.guide ? { t: 'guide', show: null } : { t: 'card', show: null }).catch(() => {});
  return true;
}

/** The click on the card, as the content script of the tab's top document reports it. Anything else is not a click on the card. */
export function fromCard(sender: { id?: string; tab?: { id?: number }; frameId?: number }, nonce: unknown) {
  const tabId = sender.tab?.id;
  if (sender.id !== browser.runtime.id || tabId === undefined || sender.frameId !== 0) return;
  if (waiting.get(tabId)?.nonce === nonce) close(tabId, { continued: true, how: 'card' });
}

/** What the guide says about itself: the step it is on, or that it is over. */
export function fromGuide(sender: { id?: string; tab?: { id?: number }; frameId?: number }, m: { t: string; nonce?: unknown; at?: unknown; why?: GuideEnd }) {
  const tabId = sender.tab?.id;
  if (sender.id !== browser.runtime.id || tabId === undefined || sender.frameId !== 0) return;
  const w = waiting.get(tabId);
  if (!w?.guide || w.nonce !== m.nonce) return;
  if (typeof m.at === 'number') w.guide.at = m.at;
  if (m.t !== 'guide.end') return;
  const step = Math.min(w.guide.at + 1, w.guide.steps.length);
  close(tabId, { continued: true, how: 'guide', step, ...(m.why === 'done' ? {} : { left: m.why }) });
}

export function fromToolbar(tabId: number) {
  const g = waiting.get(tabId)?.guide;
  return close(tabId, { continued: true, how: 'toolbar', ...(g ? { step: Math.min(g.at + 1, g.steps.length), left: 'stopped' as const } : {}) });
}
/** A replay was stopped or a session ended: nobody is waiting for it now. */
export const cancelHandoff = (tabId: number) => close(tabId, { continued: false });
export function cancelSession(session: string) {
  for (const w of waiting.values()) if (w.session === session) close(w.tabId, { continued: false });
}

export function watchHandoffs() {
  browser.tabs.onRemoved.addListener((tabId) => void close(tabId, { continued: false, closed: true }));
  // A login moves between pages, and each new document starts without the card.
  browser.tabs.onUpdated.addListener((tabId, info) => {
    const w = waiting.get(tabId);
    if (w && info.status === 'complete') void show(w);
  });
}
