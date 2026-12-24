// Browser tests for campaign features: attachment with caption, do-not-contact list.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { launch, sentMessages, call, until, loadCsv, getCampaign, FAST } from './harness.mjs';

let h;
before(async () => { h = await launch(); });
after(async () => h?.close());

test('sends a PDF with a personalized caption, and skips a do-not-contact number', async () => {
  const wa = await h.openWhatsApp();
  const dash = await h.context.newPage();
  await dash.goto(h.url('dashboard.html'));
  await loadCsv(dash, 'Name,Phone\nAsha Test,919000000001\nRavi Test,919000000002\nMeena Test,919000000003\n', 'Menu for {Name}', FAST);
  await dash.evaluate(async () => {
    const { db } = await import('./db.js');
    const { store } = await import('./storage.js');
    const blob = new Blob(['%PDF-1.4 fake menu'], { type: 'application/pdf' });
    await db.putFile({ id: 'menu', name: 'menu.pdf', type: blob.type, size: blob.size, blob });
    await chrome.runtime.sendMessage({ type: 'SET_ATTACHMENT', attachment: { id: 'menu', name: 'menu.pdf', type: blob.type, size: blob.size } });
    await store.addDoNotContact(['919000000002']);
  });
  await call(dash, 'START');
  const c = await until(async () => { const x = await getCampaign(dash); return x.status === 'completed' && x; }, { timeout: 90000, message: 'completion' });
  assert.deepEqual(c.contacts.map((x) => x.status), ['Sent', 'Skipped', 'Sent']);
  assert.equal(c.contacts[1].note, 'On the do-not-contact list');
  const sent = await sentMessages(wa);
  assert.deepEqual(sent.map((m) => [m.phone, m.text, m.file?.name, m.file?.type, m.file?.size]), [
    ['919000000001', 'Menu for Asha Test', 'menu.pdf', 'application/pdf', 18],
    ['919000000003', 'Menu for Meena Test', 'menu.pdf', 'application/pdf', 18],
  ]);
  assert.deepEqual(h.errors, []);
});
