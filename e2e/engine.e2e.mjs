// Browser test: the real extension sends a campaign through the fake WhatsApp page.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { launch, sentMessages, call, until } from './harness.mjs';

let h;
before(async () => {
  h = await launch({ fake: { invalid: ['918765432109'] } });
});
after(async () => h?.close());

/** Loads contacts from CSV text via the same modules the dashboard uses. */
async function loadCsv(page, csv, template, settings = {}) {
  await page.evaluate(async ([text, tpl, set]) => {
    const { parseCSV } = await import('./csv-parser.js');
    const { detectColumns, buildContacts } = await import('./contacts.js');
    const parsed = parseCSV(text);
    const cols = detectColumns(parsed.headers, parsed.records);
    const source = { fileName: 'test.csv', headers: parsed.headers, ...cols };
    await chrome.runtime.sendMessage({ type: 'LOAD_CONTACTS', contacts: buildContacts(parsed.records, source), source });
    await chrome.runtime.sendMessage({ type: 'UPDATE_SETUP', patch: { template: tpl, settings: set } });
  }, [csv, template, settings]);
}

const campaign = (page) => call(page, 'GET_STATE').then((r) => r.campaign);

test('sends personalized messages one by one and records a number not on WhatsApp', async () => {
  const wa = await h.openWhatsApp();
  const dash = await h.context.newPage();
  await dash.goto(h.url('dashboard.html'));
  await loadCsv(dash,
    'Name,Phone,City\nAsha Test,919000000001,Hyderabad\nRavi Test,918765432109,Pune\nMeena Test,919000000003,Chennai\n',
    'Hello {Name} from {City}!',
    { delayBetween: 10, delayBeforeOpen: 0, delayBeforeSend: 0 });

  await call(dash, 'START');
  const done = await until(async () => {
    const c = await campaign(dash);
    return c.status === 'completed' && c;
  }, { timeout: 90000, message: 'campaign to complete' });

  const sent = await sentMessages(wa);
  assert.deepEqual(sent.map((s) => [s.phone, s.text]), [
    ['919000000001', 'Hello Asha Test from Hyderabad!'],
    ['919000000003', 'Hello Meena Test from Chennai!'],
  ]);
  assert.deepEqual(done.contacts.map((c) => c.status), ['Sent', 'Invalid Number', 'Sent']);
  assert.deepEqual(h.errors, [], 'no console errors');
});
