// Every tool, with the person in another window: the browser may not take it from them. Started by e2e-focus.sh.
import { execFileSync, spawn } from 'node:child_process';
import { connect } from 'node:net';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '../../packages/cli');
const SDK = `${CLI}/node_modules/@modelcontextprotocol/sdk/dist/esm`;
const { Client } = await import(`${SDK}/client/index.js`);
const { StdioClientTransport } = await import(`${SDK}/client/stdio.js`);
const CDP = 'http://127.0.0.1:9341';
const SITE = 'http://127.0.0.1:8775';
const OURS = 'chrome-extension://fafmcnlaedchfncjiimcndjlfphdfkdo/';
const { HYPR_SIG: SIG, HYPR_SOCK: SOCK, DEV_DIR: DIR } = process.env;

let failures = 0;
const check = (ok, what) => {
  console.log(ok ? '✓' : '✗', what);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- the window manager ----------
const hypr = (...a) => execFileSync('hyprctl', ['-i', SIG, ...a], { encoding: 'utf8' });
const windows = () => JSON.parse(hypr('clients', '-j'));
const front = () => JSON.parse(hypr('activewindow', '-j')).class;
const events = [];
connect(`${process.env.XDG_RUNTIME_DIR}/hypr/${SIG}/.socket2.sock`).on('data', (d) => events.push(...String(d).split('\n').filter((l) => /^(activewindow>>|workspace>>|urgent>>|openwindow>>)/.test(l))));

const foot = spawn('foot', ['--app-id', 'person', 'sleep', '3600'], { env: { ...process.env, WAYLAND_DISPLAY: SOCK }, stdio: 'ignore' });
for (let i = 0; i < 50 && !windows().some((w) => w.class === 'person'); i++) await sleep(200);
const person = () => windows().find((w) => w.class === 'person');
const toPerson = async () => {
  hypr('dispatch', `hl.dsp.focus({ window = "address:${person().address}" })`);
  await sleep(250);
};
const focus = (w) => hypr('dispatch', `hl.dsp.focus({ window = "address:${w.address}" })`);
// The person is on workspace 2, the browser stays on 1.
focus(person());
hypr('dispatch', 'hl.dsp.window.move({ workspace = 2 })');
await sleep(300);
// The person has used the browser before. Without that, Chrome on Wayland has no input to ask for the window with.
const hand = (...a) => execFileSync('wlrctl', a, { env: { ...process.env, WAYLAND_DISPLAY: SOCK } });
const chrome = windows().find((w) => /chrom/i.test(w.class));
focus(chrome);
await sleep(300);
hand('pointer', 'move', '-10000', '-10000');
hand('pointer', 'move', String(chrome.at[0] + chrome.size[0] / 2), String(chrome.at[1] + chrome.size[1] / 2));
hand('pointer', 'click');
await sleep(300);
check(/chrom/i.test(front()), 'the person has used the browser');
await toPerson();
check(front() === 'person', 'and went back to their own window');
/** As someone who goes back and forth: a click in the browser, on nothing, and back. */
const usesBrowser = async () => {
  const w = windows().find((x) => x.address === chrome.address);
  focus(w);
  await sleep(150);
  hand('pointer', 'move', '-10000', '-10000');
  hand('pointer', 'move', String(w.at[0] + w.size[0] - 30), String(w.at[1] + w.size[1] - 30));
  hand('pointer', 'click');
  await sleep(100);
  await toPerson();
};

// ---------- the browser ----------
const open = async (name = 'claude-code') => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [`${CLI}/dist/index.js`, 'mcp'], env: { HOME: DIR, PATH: process.env.PATH, AGENTIC_ROUTINES_HOME: process.env.AGENTIC_ROUTINES_HOME } });
  const c = new Client({ name, version: '2.0.0' });
  await c.connect(transport);
  return c;
};
const callOn = async (c, name, args = {}) => {
  const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 90_000 });
  return { text: r.content.map((x) => x.text ?? `[${x.type}]`).join('\n'), error: !!r.isError };
};
const client = await open();
const call = (name, args) => callOn(client, name, args);
const refFor = (outline, re) => outline.split('\n').find((l) => re.test(l))?.match(/(?:f\d+:)?ref_\d+/)?.[0];
const read = async (args = {}) => (await call('read_page', args)).text;
async function cdp(target, method, params = {}) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  const out = await new Promise((res) => {
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id === 1) res(m);
    };
    ws.send(JSON.stringify({ id: 1, method, params }));
  });
  ws.close();
  return out.result;
}
const targets = async () => (await fetch(`${CDP}/json/list`)).json();
const inExtension = async (expression) => (await cdp((await targets()).find((x) => x.type === 'service_worker' && x.url.startsWith(OURS)), 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
const say = async (id) => (await cdp((await targets()).find((x) => x.type === 'page' && x.url.startsWith(SITE) && x.url.includes(at)), 'Runtime.evaluate', { expression: `document.getElementById('${id}')?.textContent`, returnByValue: true })).result.value;

// ---------- the check ----------
let at = '';
/** Do something, and say whether the person still has their window. What the page made of it is checked too. */
async function stays(what, fn, ok = (r) => !r?.error) {
  await usesBrowser();
  const from = events.length;
  let r;
  let threw;
  try {
    r = await fn();
  } catch (e) {
    threw = e.message;
  }
  await sleep(600);
  const seen = events.slice(from).filter((e) => !e.startsWith('activewindow>>person'));
  const kept = front() === 'person' && !seen.some((e) => /^(activewindow|workspace)>>/.test(e));
  check(kept, `${what}: the person keeps their window${kept ? '' : ` (${seen.join(' ')})`}`);
  const good = !threw && (await ok(r));
  check(good, `${what}: it works${good ? '' : `: ${threw ?? r?.text?.slice(0, 300)}`}`);
  if (process.env.VERBOSE && seen.length) console.log('   ', seen.join(' '));
  return r;
}
const go = async (page, args = {}) => {
  at = page;
  const r = await call('navigate', { url: `${SITE}/${page}`, ...args });
  return r;
};
const showTab = (id) => inExtension(`chrome.tabs.update(${id}, { active: true }).then(() => 1)`);

for (const where of ['behind another tab', 'in front in its window']) {
  const q = where.startsWith('behind') ? 'a' : 'b';
  console.log(`\n— the agent's tab is ${where}`);
  const nav = await stays('opening a page', () => go(`trusted.html?${q}`));
  const tab = Number(nav.text.match(/\(tab (\d+)\)/)?.[1]);
  if (q === 'b') await showTab(tab);
  let page = await read();
  await stays('a click on a button', () => call('click', { ref: refFor(page, /“Count me”/) }), async () => (await say('count')) === 'clicks 1');
  await stays('a click on a checkbox', () => call('click', { ref: refFor(page, /checkbox/) }), async () => (await say('c1-out')) === 'ticked');
  await stays('typing', () => call('type', { ref: refFor(page, /“Name”/), text: 'Asha' }), async () => (await say('name-out')) === 'name Asha');
  await stays('typing and Enter', () => call('type', { ref: refFor(page, /“Search”/), text: 'books', submit: true }), async () => (await say('form-out')) === 'sent books');
  await stays('a key', () => call('press', { key: 'Escape' }), async () => (await say('keys')) === 'keys Escape');
  await stays('a picture', () => call('screenshot', { full: true }));
  await stays('changing the size', () => call('resize_window', { width: 800, height: 700 }));
  await call('resize_window', { reset: true });

  await stays('going to another page', () => go(`pointer.html?${q}`));
  page = await read();
  await stays('a hover', () => call('hover', { ref: refFor(page, /“Files”/) }));
  await stays('a double click', () => call('click', { ref: refFor(page, /“Twice”/), count: 2 }), async () => (await say('dbl-out')) === 'dbl yes');
  await stays('a right click', () => call('click', { ref: refFor(page, /“Context”/), button: 'right' }), async () => (await say('ctx-out')) === 'ctx yes');
  await stays('a click with ctrl held', () => call('click', { ref: refFor(page, /“Held”/), modifiers: 'ctrl' }), async () => (await say('mod-out')) === 'mod ctrl');
  await call('scroll', { ref: refFor(page, /“Handle”/) });
  await stays('dragging a slider', () => call('drag', { ref: refFor(page, /“Handle”/), to_ref: refFor(page, /“Bin”/) }), async () => /handle [1-9]/.test(await say('handle-out')));
  await go(`pointer.html?${q}2`);
  await call('screenshot');
  await stays('a click on a point of a canvas', () => call('click', { x: 60, y: 60 }), async () => /board \d/.test(await say('board-out')));
  await stays('scrolling', () => call('scroll', { direction: 'down', amount: 5 }));

  await stays('Playwright code that clicks', () => call('execute', { code: "await page.locator('#dbl').dblclick(); return await page.locator('#dbl-out').textContent();" }), (r) => /dbl yes/.test(r.text));

  await go(`dialogs.html?${q}`);
  page = await read();
  await stays('a page that shows an alert', () => call('click', { ref: refFor(page, /“Show notice”/) }));
  await stays('answering it', () => call('dialog', { accept: true }));
  await stays('a link that opens a new tab', () => call('click', { ref: refFor(page, /“Open another”/) }), (r) => /opened a new tab/.test(r.text));
  await go(`dialogs.html?${q}2`);
  page = await read();
  await stays('a script that opens a tab', () => call('click', { ref: refFor(page, /“Open by script”/) }), (r) => /opened a new tab/.test(r.text));
  await go(`dialogs.html?${q}3`);
  page = await read();
  await stays('its tab, sent on by the page', () => call('click', { ref: refFor(page, /“Open, then send on”/) }), async () => (await sleep(1000), (await targets()).some((x) => x.url.endsWith('?senton'))));
  await go(`dialogs.html?${q}4`);
  page = await read();
  await stays('an empty tab, sent on by the page', () => call('click', { ref: refFor(page, /“Open empty, then send on”/) }), async () => (await sleep(1000), (await targets()).some((x) => x.url.endsWith('?fromempty'))));
  // These have to be the browser's own, or the page could not fill them, and a sign-in in a sized window could not answer.
  // They may take the person's window.
  for (const [button, title] of [['Open empty, then write', 'written by the page'], ['Open empty, then a made file', 'made by the page']]) {
    await toPerson();
    await call('click', { ref: refFor(page, new RegExp(`“${button}”`)) });
    await sleep(1200);
    check((await targets()).some((x) => x.title === title), `${button}: the page fills its tab`);
  }
  await toPerson();
  await call('click', { ref: refFor(page, /“Open a small window”/) });
  await sleep(1200);
  const small = (await targets()).find((x) => x.url.endsWith('?bywin'));
  check(small && (await cdp(small, 'Runtime.evaluate', { expression: '!!window.opener', returnByValue: true })).result.value, 'a small window can answer the page that opened it');
  await inExtension("chrome.tabs.query({}).then((ts) => chrome.tabs.remove(ts.filter((t) => /byw|bytab|senton|popup|fromempty/.test(t.url || '') || /^(written|made) by the page$/.test(t.title || '')).map((t) => t.id)))");
}

console.log('\n— more');
await stays('a new tab', () => go('trusted.html?n', { new_tab: true }));
const other = await open('codex');
await stays("a second agent's window", () => callOn(other, 'navigate', { url: `${SITE}/trusted.html?second` }));
await stays('its click', async () => {
  const p = (await callOn(other, 'read_page')).text;
  return callOn(other, 'click', { ref: refFor(p, /“Count me”/) });
});
await stays('a guide it shows', () => callOn(other, 'guide', { steps: [{ text: 'Count yourself in.' }], wait_seconds: 5 }), (r) => /still up/.test(r.text));
await stays('reading the tab it is on, which is refused', () => callOn(other, 'read_page'), (r) => /a guide is up/.test(r.text));
await stays('closing the tab with the guide up', () => callOn(other, 'close_tab'));
{
  const front = await callOn(other, 'navigate', { url: `${SITE}/trusted.html?again`, new_tab: true });
  const ref = refFor((await callOn(other, 'read_page')).text, /“Count me”/);
  await stays('a guide that points at a button', () => callOn(other, 'guide', { steps: [{ text: 'Count yourself in.', ref }], wait_seconds: 5 }), (r) => !front.error && /still up/.test(r.text));
  await stays('and closing that tab', () => callOn(other, 'close_tab'));
}
{
  // The same from a terminal, where every command is a connection of its own.
  const cli = async (...a) => {
    try {
      return { text: execFileSync(process.execPath, [`${CLI}/dist/index.js`, ...a, '--session', 'hand'], { encoding: 'utf8', env: { HOME: DIR, PATH: process.env.PATH, AGENTIC_ROUTINES_HOME: process.env.AGENTIC_ROUTINES_HOME }, stdio: ['ignore', 'pipe', 'pipe'] }), error: false };
    } catch (e) {
      return { text: `${e.stdout}${e.stderr}`, error: true };
    }
  };
  await stays('a page opened from a terminal', () => cli('navigate', `${SITE}/trusted.html?terminal`));
  const ref = refFor((await cli('read_page')).text, /“Count me”/);
  await stays('a guide from a terminal, and the command ending', async () => {
    const r = await cli('guide', '--steps', JSON.stringify([{ text: 'Count yourself in.', ref }]), '--wait_seconds', '5');
    await sleep(1500);
    return r;
  }, (r) => /still up/.test(r.text));
  await stays('the next command', () => cli('read_page'), (r) => /a guide is up/.test(r.text));
  await stays('and closing the tab', () => cli('close_tab'));
}
await stays('the second agent leaving', async () => (await other.close(), { error: false }));
const file = join(DIR, 'note.txt');
writeFileSync(file, 'x');
await go('upload.html');
let page = await read();
await stays('an upload', () => call('upload', { ref: refFor(page, /“Choose files”/), path: file }), async () => /note.txt/.test(await say('out')));
await stays('a recording', async () => (await call('recording', { action: 'start' }), await sleep(8000), call('recording', { action: 'stop' })));
await go('trusted.html?hand');
await stays('handing the tab over', () => call('handoff', { reason: 'Sign in, then click Done.', wait_seconds: 5 }));

foot.kill();
await client.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
