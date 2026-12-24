// Safety guarantees: never message a contact twice after a crash, reload or
// closed tab, and never send when the open chat is not the intended number.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CampaignRunner, createEmptyCampaign, computeStats } from '../campaign-manager.js';
import { createWhatsAppDriver } from '../whatsapp-tab.js';
import { buildContacts } from '../contacts.js';
import { parseCSV } from '../csv-parser.js';
import { STATUS, CAMPAIGN_STATE, ERR, DEFAULT_SETTINGS } from '../constants.js';

const tick = () => new Promise((r) => setImmediate(r));

function makeClock() {
  const clock = { t: 1_700_000_000_000 };
  clock.now = () => clock.t;
  clock.sleep = async (ms) => { clock.t += ms; await tick(); };
  return clock;
}

function makeStore(initial) {
  let data = structuredClone(initial);
  return {
    getCampaign: async () => structuredClone(data),
    saveCampaign: async (c) => { data = structuredClone(c); },
    peek: () => data,
  };
}

const CSV = 'Name,Phone\nAsha,919000000001\nRavi,919000000002\nMeena,919000000003\n';
function campaign() {
  const { headers, records } = parseCSV(CSV);
  const c = createEmptyCampaign();
  c.contacts = buildContacts(records, { nameColumn: 'Name', phoneColumn: 'Phone' });
  c.source.headers = headers;
  c.template = 'Hi {Name}';
  c.settings = { ...c.settings, delayBetween: 10, delayBeforeOpen: 0, delayBeforeSend: 0 };
  return c;
}

/**
 * Fake driver following the real contract: onBeforeSend runs just before the
 * click. `script[phone]` can return a result after the click, or 'crash' to
 * stop forever right after onBeforeSend (as if the worker died mid-send).
 */
function makeDriver(script = {}) {
  const d = { sent: [] };
  d.sendMessage = async ({ phone, message, shouldContinue, onBeforeSend }) => {
    await tick();
    if (!shouldContinue()) return { aborted: true };
    const step = script[phone];
    if (step?.beforeClick) return step.beforeClick;
    await onBeforeSend?.();
    if (step === 'crash') return new Promise(() => {}); // never settles
    d.sent.push({ phone, message });
    return step?.afterClick || { ok: true, verified: true };
  };
  return d;
}

async function makeRunner(store, driver, clock = makeClock()) {
  const runner = new CampaignRunner({ store, driver, sleep: clock.sleep, now: clock.now });
  await runner.init();
  return runner;
}

async function waitUntil(fn) {
  for (let i = 0; i < 5000 && !fn(); i++) await tick();
  assert.ok(fn(), 'condition never became true');
}

test('a worker crash after the Send click marks the contact Unconfirmed and never re-sends it', async () => {
  const store = makeStore(campaign());
  const first = makeDriver({ 919000000002: 'crash' });
  const runner = await makeRunner(store, first);
  await runner.start();
  await waitUntil(() => store.peek().contacts[1].stage === 'sending');

  // The worker dies here. A new one boots from what was saved.
  const second = makeDriver();
  const revived = await makeRunner(store, second);
  await revived.recover({ browserRestarted: false });
  await revived.whenIdle();

  const saved = store.peek();
  assert.deepEqual(saved.contacts.map((c) => c.status), [STATUS.SENT, STATUS.UNCONFIRMED, STATUS.SENT]);
  assert.deepEqual(second.sent.map((s) => s.phone), ['919000000003'], 'Ravi is not messaged again');
  assert.match(saved.contacts[1].note, /Check the chat in WhatsApp/);
  assert.equal(computeStats(saved).unconfirmed, 1);
});

test('a crash before the Send click re-queues the contact, and it is sent exactly once', async () => {
  const c = campaign();
  c.status = CAMPAIGN_STATE.RUNNING;
  c.contacts[0].status = STATUS.PROCESSING;
  c.contacts[0].stage = 'opening';
  const store = makeStore(c);
  const driver = makeDriver();
  const runner = await makeRunner(store, driver);
  await runner.recover({ browserRestarted: false });
  await runner.whenIdle();
  assert.deepEqual(driver.sent.map((s) => s.phone), ['919000000001', '919000000002', '919000000003']);
});

test('after a browser restart a contact caught mid-send stays Unconfirmed, and Resume skips it', async () => {
  const c = campaign();
  c.status = CAMPAIGN_STATE.RUNNING;
  c.contacts[0].status = STATUS.PROCESSING;
  c.contacts[0].stage = 'sending';
  const store = makeStore(c);
  const driver = makeDriver();
  const runner = await makeRunner(store, driver);
  await runner.recover({ browserRestarted: true });
  assert.equal(store.peek().status, CAMPAIGN_STATE.PAUSED);
  assert.equal(store.peek().contacts[0].status, STATUS.UNCONFIRMED);
  await runner.resume();
  await runner.whenIdle();
  assert.deepEqual(driver.sent.map((s) => s.phone), ['919000000002', '919000000003']);
});

test('data saved by older versions (mid-send, no stage) is treated as Unconfirmed', async () => {
  const c = campaign();
  c.status = CAMPAIGN_STATE.RUNNING;
  c.contacts[0].status = STATUS.PROCESSING;
  delete c.contacts[0].stage;
  const store = makeStore(c);
  const runner = await makeRunner(store, makeDriver());
  await runner.recover({ browserRestarted: true });
  assert.equal(store.peek().contacts[0].status, STATUS.UNCONFIRMED);
});

