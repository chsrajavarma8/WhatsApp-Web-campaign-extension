/** Popup: connection, progress and the one main action. Everything else is in the app page. */
import { KEYS, store, onStorageKeyChanged } from './storage.js';
import { CAMPAIGN_STATE } from './constants.js';
import { visibleStats, normalizeCampaign } from './campaign-manager.js';
import { api } from './ui/api.js';
import { t, setLanguage, defaultLanguage } from './ui/i18n.js';
import { h, icon, setChildren, guard, formatNumber, formatClock, formatTime } from './ui/dom.js';
import { connectionChip, describeProblem, fixButton } from './ui/problems.js';

const { RUNNING, PAUSED, SCHEDULED, COMPLETED, STOPPED } = CAMPAIGN_STATE;
let campaign = null;
let wa = null;

function openApp(view = '') {
  chrome.tabs.create({ url: chrome.runtime.getURL(`dashboard.html${view ? `#${view}` : ''}`) });
  window.close();
}

function render() {
  if (!campaign) return;
  const c = campaign;
  const s = visibleStats(c);
  const chip = connectionChip(wa);
  const problem = wa && wa.state !== 'ready' ? describeProblem(wa.state) : null;
  const total = Math.max(1, s.total);
  const done = s.sent + s.failed + s.invalid + s.skipped + s.unconfirmed;

  let main;
  if (c.status === RUNNING) main = h('button', { class: 'btn btn-primary btn-block', onclick: () => guard(() => api.pause()) }, icon('pause', 16), t('send.pause'));
  else if ((c.status === PAUSED || c.status === STOPPED) && s.pending) main = h('button', { class: 'btn btn-primary btn-block', disabled: wa?.state !== 'ready', onclick: () => guard(() => api.resume()) }, icon('play', 16), t('send.resume'));
  else main = h('button', { class: 'btn btn-primary btn-block', onclick: () => openApp() }, t('popup.openApp'));

  const started = c.contacts.length && c.status !== CAMPAIGN_STATE.IDLE;
  setChildren(document.getElementById('popup'),
    h('div', { class: 'popup-head' }, h('img', { src: 'icons/icon32.png', alt: '', width: 28, height: 28 }), h('strong', { class: 'grow' }, t('app.name')),
      h('button', { class: 'chip', onclick: () => openApp() }, h('span', { class: `dot dot-${chip.tone}` }), chip.text)),
    problem ? h('div', { class: 'problem problem-warning' }, h('div', { class: 'problem-body' }, h('strong', {}, problem.title), h('p', { class: 'small' }, problem.body), h('div', { class: 'btn-row' }, fixButton(problem.fixId, { go: openApp }, 'btn-secondary btn-sm')))) : null,
    started ? h('div', { class: 'stack' },
      h('div', { class: 'row' }, h('strong', { class: 'grow truncate' }, c.name), h('span', { class: 'muted small' }, t(c.status === COMPLETED ? 'send.doneTitle' : `send.state.${c.status}`))),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done }, h('span', { class: 'seg-sent', style: { width: `${(s.sent / total) * 100}%` } }), h('span', { class: 'seg-failed', style: { width: `${((s.failed + s.invalid) / total) * 100}%` } })),
      h('div', { class: 'small' }, t('popup.counts', { sent: formatNumber(s.sent), left: formatNumber(s.pending), failed: formatNumber(s.failed + s.invalid) })),
      c.status === RUNNING && c.waitingUntil ? h('div', { class: 'small muted', id: 'popup-wait' }, t('popup.next', { time: formatClock(c.waitingUntil - Date.now()) })) : null,
      c.status === SCHEDULED ? h('div', { class: 'small muted' }, t('send.startsAt', { time: formatTime(c.scheduledAt) })) : null,
      c.status === PAUSED && c.lastErrorCode ? h('div', { class: 'small' }, describeProblem(c.lastErrorCode, c.lastError).title) : null)
      : h('p', { class: 'muted' }, t('popup.empty')),
    main,
    started ? h('button', { class: 'btn btn-ghost btn-sm', onclick: () => openApp('send') }, t('popup.details')) : null);
}

async function pollWa() {
  wa = await api.checkWhatsApp().catch(() => null);
  render();
}

async function boot() {
  const prefs = await store.getPrefs();
  setLanguage(prefs.lang || defaultLanguage());
  document.documentElement.dataset.theme = prefs.theme || 'auto';
  campaign = normalizeCampaign(await api.getState());
  render();
  onStorageKeyChanged(KEYS.CAMPAIGN, (v) => { campaign = normalizeCampaign(v); render(); });
  pollWa();
  setInterval(pollWa, 3000);
  setInterval(() => {
    const el = document.getElementById('popup-wait');
    if (el && campaign?.waitingUntil) el.textContent = t('popup.next', { time: formatClock(campaign.waitingUntil - Date.now()) });
  }, 1000);
}

boot().catch((err) => setChildren(document.getElementById('popup'), h('p', {}, err?.message || String(err))));
