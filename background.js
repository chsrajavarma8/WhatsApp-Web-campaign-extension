/**
 * Background service worker: the single owner of campaign state.
 * Popup and dashboard send commands here; they observe progress through
 * chrome.storage.onChanged (key "campaign").
 */
import { CampaignRunner } from './campaign-manager.js';
import { createWhatsAppDriver } from './whatsapp-tab.js';
import { store, KEYS } from './storage.js';
import { db, blobToBase64, base64ToBlob } from './db.js';
import { parseBackup } from './backup.js';
import { MSG, DEFAULT_TEMPLATES } from './constants.js';

const WAKE_ALARM = 'campaign-wake';
const SCHEDULE_ALARM = 'campaign-schedule';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const driver = createWhatsAppDriver({ sleep });
const runner = new CampaignRunner({
  store,
  driver,
  sleep,
  // Any extension API call resets the MV3 idle timer during long waits.
  heartbeat: () => chrome.runtime.getPlatformInfo().catch(() => {}),
  // Backup for long pacing waits (e.g. 30 min): if Chrome ever stops the worker,
  // this alarm wakes it at the due time and recover() continues the campaign.
  onWaiting: (when) => chrome.alarms.create(WAKE_ALARM, { when: Math.max(when, Date.now() + 30000) }),
  onSchedule: (when) => (when ? chrome.alarms.create(SCHEDULE_ALARM, { when }) : chrome.alarms.clear(SCHEDULE_ALARM)),
  getFile: async (id) => {
    const file = await db.getFile(id);
    return file ? { data: await blobToBase64(file.blob) } : null;
  },
  archive: (campaign) => db.archive(campaign),
});

/** Copies drafts saved by version 1.1 into History once. The originals are kept. */
async function migrateDrafts() {
  const { [KEYS.DRAFTS_MIGRATED]: migrated } = await chrome.storage.local.get(KEYS.DRAFTS_MIGRATED);
  if (migrated) return;
  for (const draft of await store.getDrafts()) {
    if (!draft?.campaign) continue;
    await db.archive({ ...draft.campaign, id: `draft-${draft.id}`, name: draft.name || draft.campaign.name }, 'draft', draft.savedAt || Date.now());
  }
  await chrome.storage.local.set({ [KEYS.DRAFTS_MIGRATED]: true });
}

// chrome.storage.session is cleared when the browser (or extension) restarts,
// which tells a cold start apart from a mere service-worker wake-up.
const ready = (async () => {
  await runner.init();
  const { runnerSession } = await chrome.storage.session.get('runnerSession');
  await runner.recover({ browserRestarted: !runnerSession });
  await chrome.storage.session.set({ runnerSession: true });
  await migrateDrafts().catch((e) => console.warn('Draft migration will retry next start', e));
})();

chrome.runtime.onInstalled.addListener(() => {
  store.seedTemplates(DEFAULT_TEMPLATES).catch((e) => console.warn('Template seeding failed', e));
});

chrome.alarms.onAlarm.addListener((alarm) => {
  // Waking the worker is all the wake alarm needs to do: `ready` resumes the loop.
  if (alarm.name === WAKE_ALARM) ready.catch(() => {});
  if (alarm.name === SCHEDULE_ALARM) ready.then(() => runner.onScheduleAlarm()).catch((e) => console.warn(e));
});

chrome.tabs.onRemoved.addListener((tabId) => driver.forgetTab(tabId));

async function restoreBackup(text) {
  const parsed = parseBackup(text);
  if (!parsed.ok) throw new Error(parsed.error);
  const d = parsed.data;
  // Check everything first, then write: the campaign last, because it can refuse (running).
  if (runner.getState().status === 'running' || runner.getState().status === 'scheduled') {
    throw new Error('Pause the campaign or cancel the schedule before restoring a backup.');
  }
  await chrome.storage.local.set({
    [KEYS.TEMPLATES]: d.templates,
    [KEYS.DO_NOT_CONTACT]: d.doNotContact,
    [KEYS.SENT_INDEX]: d.sentIndex,
    [KEYS.PREFS]: d.prefs,
  });
  await db.replaceHistory(d.history);
  await db.replaceFiles(d.files.map((f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, blob: base64ToBlob(f.data, f.type) })));
  if (d.campaign) await runner.loadDraft(d.campaign);
  return { summary: parsed.summary };
}

const handlers = {
  [MSG.GET_STATE]: () => ({ campaign: runner.getState() }),
  [MSG.LOAD_CONTACTS]: (m) => runner.loadContacts(m).then((campaign) => ({ campaign })),
  [MSG.UPDATE_SETUP]: (m) => runner.updateSetup(m.patch).then((campaign) => ({ campaign })),
  [MSG.SET_EXCLUDED]: (m) => runner.setExcluded(m.ids || [], m.excluded),
  [MSG.START]: () => runner.start().then(() => ({})),
  [MSG.PAUSE]: () => runner.pause().then(() => ({})),
  [MSG.RESUME]: () => runner.resume().then(() => ({})),
  [MSG.STOP]: () => runner.stop().then(() => ({})),
  [MSG.SKIP_WAIT]: () => runner.skipWait().then(() => ({})),
  [MSG.RESET]: () => runner.reset().then(() => ({})),
  [MSG.RETRY_FAILED]: () => runner.retryFailed(),
  [MSG.RESOLVE_UNCONFIRMED]: (m) => runner.resolveUnconfirmed(m.ids || [], !!m.sent),
  [MSG.SCHEDULE]: (m) => runner.schedule(m.at).then(() => ({})),
  [MSG.CANCEL_SCHEDULE]: () => runner.cancelSchedule().then(() => ({})),
  [MSG.SET_ATTACHMENT]: (m) => runner.setAttachment(m.attachment || null).then(() => ({})),
  [MSG.NEW_CAMPAIGN]: () => runner.newCampaign().then(() => ({})),
  [MSG.REUSE_HISTORY]: async (m) => {
    const snapshot = await db.getSnapshot(m.id);
    if (!snapshot) throw new Error('This campaign is no longer in History.');
    await runner.reuse(snapshot);
    return {};
  },
  [MSG.RESTORE_BACKUP]: (m) => restoreBackup(m.text),
  [MSG.LOAD_DRAFT]: (m) => runner.loadDraft(m.campaign).then((campaign) => ({ campaign })),
  [MSG.CLEAR_LOG]: () => runner.clearLog().then(() => ({})),
  [MSG.SEND_TEST]: (m) => runner.sendTest(m).then((result) => ({ result })),
  [MSG.CHECK_WHATSAPP]: () => driver.getStatus().then((status) => ({ status })),
  [MSG.OPEN_WHATSAPP]: () => driver.openWhatsApp(),
  [MSG.RELOAD_WHATSAPP]: () => driver.reloadWhatsApp(),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only accept commands from this extension's own pages (not content scripts).
  if (sender.id !== chrome.runtime.id || sender.tab?.url?.startsWith('https://')) return false;
  const handler = handlers[message?.type];
  if (!handler) return false;
  ready
    .then(() => handler(message))
    .then((result) => sendResponse({ ok: true, ...(result || {}) }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err), code: err?.code }));
  return true; // async response
});
