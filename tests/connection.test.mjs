// "Check connection": each problem is reported by its own state, in order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWhatsAppDriver } from '../whatsapp-tab.js';
import { DEFAULT_SETTINGS, ERR } from '../constants.js';

function driverWith({ online = true, tabs = [{ id: 1, url: 'https://web.whatsapp.com/' }], ping = { ok: true, pageId: 1, loginState: 'logged_in' } } = {}) {
  const chromeApi = {
    tabs: {
      query: async () => tabs,
      get: async (id) => tabs.find((t) => t.id === id) || Promise.reject(new Error('gone')),
      update: async () => tabs[0],
      sendMessage: async () => (ping instanceof Error ? Promise.reject(ping) : ping),
    },
  };
  return createWhatsAppDriver({ chromeApi, sleep: async () => {}, isOnline: () => online });
}

const status = (opts) => driverWith(opts).getStatus();
const checkMap = (s) => Object.fromEntries(s.checks.map((c) => [c.id, c.ok]));

test('ready when every check passes', async () => {
  const s = await status();
  assert.equal(s.state, 'ready');
  assert.deepEqual(checkMap(s), { internet: true, tab: true, connected: true, logged_in: true, this_window: true });
});

test('reports the first failing check and leaves later ones unknown', async () => {
  assert.equal((await status({ online: false })).state, 'offline');
  const noTab = await status({ tabs: [] });
  assert.equal(noTab.state, 'no_tab');
  assert.deepEqual(checkMap(noTab), { internet: true, tab: false, connected: null, logged_in: null, this_window: null });
  assert.equal((await status({ ping: new Error('Could not establish connection') })).state, 'no_script');
  assert.equal((await status({ ping: { ok: true, loginState: 'qr' } })).state, 'not_logged_in');
  assert.equal((await status({ ping: { ok: true, loginState: 'loading' } })).state, 'loading');
  assert.equal((await status({ ping: { ok: true, loginState: 'logged_in', elsewhere: true } })).state, 'elsewhere');
});

test('counts WhatsApp tabs so the UI can warn about extras', async () => {
  const s = await status({ tabs: [{ id: 1, url: 'https://web.whatsapp.com/' }, { id: 2, url: 'https://web.whatsapp.com/' }] });
  assert.equal(s.state, 'ready');
  assert.equal(s.tabCount, 2);
});

test('sending refuses while WhatsApp is open in another window', async () => {
  const d = driverWith({ ping: { ok: true, pageId: 1, loginState: 'logged_in', elsewhere: true } });
  const r = await d.sendMessage({ phone: '919000000001', message: 'Hi', settings: DEFAULT_SETTINGS, shouldContinue: () => true, wait: async () => true });
  assert.equal(r.code, ERR.WA_ELSEWHERE);
});
