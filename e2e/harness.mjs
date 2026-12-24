// Launches Chromium with the built extension (dist/) and serves a fake
// WhatsApp Web page at https://web.whatsapp.com, so no real network or
// account is ever used. Requires: npm run build && npx playwright install chromium
import { chromium } from 'playwright';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FAKE_HTML = readFileSync(join(root, 'e2e', 'fake-whatsapp.html'), 'utf8');
export const WA = 'https://web.whatsapp.com/';

export async function launch({ fake = {}, headless = process.env.HEADED !== '1', viewport = { width: 1280, height: 860 }, colorScheme = 'light', locale = 'en-US' } = {}) {
  const extPath = join(root, 'dist');
  const userDataDir = mkdtempSync(join(tmpdir(), 'wa-ext-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium', // the full Chromium build supports extensions in headless mode
    headless,
    viewport,
    colorScheme,
    locale,
    args: [`--disable-extensions-except=${extPath}`, `--load-extension=${extPath}`],
  });

  const state = { fake: { ...fake } };
  await context.route('https://web.whatsapp.com/**', (route) => {
    const html = FAKE_HTML.replace('<script>', `<script>window.FAKE_CONFIG = ${JSON.stringify(state.fake)};</script>\n<script>`);
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
  });
  // Nothing else may leave the browser during tests.
  await context.route(/^https?:\/\/(?!web\.whatsapp\.com)/, (route) => route.abort());

  let [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const extensionId = new URL(worker.url()).host;

  const errors = [];
  const watch = (page) => {
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  };
  context.on('page', watch);

  return {
    context,
    worker,
    extensionId,
    errors,
    url: (path) => `chrome-extension://${extensionId}/${path}`,
    /** Changes the fake WhatsApp behaviour for pages loaded from now on. */
    setFake(patch) { Object.assign(state.fake, patch); },
    async openWhatsApp() {
      const page = await context.newPage();
      await page.goto(WA);
      await page.waitForSelector('#pane-side, div[data-ref]');
      return page;
    },
    async close() {
      await context.close();
      try { rmSync(userDataDir, { recursive: true, force: true }); } catch { /* Windows may hold files briefly */ }
    },
  };
}

/** Messages the fake WhatsApp page recorded as sent. */
export const sentMessages = (waPage) => waPage.evaluate(() => JSON.parse(localStorage.getItem('fake.sent') || '[]'));

/** Sends a command to the background worker from an extension page, like the UI does. */
export const call = (page, type, payload = {}) => page.evaluate(([t, p]) => chrome.runtime.sendMessage({ type: t, ...p }), [type, payload]);

/** Polls fn until it returns truthy. */
export async function until(fn, { timeout = 30000, interval = 200, message = 'condition' } = {}) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timed out waiting for ${message}`);
}

/** Loads contacts from CSV text via the same modules the dashboard uses. */
export async function loadCsv(page, csv, template, settings = {}) {
  await page.evaluate(async ([text, tpl, set]) => {
    const { parseCSV } = await import('./csv-parser.js');
    const { detectColumns, buildContacts } = await import('./contacts.js');
    const parsed = parseCSV(text);
    const cols = detectColumns(parsed.headers, parsed.records);
    const source = { fileName: 'test.csv', headers: parsed.headers, ...cols };
    const r = await chrome.runtime.sendMessage({ type: 'LOAD_CONTACTS', contacts: buildContacts(parsed.records, source), source });
    if (!r.ok) throw new Error(r.error);
    await chrome.runtime.sendMessage({ type: 'UPDATE_SETUP', patch: { template: tpl, settings: set } });
  }, [csv, template, settings]);
}

export const getCampaign = (page) => call(page, 'GET_STATE').then((r) => r.campaign);

/** Fast timings for tests (the minimum pace is 10 s). */
export const FAST = { delayBetween: 10, delayBeforeOpen: 0, delayBeforeSend: 0 };
