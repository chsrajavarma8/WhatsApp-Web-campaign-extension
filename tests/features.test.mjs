// Campaign features: sending hours, do-not-contact list, skip recently
// messaged, scheduled start, attachments, and New campaign → History.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CampaignRunner, createEmptyCampaign, nextAllowedTime, sanitizeSettings } from '../campaign-manager.js';
import { createStore } from '../storage.js';
import { buildContacts } from '../contacts.js';
import { parseCSV } from '../csv-parser.js';
import { STATUS, CAMPAIGN_STATE, ERR, SCHEDULE_GRACE_MS } from '../constants.js';

const tick = () => new Promise((r) => setImmediate(r));
const DAY = 24 * 3600 * 1000;
const at = (h, m = 0, s = 0) => new Date(2026, 5, 15, h, m, s, 0).getTime(); // local time

function makeClock(t = at(10)) {
  const clock = { t };
  clock.now = () => clock.t;
  clock.sleep = async (ms) => { clock.t += ms; await tick(); };
  return clock;
}

/** Real storage.js store over an in-memory chrome.storage-like area. */
function memoryArea(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    get: async (key) => (key in data ? { [key]: structuredClone(data[key]) } : {}),
    set: async (obj) => { for (const [k, v] of Object.entries(obj)) data[k] = structuredClone(v); },
  };
}

const CSV = 'Name,Phone\nAsha,919000000001\nRavi,919000000002\nMeena,919000000003\n';
function campaign(settings = {}) {
  const { headers, records } = parseCSV(CSV);
  const c = createEmptyCampaign();
  c.contacts = buildContacts(records, { nameColumn: 'Name', phoneColumn: 'Phone' });
  c.source.headers = headers;
  c.template = 'Hi {Name}';
  c.settings = sanitizeSettings({ ...c.settings, delayBetween: 10, delayBeforeOpen: 0, delayBeforeSend: 0, ...settings });
  return c;
}

function makeDriver(clock) {
  const d = { sent: [] };
  d.sendMessage = async ({ phone, message, attachment, onBeforeSend }) => {
    await tick();
    await onBeforeSend?.();
    d.sent.push({ phone, message, attachment, at: clock.now() });
    return { ok: true, verified: true };
  };
  return d;
}

async function setup({ c = campaign(), area = memoryArea(), clock = makeClock(), deps = {} } = {}) {
  area.data.campaign = c;
  const store = createStore(area);
  const driver = makeDriver(clock);
  const runner = new CampaignRunner({ store, driver, sleep: clock.sleep, now: clock.now, ...deps });
  await runner.init();
  return { runner, driver, store, area, clock };
}

test('nextAllowedTime: inside the window is now; outside waits for the next start (local time)', () => {
  const s = { hoursEnabled: true, hoursStart: 9 * 60, hoursEnd: 20 * 60 };
  assert.equal(nextAllowedTime(at(10), s), 0);
  assert.equal(nextAllowedTime(at(8, 30), s), at(9));
  assert.equal(nextAllowedTime(at(20, 0), s), at(9) + DAY);
  assert.equal(nextAllowedTime(at(23), s), at(9) + DAY);
  assert.equal(nextAllowedTime(at(8), { ...s, hoursEnabled: false }), 0);
  const night = { hoursEnabled: true, hoursStart: 21 * 60, hoursEnd: 7 * 60 };
  assert.equal(nextAllowedTime(at(22), night), 0);
  assert.equal(nextAllowedTime(at(6), night), 0);
  assert.equal(nextAllowedTime(at(12), night), at(21));
});

test('outside sending hours the campaign waits, then sends inside the window', async () => {
  const clock = makeClock(at(19, 59, 50));
  const { runner, driver } = await setup({ clock, c: campaign({ hoursEnabled: true, hoursStart: 9 * 60, hoursEnd: 20 * 60, delayBetween: 30 }) });
  await runner.start();
  await runner.whenIdle();
  assert.equal(driver.sent.length, 3);
  assert.ok(driver.sent[0].at < at(20), 'first message before 20:00');
  for (const m of driver.sent.slice(1)) {
    const h = new Date(m.at).getHours();
    assert.ok(h >= 9 && h < 20, `sent at ${new Date(m.at).toTimeString()} must be within hours`);
  }
  assert.ok(driver.sent[1].at >= at(9) + DAY, 'second message waits for next morning');
});

test('do-not-contact numbers are skipped with a note, even if added after loading', async () => {
  const { runner, driver, store } = await setup();
  await store.addDoNotContact(['919000000002']);
  await runner.start();
  await runner.whenIdle();
  const c = runner.getState();
  assert.deepEqual(driver.sent.map((s) => s.phone), ['919000000001', '919000000003']);
  assert.equal(c.contacts[1].status, STATUS.SKIPPED);
  assert.equal(c.contacts[1].note, 'On the do-not-contact list');
  assert.deepEqual(await store.removeDoNotContact(['919000000002']), { removed: 1, total: 0 });
});

test('skip recently messaged: numbers messaged by another campaign within N days are skipped', async () => {
  const clock = makeClock();
  const area = memoryArea({ sentIndex: { 919000000001: { ts: clock.now() - 2 * DAY, campaignId: 'old' }, 919000000003: { ts: clock.now() - 10 * DAY, campaignId: 'old' } } });
  const { runner, driver, store } = await setup({ clock, area, c: campaign({ skipRecentDays: 7 }) });
  await runner.start();
  await runner.whenIdle();
  assert.deepEqual(driver.sent.map((s) => s.phone), ['919000000002', '919000000003']);
  assert.equal(runner.getState().contacts[0].note, 'Messaged 2 days ago');
  const index = await store.getSentIndex();
  assert.equal(index['919000000002'].campaignId, runner.getState().id, 'sends are recorded');
});

