// The guide: the page points at one thing after another and a person does each. Started by e2e-guide.sh.
// The person's clicks and keys go through CDP, so the page sees them as real. The guide sits in a closed root, which only CDP can look into.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '../../packages/cli');
const SDK = `${CLI}/node_modules/@modelcontextprotocol/sdk/dist/esm`;
const { Client } = await import(`${SDK}/client/index.js`);
const { StdioClientTransport } = await import(`${SDK}/client/stdio.js`);
const CDP = 'http://127.0.0.1:9343';
const PAGE = 'http://127.0.0.1:8777/guide.html';

let failures = 0;
const check = (ok, what) => {
  console.log(ok ? '✓' : '✗', what);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const client = new Client({ name: 'claude-code', version: '2.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [`${CLI}/dist/index.js`, 'mcp'], env: { HOME: process.env.DEV_DIR, PATH: process.env.PATH, AGENTIC_ROUTINES_HOME: process.env.AGENTIC_ROUTINES_HOME } }));
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 900_000 });
  return { text: r.content.map((x) => x.text ?? `[${x.type}]`).join('\n'), error: !!r.isError };
};
const refFor = (outline, re) => outline.split('\n').find((l) => re.test(l))?.match(/(?:f\d+:)?ref_\d+/)?.[0];

/** One DevTools connection to the page, as node ids only hold within one. */
async function connect() {
  const t = (await (await fetch(`${CDP}/json/list`)).json()).find((x) => x.type === 'page' && x.url.includes('guide.html'));
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  const waiting = new Map();
  let id = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    waiting.get(m.id)?.(m.result ?? {});
  };
  return { send: (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); }), close: () => ws.close() };
}
let page;
const js = async (expression) => (await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;

/** What the guide shows, by class: words and place. Nothing when there is none. */
async function guide() {
  const { root } = await page.send('DOM.getDocument', { depth: -1, pierce: true });
  const out = {};
  const words = (n) => (n.nodeType === 3 ? n.nodeValue : (n.children ?? []).map(words).join(''));
  const walk = async (n, inside) => {
    const cls = n.attributes?.[n.attributes.indexOf('class') + 1];
    if (inside && cls) {
      const box = (await page.send('DOM.getBoxModel', { nodeId: n.nodeId })).model?.border;
      if (box) out[cls.split(' ')[0]] = { text: words(n), x: box[0], y: box[1], w: box[2] - box[0], h: box[5] - box[1], on: cls };
    }
    for (const c of n.children ?? []) await walk(c, inside);
    for (const s of n.shadowRoots ?? []) await walk(s, s.shadowRootType === 'closed');
    if (n.contentDocument) await walk(n.contentDocument, false);
  };
  await walk(root, false);
  return out.say ? out : undefined;
}
const press = async (x, y) => {
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
};
const pressOn = async (cls) => {
  await sleep(450);
  const b = (await guide())[cls];
  await press(b.x + b.w / 2, b.y + b.h / 2);
  await sleep(200);
};
const boxOf = (id) => js(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
const clickOn = async (id) => {
  await sleep(450);
  const r = await boxOf(id);
  await press(r.x + r.w / 2, r.y + r.h / 2);
};
const around = (hole, r) => Math.abs(hole.x - (r.x - 6)) < 2 && Math.abs(hole.y - (r.y - 6)) < 2 && Math.abs(hole.w - (r.w + 12)) < 2;
const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
let shots = 0;
const picture = async (name) => {
  await sleep(300);
  writeFileSync(join(process.env.DEV_DIR, `guide-${++shots}-${name}.png`), Buffer.from((await page.send('Page.captureScreenshot')).data, 'base64'));
};
const until = async (fn, ms = 6000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true;
  return false;
};
const start = async (steps, address = PAGE) => {
  page?.close();
  await call('navigate', { url: address });
  page = await connect();
  const outline = (await call('read_page')).text;
  const asked = call('guide', { steps: steps.map(({ on, text }) => ({ text, ...(on ? { ref: refFor(outline, on) } : {}) })) });
  await until(guide);
  return asked;
};

// ---------- step by step ----------
{
  const asked = start([
    { on: /textbox.*Team name/i, text: 'Give your team a name people will recognise.' },
    { on: /button.*Save changes/i, text: 'Save it.' },
    { text: 'That is all. The new name shows for everyone.' },
  ]);
  await sleep(2500);
  let g = await guide();
  check(/Step 1 of 3/.test(g.who.text) && /Give your team/.test(g.say.text), `the card says the step: ${g.who.text}`);
  check(around(g.hole, await boxOf('name')), 'the light is on the field');
  check(apart(g.card, g.hole), 'and the card does not cover it');
  check(!g.back, 'there is no way back from the first step');
  check(/with the user: a guide is up/.test((await call('read_page')).text), 'no tool can touch the tab meanwhile');
  await picture('field');
  await clickOn('name');
  await page.send('Input.insertText', { text: 'Otters' });
  check((await js(`document.getElementById('name').value`)) === 'Otters', 'the person can use the page under it');
  await js(`[...document.querySelectorAll('[popover]')].forEach((e) => e.remove())`);
  await sleep(300);
  check(!!(await guide()), 'a page that takes the guide away gets it back');
  await pressOn('next');
  g = await guide();
  check(/Step 2 of 3/.test(g.who.text) && around(g.hole, await boxOf('save')), 'Next goes on to the next thing');
  await pressOn('back');
  check(/Step 1 of 3/.test((await guide()).who.text), 'Back goes back');
  await pressOn('next');
  await js(`redraw()`);
  await sleep(700);
  g = await guide();
  check(!!g && around(g.hole, await boxOf('save')), 'a page that draws the button again keeps its step');
  await js(`document.getElementById('save').click()`);
  await sleep(700);
  check(/Step 2 of 3/.test((await guide()).who.text), 'a click a script makes does not count');
  await picture('button');
  await clickOn('save');
  await sleep(800);
  g = await guide();
  check(/Step 3 of 3/.test(g.who.text), 'a real click on the thing goes on');
  check((await js(`document.getElementById('said').textContent`)) === 'Saved Otters', 'and the page got it');
  check(!/ on/.test(g.hole?.on ?? ''), 'a step about nothing on the page dims nothing');
  await picture('words');
  await pressOn('next');
  const said = (await asked).text;
  check(/to its end/.test(said), `the agent hears that it went to its end: ${said.slice(0, 120)}`);
  check(!/Otters/.test(said), 'and not what was typed');
  check(!(await guide()), 'the guide is gone');
  check(!/with the user/.test((await call('read_page')).text), 'and the tools work again');
}

// ---------- over a dialog, off the screen, on a phone ----------
{
  const asked = start([
    { on: /button.*Invite/, text: 'Open the invite form.' },
    { text: 'Type the address of the person who joins, then press Next.' },
    { on: /button.*Leave the team/, text: 'This is where you would leave the team. You do not have to press it.' },
  ]);
  await sleep(2500);
  await picture('corner');
  let g = await guide();
  check(apart(g.card, g.hole) && g.card.x + g.card.w <= (await js('innerWidth')), 'by the edge of the page the card stays on it');
  await clickOn('invite');
  await sleep(900);
  await picture('dialog');
  g = await guide();
  check(/Step 2 of 3/.test(g.who.text), 'a dialog the page opened does not hide the card');
  await js(`document.getElementById('ask').close()`);
  await sleep(300);
  await pressOn('next');
  await sleep(900);
  g = await guide();
  check(/Step 3 of 3/.test(g?.who.text ?? ''), 'and its buttons work');
  const low = await boxOf('low');
  check(low.y > 0 && low.y + low.h < (await js('innerHeight')) && around(g.hole, low), 'something further down is brought on screen');
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 2, mobile: true });
  await sleep(700);
  g = await guide();
  check(g.card.x >= 0 && g.card.x + g.card.w <= 360 && g.card.y >= 0 && g.card.y + g.card.h <= 640, 'on a phone the card fits');
  await js(`document.getElementById('low').scrollIntoView({ block: 'center' })`);
  await picture('phone');
  await page.send('Emulation.clearDeviceMetricsOverride');
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await picture('dark');
  await pressOn('stop');
  check(/stopped the guide at step 3/.test((await asked).text), 'Stop tells the agent where');
}