test('tab closed after the click: Unconfirmed, campaign paused, not re-sent on Resume', async () => {
  const store = makeStore(campaign());
  const driver = makeDriver({ 919000000001: { afterClick: { ok: false, code: ERR.TAB_CLOSED, error: 'The WhatsApp Web tab was closed.', maybeSent: true } } });
  const runner = await makeRunner(store, driver);
  await runner.start();
  await runner.whenIdle();
  let saved = store.peek();
  assert.equal(saved.status, CAMPAIGN_STATE.PAUSED);
  assert.equal(saved.contacts[0].status, STATUS.UNCONFIRMED);
  assert.equal(saved.lastErrorCode, ERR.TAB_CLOSED);

  driver.sent.length = 0;
  await runner.resume();
  await runner.whenIdle();
  saved = store.peek();
  assert.deepEqual(driver.sent.map((s) => s.phone), ['919000000002', '919000000003']);
  assert.equal(saved.contacts[0].status, STATUS.UNCONFIRMED);
});

test('wrong chat open: nothing is sent, the campaign pauses and the contact stays Pending', async () => {
  const store = makeStore(campaign());
  const driver = makeDriver({ 919000000001: { beforeClick: { ok: false, code: ERR.WRONG_CHAT, error: 'The open chat is +919999999999, not +919000000001. Nothing was sent.' } } });
  const runner = await makeRunner(store, driver);
  await runner.start();
  await runner.whenIdle();
  const saved = store.peek();
  assert.equal(driver.sent.length, 0);
  assert.equal(saved.status, CAMPAIGN_STATE.PAUSED);
  assert.equal(saved.lastErrorCode, ERR.WRONG_CHAT);
  assert.equal(saved.contacts[0].status, STATUS.PENDING);
});

test('resolveUnconfirmed: "it was sent" marks Sent; "send again" queues it once more', async () => {
  const c = campaign();
  c.contacts[0].status = STATUS.UNCONFIRMED;
  c.contacts[1].status = STATUS.UNCONFIRMED;
  c.status = CAMPAIGN_STATE.STOPPED;
  const store = makeStore(c);
  const driver = makeDriver();
  const runner = await makeRunner(store, driver);
  assert.deepEqual(await runner.resolveUnconfirmed([c.contacts[0].id], true), { changed: 1 });
  await runner.resolveUnconfirmed([c.contacts[1].id], false);
  await runner.start();
  await runner.whenIdle();
  assert.deepEqual(driver.sent.map((s) => s.phone), ['919000000002', '919000000003']);
  assert.equal(store.peek().contacts[0].status, STATUS.SENT);
});

test('retryFailed never re-queues Unconfirmed contacts', async () => {
  const c = campaign();
  c.contacts[0].status = STATUS.UNCONFIRMED;
  c.contacts[1].status = STATUS.FAILED;
  const runner = await makeRunner(makeStore(c), makeDriver());
  assert.deepEqual(await runner.retryFailed(), { count: 1 });
  assert.equal(runner.getState().contacts[0].status, STATUS.UNCONFIRMED);
});

/* ---------------- driver ---------------- */

function fakeChrome({ sendNow }) {
  const order = [];
  const tab = { id: 3, active: true, url: 'https://web.whatsapp.com/' };
  const chromeApi = {
    tabs: {
      query: async () => [tab],
      get: async () => tab,
      update: async () => tab,
      sendMessage: async (id, msg) => {
        order.push(msg.type);
        if (msg.type === 'WA_PING') return { ok: true, pageId: 1, loginState: 'logged_in' };
        if (msg.type === 'WA_OPEN_CHAT') return { ok: true, verified: null, chatTitle: 'Asha' };
        if (msg.type === 'WA_SEND_NOW') return sendNow(msg);
        throw new Error(msg.type);
      },
    },
  };
  return { chromeApi, order };
}

const driverSend = (chromeApi, onBeforeSend) =>
  createWhatsAppDriver({ chromeApi, sleep: async () => {}, isOnline: () => true }).sendMessage({
    phone: '919000000001', message: 'Hi', settings: { ...DEFAULT_SETTINGS, delayBeforeSend: 0 },
    shouldContinue: () => true, wait: async () => true, onBeforeSend,
  });

test('driver: onBeforeSend runs before the click, and the click re-checks phone and chat title', async () => {
  let seen;
  const { chromeApi, order } = fakeChrome({ sendNow: (msg) => { seen = msg; return { ok: true }; } });
  const r = await driverSend(chromeApi, async () => order.push('onBeforeSend'));
  assert.equal(r.ok, true);
  assert.deepEqual(order.slice(-2), ['onBeforeSend', 'WA_SEND_NOW']);
  assert.equal(seen.phone, '919000000001');
  assert.equal(seen.chatTitle, 'Asha');
});

test('driver: a lost answer after the click is reported as maybe sent', async () => {
  const { chromeApi } = fakeChrome({ sendNow: () => Promise.reject(new Error('Receiving end does not exist')) });
  const r = await driverSend(chromeApi);
  assert.equal(r.ok, false);
  assert.equal(r.maybeSent, true);
});

test('driver: failures decided before the click are not "maybe sent"', async () => {
  for (const code of ['WRONG_CHAT', 'SEND_FAILED', 'COMPOSER_UNAVAILABLE']) {
    const { chromeApi } = fakeChrome({ sendNow: () => ({ ok: false, code, error: code }) });
    const r = await driverSend(chromeApi);
    assert.equal(r.code, code);
    assert.ok(!r.maybeSent, code);
  }
});
