/**
 * IndexedDB storage for data too large for chrome.storage.local (10 MB quota):
 *   history    – one summary per past campaign {id, name, archivedAt, status, stats, template, kind}
 *   snapshots  – the full campaign for each history entry {id, campaign}
 *   files      – attachments {id, name, type, size, blob}
 * IndexedDB needs no extra permission and stays in this browser profile.
 */
import { computeStats } from './campaign-manager.js';

const DB_NAME = 'campaign-sender';
const VERSION = 1;
const STORES = ['history', 'snapshots', 'files'];

let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

const done = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function run(storeNames, mode, fn) {
  const db = await open();
  const tx = db.transaction(storeNames, mode);
  const result = await fn(...[].concat(storeNames).map((n) => tx.objectStore(n)));
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Storage transaction aborted'));
  });
  return result;
}

/** History summary for a campaign (small: listed without loading contacts). */
export function historySummary(campaign, kind = 'campaign', archivedAt = Date.now()) {
  return {
    id: campaign.id,
    kind,
    name: campaign.name,
    archivedAt,
    startedAt: campaign.startedAt || null,
    finishedAt: campaign.finishedAt || null,
    status: campaign.status,
    template: String(campaign.template || '').slice(0, 300),
    stats: computeStats(campaign),
  };
}

export const db = {
  /** Saves (or updates, by campaign id) a campaign in History. */
  async archive(campaign, kind = 'campaign', archivedAt = Date.now()) {
    const summary = historySummary(campaign, kind, archivedAt);
    await run(['history', 'snapshots'], 'readwrite', (h, s) => {
      h.put(summary);
      s.put({ id: campaign.id, campaign });
    });
    return summary;
  },
  listHistory: () => run('history', 'readonly', (h) => done(h.getAll())).then((list) => list.sort((a, b) => b.archivedAt - a.archivedAt)),
  getSnapshot: (id) => run('snapshots', 'readonly', (s) => done(s.get(id))).then((r) => r?.campaign || null),
  deleteHistory: (id) => run(['history', 'snapshots'], 'readwrite', (h, s) => { h.delete(id); s.delete(id); }),
  async allSnapshots() {
    return run('snapshots', 'readonly', (s) => done(s.getAll()));
  },
  async replaceHistory(entries) {
    await run(['history', 'snapshots'], 'readwrite', (h, s) => {
      h.clear();
      s.clear();
      for (const e of entries) {
        h.put(e.summary);
        s.put({ id: e.summary.id, campaign: e.campaign });
      }
    });
  },

  putFile: (file) => run('files', 'readwrite', (f) => done(f.put(file))),
  getFile: (id) => run('files', 'readonly', (f) => done(f.get(id))),
  allFiles: () => run('files', 'readonly', (f) => done(f.getAll())),
  async replaceFiles(files) {
    await run('files', 'readwrite', (f) => {
      f.clear();
      for (const file of files) f.put(file);
    });
  },
};

/** Base64 of a Blob (used to hand attachments to the WhatsApp tab and into backups). */
export async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function base64ToBlob(data, type) {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}
