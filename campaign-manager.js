/**
 * Campaign state model and the sequential sending engine.
 *
 * The runner is dependency-injected ({store, driver, sleep, now, heartbeat})
 * so it can be unit-tested without Chrome (see tests/run-tests.mjs).
 * It processes ONE contact at a time; there is never more than one chat
 * being opened or sent to concurrently.
 */
import {
  STATUS, CAMPAIGN_STATE, DEFAULT_SETTINGS, SETTING_BOUNDS, ERR, FATAL_ERRORS,
  INFRA_ERRORS, MAX_CONSECUTIVE_INFRA_ERRORS, MAX_LOG_ENTRIES, MIN_GAP_MS, SCHEDULE_GRACE_MS,
} from './constants.js';
import { initialStatus, normalizePhone, NOTE_TEXT } from './contacts.js';
import { personalize } from './message-template.js';

const { RUNNING, PAUSED, STOPPED, COMPLETED, IDLE, SCHEDULED } = CAMPAIGN_STATE;
const DAY_MS = 24 * 3600 * 1000;

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const truncate = (s, n = 160) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');

/* ------------------------------------------------------------------ */
/* Pure helpers (shared with the UI)                                   */
/* ------------------------------------------------------------------ */

export function createEmptyCampaign() {
  return {
    id: uid(),
    name: 'Untitled campaign',
    status: IDLE,
    contacts: [],
    source: { fileName: '', headers: [], nameColumn: null, phoneColumn: null, defaultCountryCode: '', skipDuplicates: true },
    template: '',
    // {id, name, type, size}: the file itself is kept in IndexedDB (db.js).
    attachment: null,
    scheduledAt: null,
    settings: { ...DEFAULT_SETTINGS },
    currentContactId: null,
    waitingUntil: null,
    waitReason: '', // 'pace' | 'hours'
    // Pacing memory, persisted so a restarted worker keeps honouring the interval.
    pace: { lastStartedAt: 0, lastFinishedAt: 0, lastSent: false, skip: false },
    sessionSent: 0,
    lastError: '',
    lastErrorCode: '',
    startedAt: null,
    finishedAt: null,
    updatedAt: Date.now(),
    log: [],
  };
}

/** Fills in fields missing from older saved campaigns. */
export function normalizeCampaign(raw) {
  if (!raw || typeof raw !== 'object') return createEmptyCampaign();
  const base = createEmptyCampaign();
  return {
    ...base,
    ...raw,
    source: { ...base.source, ...(raw.source || {}) },
    settings: sanitizeSettings({ ...base.settings, ...(raw.settings || {}) }),
    pace: { ...base.pace, ...(raw.pace || {}) },
    contacts: Array.isArray(raw.contacts) ? raw.contacts : [],
    log: Array.isArray(raw.log) ? raw.log : [],
  };
}

export function sanitizeSettings(input = {}) {
  const out = { ...DEFAULT_SETTINGS };
  for (const [key, [min, max]] of Object.entries(SETTING_BOUNDS)) {
    const n = Number(input[key]);
    out[key] = Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : DEFAULT_SETTINGS[key];
  }
  out.focusWhatsAppTab = input.focusWhatsAppTab === undefined ? DEFAULT_SETTINGS.focusWhatsAppTab : !!input.focusWhatsAppTab;
  out.openMode = input.openMode === 'reload' ? 'reload' : 'fast';
  out.hoursEnabled = !!input.hoursEnabled;
  return out;
}

/**
 * Earliest time (ms) sending hours allow a message, or 0 if allowed now.
 * Uses the computer's local time. A window like 21:00–07:00 spans midnight.
 */
export function nextAllowedTime(now, settings) {
  if (!settings?.hoursEnabled) return 0;
  const start = settings.hoursStart;
  const end = settings.hoursEnd;
  if (start === end) return 0;
  const d = new Date(now);
  const mins = d.getHours() * 60 + d.getMinutes();
  const inside = start < end ? mins >= start && mins < end : mins >= start || mins < end;
  if (inside) return 0;
  const next = new Date(now);
  next.setHours(Math.floor(start / 60), start % 60, 0, 0);
  if (next.getTime() <= now) next.setDate(next.getDate() + 1);
  return next.getTime();
}

/**
 * Earliest time (ms) the next contact may be opened, or 0 for "now".
 * The pace is measured start-to-start, so "1 message every 60s" really is one
 * per minute. Contacts that never reached a chat (invalid number, skipped,
 * interrupted) only need the short minimum gap.
 */
export function nextDueAt(campaign) {
  const p = campaign?.pace;
  if (!p?.lastFinishedAt || p.skip) return 0;
  const minGap = p.lastFinishedAt + MIN_GAP_MS;
  if (!p.lastSent) return minGap;
  return Math.max(p.lastStartedAt + (campaign.settings?.delayBetween ?? 0) * 1000, minGap);
}

