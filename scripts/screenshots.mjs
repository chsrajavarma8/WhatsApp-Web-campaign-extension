// Makes the README screenshots in docs/screenshots with made-up contacts and
// the fake WhatsApp page from the browser tests. Nothing real is used.
// Run: npm run build && node scripts/screenshots.mjs
import { mkdirSync } from 'node:fs';
import { launch, call, FAST } from '../e2e/harness.mjs';

const OUT = new URL('../docs/screenshots/', import.meta.url);
mkdirSync(OUT, { recursive: true });
const file = (name) => new URL(name, OUT).pathname.replace(/^\/(\w:)/, '$1');

const NAMES = ['Asha Rao', 'Ravi Kumar', 'Meera Iyer', 'Kiran Das', 'Divya Nair', 'Arjun Mehta', 'Lakshmi Reddy', 'Suresh Pillai', 'Anita Joshi', 'Vikram Shah', 'Priya Menon', 'Rahul Verma'];
const CITIES = ['Hyderabad', 'Pune', 'Chennai', 'Vijayawada', 'Indore', 'Kochi'];
// 555 numbers are reserved for fiction; these are not real people.
let CSV = 'Name,Phone,City\n';
NAMES.forEach((n, i) => { CSV += `${n},+1 555 010 ${String(1000 + i).slice(-4)},${CITIES[i % CITIES.length]}\n`; });
CSV += 'Sam Lee,12345,Kochi\n';
const TEMPLATE = 'Hi {First Name}! 🎉 Your order from our {City} store is ready for pickup.\n\n*Show this message* at the counter. Thank you!';

async function session({ lang = 'en', dark = false, width = 1280, height = 860, loggedIn = true }, fn) {
  const h = await launch({ fake: { loggedIn, fastLinks: true }, viewport: { width, height }, colorScheme: dark ? 'dark' : 'light' });
  try {
    const wa = await h.openWhatsApp();
    const page = await h.context.newPage();
    await page.goto(h.url('dashboard.html'));
    await page.evaluate((l) => chrome.storage.local.set({ prefs: { lang: l, ownNumber: '+1 555 010 0999' } }), lang);
    await page.reload();
    await page.locator('.dropzone input[type=file]').setInputFiles({ name: 'customers.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    await page.locator('.table tbody tr').first().waitFor();
    await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    await fn({ h, page, wa });
    if (h.errors.length) throw new Error(h.errors.join('\n'));
  } finally {
    await h.close();
  }
}
const shot = async (page, name, full = false) => {
  await page.evaluate(() => { document.querySelectorAll('.toast').forEach((t) => t.remove()); document.activeElement?.blur(); });
  await page.screenshot({ path: file(name), fullPage: full });
  console.log('saved', name);
};
const go = async (page, view) => { await page.evaluate((v) => { location.hash = v; }, view); await page.waitForTimeout(600); };

await session({}, async ({ page }) => {
  await shot(page, 'contacts.png');
  await call(page, 'UPDATE_SETUP', { patch: { template: TEMPLATE } });
  await go(page, 'message');
  await shot(page, 'message.png');
  await go(page, 'send');
  await shot(page, 'send.png');
});

await session({ dark: true }, async ({ page }) => {
  await call(page, 'UPDATE_SETUP', { patch: { template: TEMPLATE, name: 'Pickup reminders', settings: { ...FAST, delayBetween: 60 } } });
  await go(page, 'send');
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: /Start sending/ }).click();
  await page.locator('.countdown').waitFor({ timeout: 60000 });
  await page.waitForTimeout(1200);
  await shot(page, 'sending-dark.png');
});

await session({ loggedIn: false }, async ({ page }) => {
  await call(page, 'UPDATE_SETUP', { patch: { template: TEMPLATE } });
  await go(page, 'test');
  await page.locator('.problem').waitFor({ timeout: 10000 });
  await shot(page, 'problem.png');
});

await session({ lang: 'hi', width: 360, height: 760 }, async ({ page }) => {
  await shot(page, 'mobile-hindi.png');
});
