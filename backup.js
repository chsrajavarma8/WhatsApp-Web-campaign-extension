/**
 * Backup files: one JSON document with everything the extension stores, so a
 * user can move to another computer or undo a mistake. Restoring replaces the
 * current data; the UI downloads a backup of the current data first.
 */
export const BACKUP_FORMAT = 'campaign-sender-backup';
export const BACKUP_VERSION = 1;

/**
 * @param {object} parts
 * @param {object|null} parts.campaign
 * @param {object[]} parts.templates
 * @param {{phone:string}[]} parts.doNotContact
 * @param {object} parts.sentIndex
 * @param {object} parts.prefs
 * @param {{summary:object, campaign:object}[]} parts.history
 * @param {{id:string, name:string, type:string, size:number, data:string}[]} parts.files  base64 data
 */
export function makeBackup(parts, now = Date.now()) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date(now).toISOString(),
    data: {
      campaign: parts.campaign ?? null,
      templates: parts.templates ?? [],
      doNotContact: parts.doNotContact ?? [],
      sentIndex: parts.sentIndex ?? {},
      prefs: parts.prefs ?? {},
      history: parts.history ?? [],
      files: parts.files ?? [],
    },
  };
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Parses and checks a backup file. Never throws.
 * @returns {{ok:true, data:object, summary:{contacts:number, history:number, templates:number, doNotContact:number, files:number}} | {ok:false, error:string}}
 */
export function parseBackup(text) {
  let doc;
  try {
    doc = typeof text === 'string' ? JSON.parse(text) : text;
  } catch {
    return { ok: false, error: 'This file is not a backup (it is not valid JSON).' };
  }
  if (!isObj(doc) || doc.format !== BACKUP_FORMAT) return { ok: false, error: 'This file is not a Campaign Sender backup.' };
  if (!Number.isInteger(doc.version) || doc.version > BACKUP_VERSION) {
    return { ok: false, error: 'This backup was made by a newer version. Update the extension, then try again.' };
  }
  const d = doc.data;
  if (!isObj(d)) return { ok: false, error: 'The backup is damaged (no data).' };
  if (d.campaign !== null && !(isObj(d.campaign) && Array.isArray(d.campaign.contacts))) return { ok: false, error: 'The backup is damaged (campaign).' };
  for (const key of ['templates', 'doNotContact', 'history', 'files']) {
    if (!Array.isArray(d[key])) return { ok: false, error: `The backup is damaged (${key}).` };
  }
  if (!isObj(d.sentIndex) || !isObj(d.prefs)) return { ok: false, error: 'The backup is damaged (settings).' };
  if (d.history.some((e) => !isObj(e?.summary) || !e.summary.id || !isObj(e.campaign))) return { ok: false, error: 'The backup is damaged (history).' };
  if (d.doNotContact.some((e) => !/^\d{8,15}$/.test(String(e?.phone)))) return { ok: false, error: 'The backup is damaged (do-not-contact list).' };
  if (d.files.some((f) => !f?.id || typeof f.data !== 'string')) return { ok: false, error: 'The backup is damaged (attachments).' };
  return {
    ok: true,
    data: d,
    summary: {
      contacts: d.campaign?.contacts.length ?? 0,
      history: d.history.length,
      templates: d.templates.length,
      doNotContact: d.doNotContact.length,
      files: d.files.length,
    },
  };
}