/** Rough seconds one contact takes to open and send, excluding the pace wait. */
export function estimatedWorkSeconds(settings) {
  return (settings?.delayBeforeOpen ?? 0) + (settings?.delayBeforeSend ?? 0) + 8;
}

/**
 * Estimated completion time (ms) for the remaining eligible contacts, or null.
 * Ignores the per-session limit (the UI mentions it separately).
 */
export function estimateFinish(campaign, now = Date.now()) {
  const remaining = (campaign?.contacts ?? []).filter(isEligible).length;
  if (!remaining) return null;
  const work = estimatedWorkSeconds(campaign.settings) * 1000;
  const step = Math.max((campaign.settings?.delayBetween ?? 0) * 1000, work + MIN_GAP_MS);
  return Math.max(now, nextDueAt(campaign)) + (remaining - 1) * step + work;
}

/** Human-readable duration: 45s, 3m 05s, 1h 20m. */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m) return `${m}m ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}

/** "every 30 sec" / "every 15 min" / "every 1 h 30 min" for a pace in seconds. */
export function describePace(seconds) {
  const s = Number(seconds) || 0;
  if (s < 60) return `${s} sec`;
  if (s < 3600) return s % 60 ? `${Math.floor(s / 60)} min ${s % 60} sec` : `${s / 60} min`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return m ? `${h} h ${m} min` : `${h} hour${h > 1 ? 's' : ''}`;
}

export const isEligible = (contact) =>
  contact.status === STATUS.PENDING || contact.status === STATUS.PAUSED || contact.status === STATUS.PROCESSING;

export function computeStats(campaign) {
  const contacts = campaign?.contacts ?? [];
  const s = { total: contacts.length, sent: 0, pending: 0, failed: 0, invalid: 0, skipped: 0, unconfirmed: 0 };
  for (const c of contacts) {
    if (c.status === STATUS.SENT) s.sent++;
    else if (c.status === STATUS.UNCONFIRMED) s.unconfirmed++;
    else if (c.status === STATUS.FAILED) s.failed++;
    else if (c.status === STATUS.INVALID) s.invalid++;
    else if (c.status === STATUS.SKIPPED) s.skipped++;
    else s.pending++;
  }
  s.processed = s.total - s.pending;
  s.percent = s.total ? Math.round((s.processed / s.total) * 100) : 0;
  return s;
}

/** Stats as people see them: empty rows in the file are not counted at all. */
export function visibleStats(campaign) {
  const contacts = (campaign?.contacts ?? []).filter((c) => !c.isEmpty);
  return computeStats({ contacts });
}


export function resetContactsProgress(contacts) {
  return contacts.map((c) => ({ ...c, status: initialStatus(c), stage: '', error: '', errorCode: '', noteCode: '', noteDays: null, note: '', notOnWhatsApp: false, message: '', timestamp: null, attempts: 0 }));
}

/**
 * Status for a contact found mid-send after a crash, reload or closed tab.
 * Only a contact that never reached the Send click may be queued again.
 */
function interruptedStatus(contact, queueAgainAs) {
  return contact.stage === 'opening' ? queueAgainAs : STATUS.UNCONFIRMED;
}

const UNCONFIRMED_NOTE = 'Could not confirm whether this message was sent. Check the chat in WhatsApp.';

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

export class CampaignRunner {
  /**
   * @param {object} deps
   * @param {{getCampaign:Function, saveCampaign:Function}} deps.store
   * @param {{sendMessage:Function}} deps.driver  WhatsApp driver (see whatsapp-tab.js)
   * @param {(ms:number)=>Promise<void>} [deps.sleep]
   * @param {()=>number} [deps.now]
   * @param {()=>void} [deps.heartbeat] keeps the MV3 service worker alive during long waits
   * @param {(ts:number)=>void} [deps.onWaiting] called when a pacing wait starts (schedules a wake-up alarm)
   * @param {(ts:number|null)=>void} [deps.onSchedule] sets (or clears, with null) the scheduled-start alarm
   * @param {(id:string)=>Promise<object|null>} [deps.getFile] loads an attachment {name, type, data(base64)}
   * @param {(campaign:object)=>Promise<void>} [deps.archive] saves a copy of the campaign to History
   */
  constructor({ store, driver, sleep, now, heartbeat, onWaiting, onSchedule, getFile, archive }) {
    this.store = store;
    this.driver = driver;
    this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = now || (() => Date.now());
    this.heartbeat = heartbeat || (() => {});
    this.onWaiting = onWaiting || (() => {});
    this.onSchedule = onSchedule || (() => {});
    this.getFile = getFile || (async () => null);
    this.archive = archive || (async () => {});
    this.campaign = null;
    this._loopPromise = null;
    this._testInProgress = false;
    this._consecutiveInfraErrors = 0;
  }

  async init() {
    this.campaign = normalizeCampaign(await this.store.getCampaign());
    return this.campaign;
  }

  getState() {
    return this.campaign;
  }

  /** Returns a promise that settles when the current run loop exits (for tests). */
  whenIdle() {
    return this._loopPromise || Promise.resolve();
  }

  /**
   * Called once when the service worker boots.
   * @param {{browserRestarted:boolean}} opts
   */
  async recover({ browserRestarted }) {
    const c = this.campaign;
    let changed = false;
    for (const contact of c.contacts) {
      if (contact.status === STATUS.PROCESSING) {
        contact.status = interruptedStatus(contact, c.status === RUNNING && !browserRestarted ? STATUS.PENDING : STATUS.PAUSED);
        if (contact.status === STATUS.UNCONFIRMED) {
          contact.note = UNCONFIRMED_NOTE;
          contact.noteCode = 'unconfirmed';
          contact.timestamp = this.now();
          this._log({ level: 'warn', contactId: contact.id, name: contact.name, phone: contact.phone, status: STATUS.UNCONFIRMED, text: `Interrupted while sending to ${contact.name || contact.phone}. It will not be sent again automatically; check WhatsApp.` });
        }
        contact.stage = '';
        changed = true;
      }
    }
    c.currentContactId = null;
    c.waitingUntil = null;
    if (c.status === SCHEDULED) {
      const late = this.now() - (c.scheduledAt || 0);
      if (late < 0) {
        this.onSchedule(c.scheduledAt); // alarms may not survive a browser restart
      } else if (late <= SCHEDULE_GRACE_MS) {
        await this._startScheduled();
        return;
      } else {
        c.status = PAUSED;
        c.scheduledAt = null;
        c.lastError = 'The scheduled start was missed because the browser was closed. Press Resume to start now.';
        c.lastErrorCode = 'SCHEDULE_MISSED';
        this._log({ level: 'warn', text: c.lastError });
        await this._save();
        return;
      }
    }
    if (c.status === RUNNING) {
      if (browserRestarted) {
        c.status = PAUSED;
        c.lastError = 'The browser or extension was restarted. Press Resume to continue the campaign.';
        c.lastErrorCode = 'RESTARTED';
        this._log({ level: 'warn', text: c.lastError });
        await this._save();
        return;
      }
      this._log({ level: 'info', text: 'Background worker restarted; continuing the campaign.' });
      await this._save();
      this._kick();
      return;
    }
    if (changed) await this._save();
  }

  /* ------------------------- setup ------------------------------ */

  async loadContacts({ contacts, source, name }) {
    this._assertNotRunning('loading a new contact list');
    this._assertNoTest();
    const c = this.campaign;
    c.contacts = contacts;
    c.source = { ...c.source, ...(source || {}) };
    if (name) c.name = name;
    this._resetProgressFields();
    c.log = [];
    this._log({ level: 'info', text: `Loaded ${contacts.length} rows${c.source.fileName ? ` from ${c.source.fileName}` : ''}.` });
    await this._save();
    return c;
  }

  async updateSetup(patch = {}) {
    const c = this.campaign;
    if (patch.settings) c.settings = sanitizeSettings({ ...c.settings, ...patch.settings });
    if (patch.name !== undefined || patch.template !== undefined) {
      this._assertNotRunning('editing the campaign');
      if (patch.name !== undefined) c.name = String(patch.name).slice(0, 120) || 'Untitled campaign';
      if (patch.template !== undefined) c.template = String(patch.template);
    }
    await this._save();
    return c;
  }

  async setExcluded(ids, excluded) {
    const c = this.campaign;
    const editable = new Set([STATUS.PENDING, STATUS.SKIPPED, STATUS.PAUSED]);
    let changed = 0;
    for (const id of ids) {
      const contact = c.contacts.find((x) => x.id === id);
      if (!contact || contact.invalid || contact.isEmpty || !editable.has(contact.status)) continue;
      if (c.status === RUNNING && c.currentContactId === contact.id) continue;
      contact.excluded = !!excluded;
      contact.status = excluded ? STATUS.SKIPPED : STATUS.PENDING;
      changed++;
    }
    if (changed) await this._save();
    return { changed };
  }

  /** Replaces the current campaign with a saved one (used by backup restore). */
  async loadCampaign(saved) {
    this._assertNotRunning('loading a campaign');
    this._assertNoTest();
    const loaded = normalizeCampaign(structuredClone(saved));
    if (loaded.status === RUNNING) loaded.status = PAUSED;
    if (loaded.status === SCHEDULED) loaded.status = loaded.startedAt ? STOPPED : IDLE;
    loaded.scheduledAt = null;
    loaded.currentContactId = null;
    loaded.waitingUntil = null;
    for (const contact of loaded.contacts) {
      if (contact.status === STATUS.PROCESSING) contact.status = interruptedStatus(contact, STATUS.PAUSED);
      contact.stage = '';
    }
    this.campaign = loaded;
    this._log({ level: 'info', text: `Campaign "${loaded.name}" loaded.` });
    await this._save();
    return loaded;
  }

  /**
   * Starts a new campaign from a past one (History → "Use again"): same
   * contacts, message, attachment and settings, all progress cleared. The
   * current campaign is saved to History first, so nothing is lost.
   */
  async reuse(snapshot) {
    this._assertNotRunning('opening another campaign');
    this._assertNoTest();
    const old = this.campaign;
    if (old.contacts.length || old.template.trim()) await this.archive(structuredClone(old));
    const src = normalizeCampaign(structuredClone(snapshot));
    const fresh = createEmptyCampaign();
    Object.assign(fresh, {
      name: src.name,
      contacts: resetContactsProgress(src.contacts),
      source: src.source,
      template: src.template,
      attachment: src.attachment,
      settings: src.settings,
    });
    this.campaign = fresh;
    this._log({ level: 'info', text: `Started again from "${src.name}".` });
    await this._save();
    return fresh;
  }

  /* ------------------------- controls --------------------------- */

  async start() {
    const c = this.campaign;
    if (c.status === RUNNING) return c;
    this._assertNoTest();
    this._assertReadyToSend();
    if (c.status === SCHEDULED) this.onSchedule(null);
    c.status = RUNNING;
    c.scheduledAt = null;
    c.sessionSent = 0;
    c.lastError = '';
    c.lastErrorCode = '';
    c.startedAt = c.startedAt || this.now();
    c.finishedAt = null;
    this._consecutiveInfraErrors = 0;
    this.driver.resetFastMode?.(); // give fast (no-reload) mode a fresh chance each run
    const remaining = c.contacts.filter(isEligible).length;
    this._log({ level: 'info', text: `Campaign started: ${remaining} contacts to message.` });
    await this._save();
    this._kick();
    return c;
  }

  async pause() {
    const c = this.campaign;
    if (c.status !== RUNNING) return c;
    c.status = PAUSED;
    c.waitingUntil = null;
    this._log({ level: 'info', text: 'Campaign paused.' });
    await this._save();
    return c;
  }

  async resume() {
    const c = this.campaign;
    if (c.status === RUNNING) return c;
    if (c.status !== PAUSED && c.status !== STOPPED) throw new Error('There is no paused campaign to resume.');
    this._assertNoTest();
    this._assertReadyToSend();
    c.status = RUNNING;
    c.sessionSent = 0;
    c.lastError = '';
    c.lastErrorCode = '';
    this._consecutiveInfraErrors = 0;
    this.driver.resetFastMode?.(); // give fast (no-reload) mode a fresh chance each run
    this._log({ level: 'info', text: 'Campaign resumed.' });
    await this._save();
    this._kick();
    return c;
  }

  /** Ends the current pacing wait so the next contact is opened right away. */
  async skipWait() {
    const c = this.campaign;
    if (c.status !== RUNNING || !c.waitingUntil) throw new Error('There is no wait to skip right now.');
    c.pace.skip = true;
    this._log({ level: 'info', text: 'Wait skipped: sending the next message now.' });
    await this._save();
    return c;
  }

  async stop() {
    const c = this.campaign;
    if (c.status !== RUNNING && c.status !== PAUSED) return c;
    c.status = STOPPED;
    c.waitingUntil = null;
    for (const contact of c.contacts) {
      if (contact.status === STATUS.PAUSED) contact.status = STATUS.PENDING;
    }
    this._log({ level: 'info', text: 'Campaign stopped. Unsent contacts remain Pending.' });
    await this._save();
    return c;
  }

  async retryFailed() {
    this._assertNotRunning('retrying failed contacts');
    const c = this.campaign;
    let count = 0;
    for (const contact of c.contacts) {
      if (contact.status === STATUS.FAILED) {
        contact.status = STATUS.PENDING;
        contact.error = '';
        count++;
      }
    }
    if (!count) throw new Error('There are no failed contacts to retry.');
    if (c.status === COMPLETED) c.status = STOPPED;
    this._log({ level: 'info', text: `${count} failed contacts queued for retry. Press Start/Resume to send.` });
    await this._save();
    return { count };
  }

  /**
   * Starts the campaign automatically at `at` (ms). The consent check happens
   * in the UI when the user schedules it. A time in the past starts now.
   */
  async schedule(at) {
    const c = this.campaign;
    this._assertNotRunning('scheduling');
    this._assertNoTest();
    this._assertReadyToSend();
    const when = Number(at);
    if (!Number.isFinite(when)) throw new Error('Choose a valid date and time.');
    if (when <= this.now() + 30000) return this.start();
    c.status = SCHEDULED;
    c.scheduledAt = when;
    c.lastError = '';
    c.lastErrorCode = '';
    this._log({ level: 'info', text: `Campaign scheduled to start at ${new Date(when).toLocaleString()}.` });
    await this._save();
    this.onSchedule(when);
    return c;
  }

  async cancelSchedule() {
    const c = this.campaign;
    if (c.status !== SCHEDULED) return c;
    c.status = c.startedAt ? STOPPED : IDLE;
    c.scheduledAt = null;
    this._log({ level: 'info', text: 'Scheduled start cancelled.' });
    await this._save();
    this.onSchedule(null);
    return c;
  }

  /** Called by the scheduled-start alarm. */
  async onScheduleAlarm() {
    const c = this.campaign;
    if (c.status === SCHEDULED && this.now() >= (c.scheduledAt || 0) - 1000) await this._startScheduled();
  }

  async _startScheduled() {
    this.campaign.status = IDLE;
    this.campaign.scheduledAt = null;
    try {
      await this.start();
    } catch (err) {
      const c = this.campaign;
      c.status = PAUSED;
      c.lastError = `The scheduled start could not begin: ${err?.message || err}`;
      c.lastErrorCode = 'SCHEDULE_FAILED';
      this._log({ level: 'error', text: c.lastError });
      await this._save();
    }
  }

  /** Sets or clears ({id, name, type, size} | null) the file sent with every message. */
  async setAttachment(attachment) {
    this._assertNotRunning('changing the attachment');
    this.campaign.attachment = attachment
      ? { id: String(attachment.id), name: String(attachment.name), type: String(attachment.type), size: Number(attachment.size) || 0 }
      : null;
    await this._save();
    return this.campaign;
  }

  /**
   * Saves the current campaign to History and starts an empty one that keeps
   * the settings. Nothing is deleted: the old campaign stays in History.
   */
  async newCampaign() {
    this._assertNotRunning('starting a new campaign');
    this._assertNoTest();
    const old = this.campaign;
    if (old.contacts.length || old.template.trim()) await this.archive(structuredClone(old));
    const fresh = createEmptyCampaign();
    fresh.settings = { ...old.settings };
    this.campaign = fresh;
    await this._save();
    this.onSchedule(null);
    return fresh;
  }

  /**
   * Settles contacts whose send could not be confirmed, after the user checked
   * WhatsApp: `sent` true marks them Sent, false queues them to send again.
   */
  async resolveUnconfirmed(ids, sent) {
    this._assertNotRunning('changing contacts');
    let changed = 0;
    for (const contact of this.campaign.contacts) {
      if (!ids.includes(contact.id) || contact.status !== STATUS.UNCONFIRMED) continue;
      contact.status = sent ? STATUS.SENT : STATUS.PENDING;
      contact.note = sent ? 'Marked as sent after checking WhatsApp' : '';
      contact.noteCode = sent ? 'marked_sent' : '';
      contact.error = '';
      changed++;
    }
    if (changed) {
      if (!sent && this.campaign.status === COMPLETED) this.campaign.status = STOPPED;
      this._log({ level: 'info', text: `${changed} unconfirmed contact${changed > 1 ? 's' : ''} marked as ${sent ? 'sent' : 'not sent (will be sent again)'}.` });
      await this._save();
    }
    return { changed };
  }

  /**
   * Sends one message without starting the campaign.
   * @param {{contactId:string, phone?:string, message?:string}} opts
   */
  async sendTest({ contactId, phone, message }) {
    const c = this.campaign;
    if (c.status === RUNNING) throw new Error('Pause the campaign before sending a test message.');
    this._assertNoTest();
    const contact = c.contacts.find((x) => x.id === contactId) || null;

    let targetPhone = contact?.phone || '';
    if (phone) {
      const p = normalizePhone(phone, c.source.defaultCountryCode);
      if (!p.valid) throw new Error(`Test number is invalid: ${p.message}`);
      targetPhone = p.phone;
    }
    if (!targetPhone) throw new Error('Choose a contact with a valid number, or enter a test number.');

    const text = (message ?? (contact ? personalize(c.template, contact).text : c.template)).trim();
    if (!text && !c.attachment) throw new Error('The message is empty.');

    this._testInProgress = true;
    let result;
    try {
      const attachment = await this._loadAttachment();
      result = await this.driver.sendMessage({
        phone: targetPhone,
        message: text,
        attachment,
        settings: c.settings,
        shouldContinue: () => true,
        wait: async (seconds) => {
          await this.sleep(seconds * 1000);
          return true;
        },
      });
    } catch (err) {
      result = { ok: false, code: err?.code || ERR.UNKNOWN, error: err?.message || String(err) };
    } finally {
      this._testInProgress = false;
    }

    this._log({
      level: result.ok ? 'success' : 'error',
      test: true,
      contactId: contact?.id || null,
      name: contact?.name || '',
      phone: targetPhone,
      message: truncate(text),
      status: result.ok ? 'Test sent' : 'Test failed',
      error: result.ok ? '' : result.error || result.code,
      text: result.ok ? `Test message sent to ${targetPhone}.` : `Test message to ${targetPhone} failed: ${result.error || result.code}`,
    });
    await this._save();
    return { ...result, phone: targetPhone };
  }

  /* ------------------------- internals -------------------------- */

  _assertNotRunning(action) {
    if (this.campaign.status === RUNNING) throw new Error(`Pause or stop the campaign before ${action}.`);
    if (this.campaign.status === SCHEDULED) throw new Error(`Cancel the scheduled start before ${action}.`);
  }

  _assertNoTest() {
    if (this._testInProgress) throw new Error('A test message is being sent. Please wait for it to finish.');
  }

  _assertReadyToSend() {
    const c = this.campaign;
    if (!c.contacts.length) throw new Error('Upload a CSV contact list first.');
    if (!c.template.trim() && !c.attachment) throw new Error('Write a message before starting.');
    if (!c.contacts.some(isEligible)) {
      throw new Error('No pending contacts left. Use "Retry Failed" or "Reset Campaign" to send again.');
    }
  }

  _resetProgressFields() {
    const c = this.campaign;
    c.status = IDLE;
    c.sessionSent = 0;
    c.lastError = '';
    c.lastErrorCode = '';
    c.currentContactId = null;
    c.waitingUntil = null;
    c.pace = { lastStartedAt: 0, lastFinishedAt: 0, lastSent: false, skip: false };
    c.startedAt = null;
    c.finishedAt = null;
  }

  async _save() {
    this.campaign.updatedAt = this.now();
    await this.store.saveCampaign(this.campaign);
  }

  _log(entry) {
    const log = this.campaign.log;
    log.push({ id: uid(), ts: this.now(), level: 'info', ...entry });
    if (log.length > MAX_LOG_ENTRIES) log.splice(0, log.length - MAX_LOG_ENTRIES);
  }

  _kick() {
    if (this._loopPromise) return;
    this._loopPromise = this._loop()
      .catch(async (err) => {
        const c = this.campaign;
        c.status = PAUSED;
        c.lastError = `Unexpected error: ${err?.message || err}`;
        this._log({ level: 'error', text: c.lastError });
        await this._save().catch(() => {});
      })
      .finally(() => {
        this._loopPromise = null;
        // A Resume may have arrived just as the previous loop was exiting.
        if (this.campaign.status === RUNNING) this._kick();
      });
  }

  /** Waits `seconds`, returning false early if the campaign leaves RUNNING. */
  _wait(seconds) {
    const end = this.now() + Math.max(0, seconds) * 1000;
    return this._waitUntil(() => end);
  }

  /**
   * Waits until the time returned by `getEnd()` (re-read every tick, so pace
   * changes and "skip wait" apply immediately). Returns false if the campaign
   * leaves RUNNING.
   */
  async _waitUntil(getEnd) {
    let lastBeat = this.now();
    while (this.now() < getEnd()) {
      if (this.campaign.status !== RUNNING) return false;
      await this.sleep(Math.max(1, Math.min(500, getEnd() - this.now())));
      if (this.now() - lastBeat >= 15000) {
        this.heartbeat();
        lastBeat = this.now();
      }
    }
    return this.campaign.status === RUNNING;
  }

  async _loop() {
    const c = this.campaign;
    while (this.campaign === c && c.status === RUNNING) {
      const max = c.settings.maxPerSession;
      if (max > 0 && c.sessionSent >= max) {
        c.status = PAUSED;
        c.lastError = `Session limit of ${max} messages reached. Campaign paused; press Resume to continue.`;
        c.lastErrorCode = 'SESSION_LIMIT';
        this._log({ level: 'warn', text: c.lastError });
        await this._save();
        break;
      }

      const contact = c.contacts.find(isEligible);
      if (!contact) {
        const s = computeStats(c);
        c.status = COMPLETED;
        c.finishedAt = this.now();
        c.currentContactId = null;
        this._log({
          level: 'success',
          text: `Campaign completed: ${s.sent} sent, ${s.failed} failed, ${s.invalid} invalid, ${s.skipped} skipped.`,
        });
        await this._save();
        await this.archive(structuredClone(c)).catch(() => {});
        break;
      }

      // Do-not-contact list and "recently messaged" are checked right before sending,
      // so changes made while the campaign runs still apply.
      const skip = await this._screen(contact);
      if (skip) {
        contact.status = STATUS.SKIPPED;
        contact.skipReason = skip.code;
        contact.noteCode = skip.code;
        contact.noteDays = skip.days ?? null;
        contact.note = skip.note;
        contact.timestamp = this.now();
        this._log({ level: 'info', contactId: contact.id, name: contact.name, phone: contact.phone, status: STATUS.SKIPPED, note: skip.note, text: `Skipped ${contact.name || contact.phone}: ${skip.note}.` });
        await this._save();
        continue;
      }

      // Honour the pace and sending hours before opening the next chat
      // (also after a worker restart or Resume).
      const dueAt = () => (c.pace.skip ? 0 : Math.max(nextDueAt(c), nextAllowedTime(this.now(), c.settings)));
      if (dueAt() > this.now()) {
        c.waitingUntil = dueAt();
        c.waitReason = nextDueAt(c) >= c.waitingUntil ? 'pace' : 'hours';
        await this._save();
        this.onWaiting(c.waitingUntil);
        const ok = await this._waitUntil(() => {
          const due = dueAt();
          if (due && due !== c.waitingUntil) {
            c.waitingUntil = due; // pace changed or wait skipped: show the new countdown
            this._save().catch(() => {});
          }
          return due;
        });
        c.waitingUntil = null;
        c.waitReason = '';
        await this._save();
        if (!ok) break;
        continue; // re-check limits and pick the contact again (exclusions may have changed)
      }

      const startedAt = this.now();
      c.pace.skip = false;
      await this._processContact(contact);
      c.pace = {
        lastStartedAt: startedAt,
        lastFinishedAt: this.now(),
        // Anything that may have reached a chat counts toward the pace.
        lastSent: contact.status === STATUS.SENT || contact.status === STATUS.FAILED,
        skip: false,
      };
      await this._save();
      if (c.status !== RUNNING) break;
    }
  }

  async _processContact(contact) {
    const c = this.campaign;
    contact.status = STATUS.PROCESSING;
    contact.stage = 'opening'; // nothing can have been sent yet
    contact.error = '';
    contact.noteCode = '';
    contact.note = '';
    contact.notOnWhatsApp = false;
    contact.attempts = (contact.attempts || 0) + 1;
    c.currentContactId = contact.id;
    const { text, missing, unknown } = personalize(c.template, contact);
    contact.message = text;
    await this._save();

    if (!text && !c.attachment) return this._finish(contact, STATUS.FAILED, 'Message is empty after personalization.');
    if (!(await this._wait(c.settings.delayBeforeOpen))) return this._interrupted(contact);

    let result;
    try {
      const attachment = await this._loadAttachment();
      result = await this.driver.sendMessage({
        phone: contact.phone,
        message: text,
        attachment,
        settings: c.settings,
        shouldContinue: () => this.campaign.status === RUNNING,
        wait: (seconds) => this._wait(seconds),
        // Saved before the click: if anything goes wrong from here on (crash,
        // closed tab), recovery marks the contact Unconfirmed, never Pending.
        onBeforeSend: async () => {
          contact.stage = 'sending';
          await this._save();
        },
      });
    } catch (err) {
      result = { ok: false, code: err?.code || ERR.UNKNOWN, error: err?.message || String(err), maybeSent: contact.stage === 'sending' };
    }

    if (result?.aborted) return this._interrupted(contact);

    const notes = [];
    if (missing.length) notes.push(`Empty values: ${missing.join(', ')}`);
    if (unknown.length) notes.push(`Unknown placeholders: ${unknown.join(', ')}`);

    if (result?.ok) {
      this._consecutiveInfraErrors = 0;
      c.sessionSent++;
      contact.openedWith = result.method || '';
      await this.store.recordSent?.(contact.phone, this.now(), c.id);
      if (result.pendingDelivery) notes.push('Queued in WhatsApp (clock icon) when recorded');
      contact.noteCode = result.pendingDelivery ? 'queued' : '';
      return this._finish(contact, STATUS.SENT, '', notes.join('; '));
    }

    const code = result?.code || ERR.UNKNOWN;
    const error = result?.error || 'Unknown error';
    contact.errorCode = code;

    if (result?.maybeSent) {
      contact.noteCode = 'unconfirmed';
      await this.store.recordSent?.(contact.phone, this.now(), c.id);
      await this._finish(contact, STATUS.UNCONFIRMED, error, UNCONFIRMED_NOTE);
      if (FATAL_ERRORS.includes(code) || INFRA_ERRORS.includes(code)) {
        c.status = PAUSED;
        c.lastError = `${error} The message to ${contact.name || '+' + contact.phone} may or may not have been sent; it will not be sent again automatically.`;
        c.lastErrorCode = code;
        this._log({ level: 'error', text: c.lastError });
        await this._save();
      }
      return;
    }

    if (FATAL_ERRORS.includes(code)) {
      contact.status = STATUS.PENDING;
      contact.stage = '';
      contact.attempts = Math.max(0, contact.attempts - 1);
      c.status = PAUSED;
      c.currentContactId = null;
      c.lastError = error;
      c.lastErrorCode = code;
      this._log({ level: 'error', contactId: contact.id, name: contact.name, phone: contact.phone, status: 'Campaign paused', error, text: `Campaign paused: ${error}` });
      await this._save();
      return;
    }

    if (INFRA_ERRORS.includes(code)) this._consecutiveInfraErrors++;
    else this._consecutiveInfraErrors = 0;

    if (code === ERR.INVALID_NUMBER) {
      // WhatsApp rejected the number: record a clear note in its own column.
      contact.notOnWhatsApp = true;
      await this._finish(contact, STATUS.INVALID, error, [NOTE_TEXT.not_on_whatsapp, ...notes].join('; '));
    } else {
      await this._finish(contact, STATUS.FAILED, error, notes.join('; '));
    }

    if (this._consecutiveInfraErrors >= MAX_CONSECUTIVE_INFRA_ERRORS && c.status === RUNNING) {
      c.status = PAUSED;
      c.lastErrorCode = 'REPEATED_FAILURES';
      c.lastError = `${this._consecutiveInfraErrors} messages in a row failed (${error}). WhatsApp Web may be slow or its layout may have changed. Check the WhatsApp tab, then Resume.`;
      this._consecutiveInfraErrors = 0;
      this._log({ level: 'error', text: c.lastError });
      await this._save();
    }
  }

  /** Returns {code, note} when this contact must be skipped right now, else null. */
  async _screen(contact) {
    const c = this.campaign;
    const dnc = (await this.store.getDoNotContact?.()) || [];
    if (dnc.some((e) => e.phone === contact.phone)) return { code: 'do_not_contact', note: 'On the do-not-contact list' };
    const days = c.settings.skipRecentDays;
    if (days > 0) {
      const last = ((await this.store.getSentIndex?.()) || {})[contact.phone];
      if (last && last.campaignId !== c.id && this.now() - last.ts < days * DAY_MS) {
        const ago = Math.max(0, Math.floor((this.now() - last.ts) / DAY_MS));
        return { code: 'recent', days: ago, note: ago === 0 ? 'Messaged earlier today' : `Messaged ${ago} day${ago > 1 ? 's' : ''} ago` };
      }
    }
    return null;
  }

  /** The attachment file for this campaign, or null. Throws if it went missing. */
  async _loadAttachment() {
    const meta = this.campaign.attachment;
    if (!meta) return null;
    const file = await this.getFile(meta.id);
    if (!file) {
      const err = new Error(`The attachment "${meta.name}" could not be found. Choose the file again.`);
      err.code = 'ATTACHMENT_MISSING';
      throw err;
    }
    return { name: meta.name, type: meta.type, data: file.data };
  }

  async _interrupted(contact) {
    const c = this.campaign;
    contact.status = c.status === PAUSED ? STATUS.PAUSED : STATUS.PENDING;
    contact.stage = '';
    contact.attempts = Math.max(0, (contact.attempts || 1) - 1);
    c.currentContactId = null;
    this._log({ level: 'info', contactId: contact.id, name: contact.name, phone: contact.phone, text: `Stopped before sending to ${contact.name || contact.phone}.` });
    await this._save();
  }

  async _finish(contact, status, error, note = '') {
    const c = this.campaign;
    contact.status = status;
    contact.stage = '';
    contact.error = error || '';
    if (status === STATUS.SENT) contact.errorCode = '';
    contact.note = note;
    contact.timestamp = this.now();
    c.currentContactId = null;
    this._log({
      level: status === STATUS.SENT ? 'success' : 'error',
      contactId: contact.id,
      name: contact.name,
      phone: contact.phone,
      message: truncate(contact.message),
      status,
      error: contact.error,
      note,
      text: status === STATUS.SENT
        ? `Sent to ${contact.name || contact.phone}${contact.openedWith === 'fast' ? ' (opened without reload)' : contact.openedWith === 'reload' ? ' (opened with page reload)' : ''}.`
        : `${status}: ${contact.name || contact.phone}: ${contact.error}`,
    });
    await this._save();
  }
}
