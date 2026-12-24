// Upgrading from 1.1.0 must keep everything: the paused campaign and its
// progress, saved messages, and drafts (copied into History, originals kept).
// e2e/fixtures/v1.1-storage.json is real storage written by the 1.1.0 build
// (made-up contacts, fake WhatsApp page).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { launch, sentMessages, until, getCampaign } from './harness.mjs';

const OLD = JSON.parse(readFileSync(new URL('./fixtures/v1.1-storage.json', import.meta.url), 'utf8'));

test('data saved by version 1.1.0 opens in the new version and nothing is lost or sent twice', async () => {
  const h = await launch({ fake: { loggedIn: true, fastLinks: true } });
  try {
    const wa = await h.openWhatsApp();
    const page = await h.context.newPage();
    await page.goto(h.url('dashboard.html'));
    // Put the 1.1.0 data in place, then restart the worker as an update would.
    await page.evaluate(async (data) => { await chrome.storage.local.clear(); await chrome.storage.local.set(data); }, OLD);
    const cdp = await h.context.newCDPSession(page);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await page.reload();

    const c = await until(() => getCampaign(page).catch(() => null), { message: 'worker back' });
    assert.equal(c.id, OLD.campaign.id);
    assert.equal(c.name, 'Diwali offer');
    assert.equal(c.template, OLD.campaign.template);
    assert.deepEqual(c.contacts.map((x) => x.status), OLD.campaign.contacts.map((x) => x.status), 'every status kept');

    // The Send page shows the paused campaign with the right counts.
    await page.evaluate(() => { location.hash = 'send'; });
    await page.getByRole('heading', { name: 'Paused' }).waitFor();
    assert.equal(await page.locator('.stat strong').first().textContent(), '2', '2 sent');
    // Saved messages are still there.
    await page.evaluate(() => { location.hash = 'message'; });
    await page.locator('select[aria-label="Use a saved message…"] option', { hasText: 'Festival greeting' }).waitFor({ state: 'attached' });
    // The draft is in History, and the original is kept.
    await page.evaluate(() => { location.hash = 'history'; });
    await page.getByText('Old draft from 1.1').waitFor();
    const stored = await page.evaluate(() => chrome.storage.local.get(['drafts', 'templates']));
    assert.equal(stored.drafts.length, 1);
    assert.equal(stored.templates.length, OLD.templates.length);

    // Resume sends only to the one contact still waiting.
    await page.evaluate(() => { location.hash = 'send'; });
    await page.getByRole('button', { name: 'Resume sending' }).click();
    await page.getByRole('heading', { name: 'Done' }).waitFor({ timeout: 60000 });
    const phones = (await sentMessages(wa)).map((m) => m.phone);
    assert.deepEqual(phones, ['15550100004'], 'only Kiran, who was still waiting');
    assert.deepEqual(h.errors, []);
  } finally {
    await h.close();
  }
});
