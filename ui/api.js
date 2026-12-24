/** Promise wrapper around messages to the background service worker. */
import { MSG } from '../constants.js';

export async function call(type, payload = {}) {
  let res;
  try {
    res = await chrome.runtime.sendMessage({ type, ...payload });
  } catch (err) {
    throw new Error(`The extension background is not responding (${err?.message || err}). Reload the extension on chrome://extensions.`);
  }
  if (!res) throw new Error('No response from the extension background.');
  if (!res.ok) {
    const e = new Error(res.error || 'Unknown error');
    e.code = res.code;
    throw e;
  }
  return res;
}

export const api = {
  getState: () => call(MSG.GET_STATE).then((r) => r.campaign),
  loadContacts: (contacts, source, name) => call(MSG.LOAD_CONTACTS, { contacts, source, name }),
  updateSetup: (patch) => call(MSG.UPDATE_SETUP, { patch }),
  setExcluded: (ids, excluded) => call(MSG.SET_EXCLUDED, { ids, excluded }),
  start: () => call(MSG.START),
  schedule: (at) => call(MSG.SCHEDULE, { at }),
  cancelSchedule: () => call(MSG.CANCEL_SCHEDULE),
  pause: () => call(MSG.PAUSE),
  resume: () => call(MSG.RESUME),
  stop: () => call(MSG.STOP),
  skipWait: () => call(MSG.SKIP_WAIT),
  retryFailed: () => call(MSG.RETRY_FAILED),
  resolveUnconfirmed: (ids, sent) => call(MSG.RESOLVE_UNCONFIRMED, { ids, sent }),
  sendTest: (opts) => call(MSG.SEND_TEST, opts).then((r) => r.result),
  setAttachment: (attachment) => call(MSG.SET_ATTACHMENT, { attachment }),
  newCampaign: () => call(MSG.NEW_CAMPAIGN),
  reuseHistory: (id) => call(MSG.REUSE_HISTORY, { id }),
  restoreBackup: (text) => call(MSG.RESTORE_BACKUP, { text }),
  checkWhatsApp: () => call(MSG.CHECK_WHATSAPP).then((r) => r.status),
  openWhatsApp: () => call(MSG.OPEN_WHATSAPP),
  reloadWhatsApp: () => call(MSG.RELOAD_WHATSAPP),
};
