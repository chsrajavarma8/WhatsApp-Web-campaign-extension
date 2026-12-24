// The whole guided flow through the real UI, against the fake WhatsApp page:
// Contacts (Excel upload) > Message > Test > Send, then History.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, sentMessages, until, call, getCampaign, FAST } from './harness.mjs';

const XLSX = new URL('../tests/fixtures/contacts-openpyxl.xlsx', import.meta.url);

test('a person can go from an Excel file to sent messages using only the UI', async () => {
  const h = await launch({ fake: { loggedIn: true, fastLinks: true } });
  try {
    const wa = await h.openWhatsApp();
    const page = await h.context.newPage();
    await page.goto(h.url('dashboard.html'));

    // 1 · Contacts: upload the .xlsx (read in the browser with DecompressionStream).
    await page.locator('.dropzone input[type=file]').setInputFiles(XLSX.pathname.replace(/^\/(\w:)/, '$1'));
    await page.getByText('4 contacts ready').waitFor();
    assert.equal(await page.locator('.table tbody tr').count(), 4);
    await page.getByRole('button', { name: 'Next: write the message' }).click();

    // 2 · Message: type, use a placeholder chip and the Bold button; preview updates.
    const box = page.locator('#message-text');
    await box.fill('Hello ');
    await page.getByRole('button', { name: '{First Name}' }).click();
    await box.press('End');
    await box.type(', see you soon. ');
    await box.type('Thanks');
    await box.evaluate((el) => { const i = el.value.indexOf('Thanks'); el.setSelectionRange(i, i + 6); });
    await page.getByRole('button', { name: 'Bold (Ctrl+B)' }).click();
    await page.locator('.phone .bubble strong', { hasText: 'Thanks' }).waitFor();
    await until(async () => (await getCampaign(page)).template === 'Hello {First Name}, see you soon. *Thanks*', { message: 'template saved' });
    await page.getByRole('button', { name: 'Next: send a test' }).click();

    // 3 · Test: send to "my own number" (the fake page records it).
    await page.locator('#own-number').fill('91 90000 00099');
    await page.getByRole('button', { name: 'Send test to me' }).click();
    await page.getByText('Test sent to +919000000099').waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Next: send to everyone' }).click();

    // 4 · Send: fast timings for the test, then consent and start.
    await call(page, 'UPDATE_SETUP', { patch: { settings: FAST } });
    const start = page.getByRole('button', { name: /Start sending to 4 people/ });
    assert.equal(await start.isDisabled(), true, 'start needs the consent box');
    await page.getByLabel(/Everyone on this list agreed/).check();
    await start.click();
    await page.getByRole('heading', { name: 'Done' }).waitFor({ timeout: 120000 });

    const sent = await sentMessages(wa);
    const byPhone = Object.groupBy(sent, (m) => m.phone);
    assert.deepEqual(Object.keys(byPhone).sort(), ['919000000001', '919000000002', '919000000003', '919000000004', '919000000099']);
    for (const list of Object.values(byPhone)) assert.equal(list.length, 1, 'one message per number');
    assert.equal(byPhone['919000000001'][0].text, 'Hello Asha, see you soon. *Thanks*');
    assert.equal(await page.locator('.stat strong').first().textContent(), '4');

    // History after "New campaign".
    await page.getByRole('button', { name: 'New campaign' }).first().click();
    await page.locator('.modal').getByRole('button', { name: 'New campaign' }).click();
    await page.getByRole('heading', { name: 'Who should get the message?' }).waitFor();
    await page.getByRole('button', { name: 'History' }).click();
    await page.getByText('4 of 4 sent · 0 failed').waitFor({ timeout: 5000 }).catch(async (e) => { console.log('HISTORY TEXT:', await page.locator('main').innerText()); throw e; });

    assert.deepEqual(h.errors, [], 'no console errors');
  } finally {
    await h.close();
  }
});
