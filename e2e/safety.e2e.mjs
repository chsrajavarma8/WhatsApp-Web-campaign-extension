// Browser tests for the two safety rules: never send to the wrong chat, and
// never message a contact twice after a closed tab or an extension restart.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { launch, sentMessages, call, until, loadCsv, getCampaign, FAST } from './harness.mjs';

let h;
before(async () => { h = await launch(); });
after(async () => h?.close());

const CSV = 'Name,Phone\nAsha Test,919000000001\nRavi Test,919000000002\n';

async function fresh(fake) {
  for (const p of h.context.pages()) await p.close();
  h.setFake({ invalid: [], wrongChat: {}, sendDelayMs: 150, ...fake });
  const wa = await h.openWhatsApp();
  await wa.evaluate(() => localStorage.removeItem('fake.sent'));
  const dash = await h.context.newPage();
  await dash.goto(h.url('dashboard.html'));
  await call(dash, 'STOP');
  await loadCsv(dash, CSV, 'Hello {Name}', FAST);
  return { wa, dash };
}

test('if WhatsApp opens a different chat, nothing is sent and the campaign pauses', async () => {
  const { wa, dash } = await fresh({ wrongChat: { 919000000001: '919555555555' } });
  await call(dash, 'START');
  const c = await until(async () => { const x = await getCampaign(dash); return x.status === 'paused' && x; }, { message: 'pause' });
  assert.equal(c.lastErrorCode, 'WRONG_CHAT');
  assert.equal(c.contacts[0].status, 'Pending');
  assert.deepEqual(await sentMessages(wa), [], 'no message to anyone');
});

test('closing the WhatsApp tab right after Send: contact is Unconfirmed and never sent twice', async () => {
  const { wa, dash } = await fresh({ sendDelayMs: 4000 });
  await call(dash, 'START');
  await until(async () => (await getCampaign(dash)).contacts[0].stage === 'sending', { message: 'send click' });
  await wa.close();
  const c = await until(async () => { const x = await getCampaign(dash); return x.status === 'paused' && x; }, { message: 'pause' });
  assert.equal(c.contacts[0].status, 'Unconfirmed');

  const wa2 = await h.openWhatsApp();
  await call(dash, 'RESUME');
  const done = await until(async () => { const x = await getCampaign(dash); return x.status === 'completed' && x; }, { timeout: 60000, message: 'completion' });
  assert.deepEqual(done.contacts.map((x) => x.status), ['Unconfirmed', 'Sent']);
  assert.deepEqual((await sentMessages(wa2)).map((m) => m.phone), ['919000000002'], 'Asha is not messaged again');
});

test('service worker killed in the middle of a send: contact is Unconfirmed and never sent twice', async () => {
  const { wa, dash } = await fresh({ sendDelayMs: 4000 });
  await call(dash, 'START');
  await until(async () => (await getCampaign(dash)).contacts[0].stage === 'sending', { message: 'send click' });
  // Chrome stops idle MV3 workers at any time; simulate that crash exactly here.
  const cdp = await h.context.newCDPSession(dash);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  // The next command wakes a fresh worker, which recovers from storage.
  const done = await until(async () => { const x = await getCampaign(dash).catch(() => null); return x?.status === 'completed' && x; }, { timeout: 60000, message: 'completion' });
  assert.deepEqual(done.contacts.map((x) => x.status), ['Unconfirmed', 'Sent']);
  await new Promise((r) => setTimeout(r, 4500)); // let the first (pre-crash) click land in the fake page
  const phones = (await sentMessages(wa)).map((m) => m.phone);
  assert.equal(phones.filter((p) => p === '919000000001').length, 1, 'Asha got exactly one message');
  assert.equal(phones.filter((p) => p === '919000000002').length, 1);
});