test('skip recently messaged is off by default', async () => {
  const clock = makeClock();
  const area = memoryArea({ sentIndex: { 919000000001: { ts: clock.now() - 1000, campaignId: 'old' } } });
  const { runner, driver } = await setup({ clock, area });
  await runner.start();
  await runner.whenIdle();
  assert.equal(driver.sent.length, 3);
});

test('scheduled start: waits for the alarm, then sends; cancel returns to not started', async () => {
  const alarms = [];
  const clock = makeClock();
  const { runner, driver } = await setup({ clock, deps: { onSchedule: (t) => alarms.push(t) } });
  const when = clock.now() + 3600 * 1000;
  await runner.schedule(when);
  assert.equal(runner.getState().status, CAMPAIGN_STATE.SCHEDULED);
  assert.deepEqual(alarms, [when]);
  await assert.rejects(runner.loadContacts({ contacts: [], source: {} }), /Cancel the scheduled start/);

  await runner.onScheduleAlarm(); // too early: ignored
  assert.equal(driver.sent.length, 0);
  clock.t = when;
  await runner.onScheduleAlarm();
  await runner.whenIdle();
  assert.equal(driver.sent.length, 3);

  const b = await setup({ deps: { onSchedule: (t) => alarms.push(t) } });
  await b.runner.schedule(b.clock.now() + 3600 * 1000);
  await b.runner.cancelSchedule();
  assert.equal(b.runner.getState().status, CAMPAIGN_STATE.IDLE);
  assert.equal(alarms.at(-1), null);
});

test('a scheduled start missed while the browser was closed waits for the user', async () => {
  const c = campaign();
  c.status = CAMPAIGN_STATE.SCHEDULED;
  const clock = makeClock();
  c.scheduledAt = clock.now() - SCHEDULE_GRACE_MS - 1000;
  const { runner, driver } = await setup({ c, clock });
  await runner.recover({ browserRestarted: true });
  assert.equal(runner.getState().status, CAMPAIGN_STATE.PAUSED);
  assert.equal(runner.getState().lastErrorCode, 'SCHEDULE_MISSED');
  assert.equal(driver.sent.length, 0);

  const c2 = campaign();
  c2.status = CAMPAIGN_STATE.SCHEDULED;
  c2.scheduledAt = clock.now() - 60000; // a minute late: start now
  const b = await setup({ c: c2, clock: makeClock(clock.now()) });
  await b.runner.recover({ browserRestarted: true });
  await b.runner.whenIdle();
  assert.equal(b.driver.sent.length, 3);
});

test('attachment is loaded and passed with every message; a missing file pauses the campaign', async () => {
  const files = { f1: { data: 'aGVsbG8=' } };
  const { runner, driver } = await setup({ deps: { getFile: async (id) => files[id] || null } });
  await runner.setAttachment({ id: 'f1', name: 'menu.pdf', type: 'application/pdf', size: 5 });
  await runner.start();
  await runner.whenIdle();
  assert.deepEqual(driver.sent[0].attachment, { name: 'menu.pdf', type: 'application/pdf', data: 'aGVsbG8=' });

  const b = await setup({ deps: { getFile: async () => null } });
  await b.runner.setAttachment({ id: 'gone', name: 'photo.jpg', type: 'image/jpeg', size: 9 });
  await b.runner.start();
  await b.runner.whenIdle();
  const c = b.runner.getState();
  assert.equal(c.status, CAMPAIGN_STATE.PAUSED);
  assert.equal(c.lastErrorCode, ERR.ATTACHMENT_MISSING);
  assert.equal(c.contacts[0].status, STATUS.PENDING);
  assert.equal(b.driver.sent.length, 0);
});

test('a message may be just an attachment (empty text)', async () => {
  const c = campaign();
  c.template = '';
  const { runner, driver } = await setup({ c, deps: { getFile: async () => ({ data: 'eA==' }) } });
  await runner.setAttachment({ id: 'f', name: 'a.png', type: 'image/png', size: 1 });
  await runner.start();
  await runner.whenIdle();
  assert.equal(driver.sent.length, 3);
});

test('completed campaigns are archived; New campaign archives and keeps settings', async () => {
  const archived = [];
  const { runner } = await setup({ c: campaign({ delayBetween: 120 }), deps: { archive: async (x) => archived.push(x) } });
  await runner.start();
  await runner.whenIdle();
  assert.equal(archived.length, 1);
  assert.equal(archived[0].status, CAMPAIGN_STATE.COMPLETED);
  const oldId = runner.getState().id;
  const fresh = await runner.newCampaign();
  assert.equal(archived.length, 2);
  assert.equal(archived[1].id, oldId, 'same id, so History updates rather than duplicates');
  assert.equal(fresh.contacts.length, 0);
  assert.equal(fresh.settings.delayBetween, 120);
  assert.notEqual(fresh.id, oldId);
});

test('visibleStats leaves empty rows of the file out of every count', async () => {
  const { visibleStats } = await import('../campaign-manager.js');
  const { STATUS } = await import('../constants.js');
  const campaign = { contacts: [
    { status: STATUS.PENDING }, { status: STATUS.INVALID, isEmpty: true }, { status: STATUS.SKIPPED, isEmpty: true }, { status: STATUS.INVALID }, { status: STATUS.SENT },
  ] };
  const s = visibleStats(campaign);
  assert.equal(s.total, 3);
  assert.equal(s.invalid, 1);
  assert.equal(s.pending, 1);
  assert.equal(s.percent, 67);
});
