/**
 * Thin persistence layer over chrome.storage.local.
 * All data stays in the browser; nothing is sent to external servers.
 *
 * Keys:
 *   campaign   – the active campaign (written ONLY by the background worker)
 *   templates  – saved message templates (written by the dashboard)
 *   drafts     – campaign snapshots saved by version 1.1 (kept; copied into History)
 *   doNotContact – [{phone, addedAt}] numbers that must never be messaged
 *   sentIndex  – {phone: {ts, campaignId}} when this extension last messaged each number
 *   prefs      – UI preferences (language, theme, own number for tests)
 * Larger data (campaign history, attachments) lives in IndexedDB (db.js).
 */

export const KEYS = Object.freeze({
  CAMPAIGN: 'campaign',
  TEMPLATES: 'templates',
  DRAFTS: 'drafts',
  DO_NOT_CONTACT: 'doNotContact',
  SENT_INDEX: 'sentIndex',
  PREFS: 'prefs',
  DRAFTS_MIGRATED: 'draftsMigrated',
});

/** Entries older than this are dropped from the "last messaged" index. */
const SENT_INDEX_MAX_AGE_MS = 400 * 24 * 3600 * 1000;

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Creates a store over any object implementing the promise-based
 * chrome.storage area API ({get(key), set(obj)}). Injectable for tests.
 */
export function createStore(area) {
  const read = async (key, fallback) => {
    const result = await area.get(key);
    return result?.[key] ?? fallback;
  };
  const write = async (key, value) => {
    try {
      await area.set({ [key]: value });
    } catch (err) {
      const msg = String(err?.message || err);
      if (/quota/i.test(msg)) {
        throw new Error('Browser storage is full. Delete old drafts or clear the activity log and try again.');
      }
      throw err;
    }
  };

  return {
    getCampaign: () => read(KEYS.CAMPAIGN, null),
    saveCampaign: (campaign) => write(KEYS.CAMPAIGN, campaign),

    getTemplates: () => read(KEYS.TEMPLATES, []),
    async saveTemplate({ id, name, body }) {
      const list = await read(KEYS.TEMPLATES, []);
      const now = Date.now();
      const clean = { name: String(name || '').trim() || 'Untitled template', body: String(body ?? '') };
      const idx = id ? list.findIndex((t) => t.id === id) : -1;
      let saved;
      if (idx >= 0) {
        saved = { ...list[idx], ...clean, updatedAt: now };
        list[idx] = saved;
      } else {
        saved = { id: uid(), ...clean, createdAt: now, updatedAt: now };
        list.push(saved);
      }
      await write(KEYS.TEMPLATES, list);
      return saved;
    },
    async deleteTemplate(id) {
      const list = await read(KEYS.TEMPLATES, []);
      await write(KEYS.TEMPLATES, list.filter((t) => t.id !== id));
    },
    async seedTemplates(defaults) {
      const list = await read(KEYS.TEMPLATES, null);
      if (list && list.length) return;
      const now = Date.now();
      await write(KEYS.TEMPLATES, defaults.map((t) => ({ id: uid(), ...t, createdAt: now, updatedAt: now })));
    },

    getDrafts: () => read(KEYS.DRAFTS, []),
    async saveDraft(name, campaign) {
      const list = await read(KEYS.DRAFTS, []);
      const draft = {
        id: uid(),
        name: String(name || '').trim() || campaign?.name || 'Untitled draft',
        savedAt: Date.now(),
        contactCount: campaign?.contacts?.length ?? 0,
        campaign: structuredClone(campaign),
      };
      list.unshift(draft);
      await write(KEYS.DRAFTS, list);
      return draft;
    },
    async deleteDraft(id) {
      const list = await read(KEYS.DRAFTS, []);
      await write(KEYS.DRAFTS, list.filter((d) => d.id !== id));
    },

    /* ---- do-not-contact list (digits-only international numbers) ---- */
    getDoNotContact: () => read(KEYS.DO_NOT_CONTACT, []),
    async addDoNotContact(phones) {
      const list = await read(KEYS.DO_NOT_CONTACT, []);
      const have = new Set(list.map((e) => e.phone));
      const now = Date.now();
      let added = 0;
      for (const phone of phones) {
        if (!phone || have.has(phone)) continue;
        have.add(phone);
        list.push({ phone, addedAt: now });
        added++;
      }
      if (added) await write(KEYS.DO_NOT_CONTACT, list);
      return { added, total: list.length };
    },
    async removeDoNotContact(phones) {
      const drop = new Set(phones);
      const list = await read(KEYS.DO_NOT_CONTACT, []);
      const next = list.filter((e) => !drop.has(e.phone));
      await write(KEYS.DO_NOT_CONTACT, next);
      return { removed: list.length - next.length, total: next.length };
    },

    /* ---- when each number was last messaged (for "skip recently messaged") ---- */
    getSentIndex: () => read(KEYS.SENT_INDEX, {}),
    async recordSent(phone, ts, campaignId) {
      const index = await read(KEYS.SENT_INDEX, {});
      index[phone] = { ts, campaignId };
      for (const [p, e] of Object.entries(index)) if (ts - (e?.ts || 0) > SENT_INDEX_MAX_AGE_MS) delete index[p];
      await write(KEYS.SENT_INDEX, index);
    },

    getPrefs: () => read(KEYS.PREFS, {}),
    async savePrefs(patch) {
      const prefs = { ...(await read(KEYS.PREFS, {})), ...patch };
      await write(KEYS.PREFS, prefs);
      return prefs;
    },
  };
}

const hasChromeStorage = typeof chrome !== 'undefined' && chrome?.storage?.local;

/** Default store backed by chrome.storage.local (null outside the extension). */
export const store = hasChromeStorage ? createStore(chrome.storage.local) : null;

/** Subscribes to changes of one storage key. Returns an unsubscribe function. */
export function onStorageKeyChanged(key, callback) {
  const listener = (changes, areaName) => {
    if (areaName === 'local' && changes[key]) callback(changes[key].newValue);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
