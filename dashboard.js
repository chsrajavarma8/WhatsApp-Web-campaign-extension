/**
 * The app page: one guided flow (Contacts → Message → Test → Send) plus
 * History. The background worker owns the campaign; this page sends commands
 * and redraws when chrome.storage changes.
 */
import { KEYS, store, onStorageKeyChanged } from './storage.js';
import { CAMPAIGN_STATE } from './constants.js';
import { normalizeCampaign, computeStats, isEligible } from './campaign-manager.js';
import { api } from './ui/api.js';
import { t, setLanguage, defaultLanguage, LANGUAGES, getLanguage } from './ui/i18n.js';
import { h, icon, setChildren, $ } from './ui/dom.js';
import { openConnectionCheck, connectionChip } from './ui/problems.js';
import * as contactsStep from './ui/steps/contacts.js';
import * as messageStep from './ui/steps/message.js';
import * as testStep from './ui/steps/test.js';
import * as sendStep from './ui/steps/send.js';
import * as historyPage from './ui/steps/history.js';

const STEPS = [
  { id: 'contacts', mod: contactsStep },
  { id: 'message', mod: messageStep },
  { id: 'test', mod: testStep },
  { id: 'send', mod: sendStep },
];
const PAGES = { ...Object.fromEntries(STEPS.map((s) => [s.id, s.mod])), history: historyPage };
const ACTIVE = new Set([CAMPAIGN_STATE.RUNNING, CAMPAIGN_STATE.PAUSED, CAMPAIGN_STATE.SCHEDULED, CAMPAIGN_STATE.COMPLETED, CAMPAIGN_STATE.STOPPED]);

const state = { campaign: null, prefs: {}, templates: [], doNotContact: [], wa: null, view: 'contacts', previewId: null };
const views = new Map(); // id -> {el, update}

const ctx = {
  state,
  go(view) {
    if (!PAGES[view]) view = 'contacts';
    if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
    const changed = state.view !== view;
    state.view = view;
    render();
    if (changed) {
      window.scrollTo({ top: 0 });
      $('#view').focus({ preventScroll: true });
    }
  },
  rerender: () => scheduleRender(),
  setWa(status) {
    state.wa = status;
    renderTop();
  },
  async savePrefs(patch) {
    state.prefs = await store.savePrefs(patch);
    scheduleRender();
  },
  stats: () => computeStats(state.campaign),
  /** Contact shown in previews: the chosen one, else the first that will be sent. */
  previewContact() {
    const list = state.campaign.contacts;
    return list.find((c) => c.id === state.previewId) || list.find(isEligible) || list.find((c) => !c.isEmpty) || null;
  },
  setPreview(id) {
    state.previewId = id;
    scheduleRender();
  },
};

function stepDone(id) {
  const c = state.campaign;
  if (id === 'contacts') return c.contacts.some((x) => !x.invalid && !x.isEmpty);
  if (id === 'message') return !!(c.template.trim() || c.attachment);
  if (id === 'test') return c.log.some((e) => e.test && e.level === 'success');
  if (id === 'send') return c.status === CAMPAIGN_STATE.COMPLETED;
  return false;
}

function renderTop() {
  const chip = connectionChip(state.wa);
  const themeNext = { auto: 'light', light: 'dark', dark: 'auto' };
  const theme = state.prefs.theme || 'auto';
  setChildren($('#top-actions'),
    // On a narrow screen a working connection shows only its green dot; a problem keeps its words.
    h('button', { id: 'conn-chip', class: 'chip conn-chip', title: t('check.title'), 'aria-label': `${chip.text}. ${t('check.title')}`, onclick: () => openConnectionCheck(ctx) },
      h('span', { class: `dot dot-${chip.tone}` }), h('span', { class: chip.tone === 'ok' ? 'hide-sm' : '' }, chip.text)),
    h('select', { class: 'input input-sm', 'aria-label': t('app.language'), onchange: (e) => ctx.savePrefs({ lang: e.target.value }) },
      LANGUAGES.map((l) => h('option', { value: l.code, selected: l.code === getLanguage() }, l.label))),
    h('button', { class: 'icon-btn', 'aria-label': t(`app.theme.${theme}`), title: t(`app.theme.${theme}`), onclick: () => ctx.savePrefs({ theme: themeNext[theme] }) },
      icon(theme === 'dark' ? 'moon' : theme === 'light' ? 'sun' : 'contrast', 18)),
    h('button', { class: `btn btn-secondary btn-sm${state.view === 'history' ? ' active' : ''}`, 'aria-label': t('nav.history'), 'aria-current': state.view === 'history' ? 'page' : null, onclick: () => ctx.go('history') },
      icon('history', 16), h('span', { class: 'hide-sm' }, t('nav.history'))));
}