// ---------- on to another page ----------
{
  let asked = start([
    { on: /link.*Billing/, text: 'Open Billing.' },
    { text: 'Here are your invoices.' },
  ]);
  await sleep(2500);
  await clickOn('billing');
  check(await until(async () => /Step 2 of 2/.test((await guide())?.who.text ?? '')), 'the guide goes with the person to the next page');
  await pressOn('next');
  check(/to its end/.test((await asked).text), 'and ends there');

  asked = start([{ on: /link.*Billing/, text: 'Open Billing.' }]);
  await sleep(2500);
  await clickOn('billing');
  check(/to its end[\s\S]*billing/.test((await asked).text), 'a last click that leaves the page ends it');

  asked = start([{ on: /textbox.*Team name/i, text: 'Name it.' }, { on: /button.*Save changes/i, text: 'Save it.' }]);
  await sleep(2500);
  await js(`document.getElementById('slot').remove()`);
  await pressOn('next');
  check(/ended at step 2: what it points at is not on the page/.test((await asked).text), 'something that is gone ends it, and says at which step');
}

// ---------- waiting, and what is refused ----------
{
  await call('navigate', { url: PAGE });
  const outline = (await call('read_page')).text;
  const short = await call('guide', { steps: [{ text: 'Save it.', ref: refFor(outline, /button.*Save changes/i) }], wait_seconds: 5 });
  check(/still up after 5 s/.test(short.text) && !!(await guide()), 'a wait that runs out leaves the guide up');
  const again = call('guide', {});
  await sleep(500);
  await pressOn('next');
  check(/to its end/.test((await again).text), 'and a call with no steps waits on');
  check((await call('guide', {})).error, 'with no guide up it asks for steps');
  check((await call('guide', { steps: [{ text: 'x', ref: 'ref_99999' }] })).error, 'a ref that is not there is refused');
  const proposed = (await call('routine_propose', { name: 'shown', description: 'Shows it. Use when testing.' })).text;
  check(/Hand over: Save it\./.test(proposed), 'in a routine it is a hand-over that says the steps');
}

page.close();
await client.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