function renderSteps() {
  setChildren($('#steps'), STEPS.map((s, i) =>
    h('li', {}, h('button', {
      class: `step-btn${stepDone(s.id) ? ' done' : ''}`,
      'aria-current': state.view === s.id ? 'step' : null,
      onclick: () => ctx.go(s.id),
    },
    h('span', { class: 'step-num' }, stepDone(s.id) && state.view !== s.id ? icon('check', 14) : String(i + 1)),
    h('span', { class: 'step-label' }, t(`nav.${s.id}`))))));
}

function render() {
  if (!state.campaign) return;
  setLanguage(state.prefs.lang || defaultLanguage());
  document.documentElement.dataset.theme = state.prefs.theme || 'auto';
  $('#brand-name').textContent = t('app.name');
  document.title = `${t(`nav.${state.view}`)} · ${t('app.name')}`;
  renderTop();
  renderSteps();

  // Views are built once per language and updated in place, so typing and focus are kept.
  const key = `${state.view}:${getLanguage()}`;
  let view = views.get(state.view);
  if (!view || view.key !== key) {
    view = { key, ...PAGES[state.view].create(ctx) };
    views.set(state.view, view);
  }
  const main = $('#view');
  if (main.firstChild !== view.el) setChildren(main, view.el);
  view.update();
}

let frame = 0;
function scheduleRender() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    render();
  });
}

async function pollWhatsApp() {
  const status = await api.checkWhatsApp().catch(() => null);
  if (JSON.stringify(status) !== JSON.stringify(state.wa)) {
    state.wa = status;
    scheduleRender();
  }
}

async function boot() {
  const [campaign, prefs, templates, doNotContact] = await Promise.all([api.getState(), store.getPrefs(), store.getTemplates(), store.getDoNotContact()]);
  Object.assign(state, { campaign: normalizeCampaign(campaign), prefs, templates, doNotContact });
  onStorageKeyChanged(KEYS.CAMPAIGN, (v) => { state.campaign = normalizeCampaign(v); scheduleRender(); });
  onStorageKeyChanged(KEYS.TEMPLATES, (v) => { state.templates = v || []; scheduleRender(); });
  onStorageKeyChanged(KEYS.DO_NOT_CONTACT, (v) => { state.doNotContact = v || []; scheduleRender(); });
  onStorageKeyChanged(KEYS.PREFS, (v) => { state.prefs = v || {}; scheduleRender(); });
  window.addEventListener('hashchange', () => ctx.go(location.hash.slice(1)));

  const initial = location.hash.slice(1);
  ctx.go(PAGES[initial] ? initial : ACTIVE.has(state.campaign.status) && state.campaign.contacts.length ? 'send' : 'contacts');
  pollWhatsApp();
  setInterval(pollWhatsApp, 3000);
  setInterval(() => { if (state.view === 'send') views.get('send')?.tick?.(); }, 1000);
}

boot().catch((err) => {
  setChildren(document.body, h('div', { class: 'fatal card' },
    h('h1', {}, 'Campaign Sender could not start'),
    h('p', {}, err?.message || String(err)),
    h('p', { class: 'muted' }, 'Reload the extension on chrome://extensions, then open it again.')));
});
