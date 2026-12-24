/** Step 4 · Send: start or schedule (with consent), watch progress, fix problems, see results. */
import { CAMPAIGN_STATE, STATUS, PACE_PRESETS, SETTING_BOUNDS } from '../../constants.js';
import { visibleStats, estimateFinish, isEligible } from '../../campaign-manager.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, icon, setChildren, guard, toast, confirmDialog, details, debounce, formatClock, formatDuration, formatNumber, formatTime } from '../dom.js';
import { problemBox } from '../problems.js';
import { createContactTable } from '../contact-table.js';
import { exportResults } from '../export.js';

const { IDLE, SCHEDULED, RUNNING, PAUSED, STOPPED, COMPLETED } = CAMPAIGN_STATE;
const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const minutesToTime = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const timeToMinutes = (v) => { const [hh, mm] = String(v).split(':').map(Number); return hh * 60 + mm; };

export function create(ctx) {
  let when = 'now';
  let consent = false;

  const nameInput = h('input', {
    class: 'input', maxlength: 120, id: 'campaign-name',
    oninput: debounce((e) => guard(() => api.updateSetup({ name: e.target.value })), 500),
  });
  const whenInput = h('input', {
    class: 'input', type: 'datetime-local', 'aria-label': t('send.startAt'),
    value: toLocalInput(Date.now() + 3600 * 1000), min: toLocalInput(Date.now()),
  });
  const banner = h('div', { class: 'stack' });
  const main = h('section', { class: 'card stack' });
  const countdown = h('span', { class: 'countdown' });
  const results = createContactTable(ctx, { mode: 'results' });
  const resultsCard = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, t('send.results')),
    h('button', { class: 'btn btn-secondary btn-sm', onclick: () => exportResults(ctx.state.campaign) }, icon('download', 16), t('send.export'))), results.el);
  const advanced = createAdvanced(ctx);

  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, t('send.title')), h('p', {}, t('send.subtitle'))),
      h('label', { class: 'field', for: 'campaign-name' }, h('span', { class: 'field-label' }, t('send.name')), nameInput)),
    banner, main, resultsCard, advanced.el,
    h('div', { class: 'next-bar' }, h('button', { class: 'btn btn-ghost', onclick: () => ctx.go('test') }, icon('arrowLeft', 18), t('common.back')), h('span', {})));

  /* ---------- pieces ---------- */

  function paceSelect(c) {
    const current = c.settings.delayBetween;
    const presets = PACE_PRESETS.some((p) => p.seconds === current) ? PACE_PRESETS : [...PACE_PRESETS, { seconds: current }].sort((a, b) => a.seconds - b.seconds);
    return h('label', { class: 'select-inline' },
      h('span', { class: 'field-label' }, t('send.speed')),
      h('select', { class: 'input input-sm', onchange: (e) => guard(() => api.updateSetup({ settings: { delayBetween: Number(e.target.value) } })) },
        presets.map((p) => h('option', { value: p.seconds, selected: p.seconds === current }, t('send.every', { time: formatDuration(p.seconds * 1000) })))));
  }

  function setupCard(c, s) {
    const ready = s.pending;
    const skipped = s.invalid + s.skipped;
    const est = estimateFinish(c);
    const startBtn = h('button', { class: 'btn btn-primary btn-lg', disabled: !consent || !ready }, icon(when === 'now' ? 'send' : 'calendar', 18),
      when === 'now' ? t('send.start', { n: ready }) : t('send.schedule'));
    startBtn.addEventListener('click', async () => {
      if (!(await ensureReady(ctx))) return;
      if (when === 'later') {
        const at = new Date(whenInput.value).getTime();
        if (!Number.isFinite(at) || at <= Date.now()) return toast(t('send.pastTime'), 'error');
        await guard(() => api.schedule(at), t('send.scheduled', { time: formatTime(at) }));
      } else {
        await guard(() => api.start(), t('send.started'));
      }
    });
    const consentBox = h('input', { type: 'checkbox', checked: consent, onchange: (e) => { consent = e.target.checked; startBtn.disabled = !consent || !ready; } });
    const radios = h('div', { class: 'radio-row', role: 'radiogroup', 'aria-label': t('send.when') },
      ['now', 'later'].map((v) => h('label', {}, h('input', { type: 'radio', name: 'when', value: v, checked: when === v, onchange: () => { when = v; update(); } }), t(`send.when.${v}`))));
    return [
      h('div', { class: 'card-head' }, h('h2', {}, t('send.readyTitle', { n: ready }))),
      skipped ? h('p', { class: 'muted small' }, t('send.willSkip', { n: skipped })) : null,
      !ready ? h('div', { class: 'notice notice-warning' }, icon('alert', 18), h('span', {}, t('send.nothingToSend'))) : null,
      h('div', { class: 'row' }, paceSelect(c), est ? h('span', { class: 'muted small' }, t('send.takes', { time: formatDuration(est - Date.now()) })) : null),
      c.settings.hoursEnabled ? h('p', { class: 'small muted' }, icon('clock', 14), ' ', t('send.hoursOn', { from: minutesToTime(c.settings.hoursStart), to: minutesToTime(c.settings.hoursEnd) })) : null,
      radios,
      when === 'later' ? whenInput : null,
      h('label', { class: 'check-row' }, consentBox, h('span', {}, t('send.consent'))),
      h('div', { class: 'btn-row' }, startBtn),
    ];
  }

  function progressCard(c, s) {
    const total = Math.max(1, s.total);
    const seg = (n, cls) => (n ? h('span', { class: cls, style: { width: `${(n / total) * 100}%` } }) : null);
    const current = c.contacts.find((x) => x.id === c.currentContactId);
    const next = c.contacts.find((x) => isEligible(x) && x.id !== c.currentContactId);
    const waiting = c.status === RUNNING && c.waitingUntil && !current;
    const done = s.sent + s.failed + s.invalid + s.skipped + s.unconfirmed;

    let line = null;
    if (current) line = h('p', {}, icon('send', 16), ' ', t('send.sendingTo', { name: current.name || `+${current.phone}` }));
    else if (waiting) {
      countdown.textContent = formatClock(c.waitingUntil - Date.now());
      line = h('div', { class: 'big-status' }, countdown,
        h('span', { class: 'muted' }, c.waitReason === 'hours' ? t('send.waitHours', { time: formatTime(c.waitingUntil) }) : t('send.waitNext', { name: next?.name || (next ? `+${next.phone}` : '') })),
        h('button', { class: 'btn btn-secondary btn-sm', onclick: () => guard(() => api.skipWait()) }, icon('skip', 14), t('send.sendNow')));
    } else if (c.status === SCHEDULED) {
      line = h('p', { class: 'big-status' }, icon('calendar', 20), h('strong', {}, t('send.startsAt', { time: formatTime(c.scheduledAt) })));
    }
    const eta = s.pending && (c.status === RUNNING || c.status === PAUSED) ? estimateFinish(c) : null;

    let primary;
    const secondary = [];
    if (c.status === RUNNING) {
      primary = h('button', { class: 'btn btn-primary btn-lg', onclick: () => guard(() => api.pause()) }, icon('pause', 18), t('send.pause'));
      secondary.push(stopButton());
    } else if (c.status === PAUSED || c.status === STOPPED) {
      primary = h('button', { class: 'btn btn-primary btn-lg', disabled: !s.pending, onclick: async () => { if (await ensureReady(ctx)) await guard(() => api.resume()); } }, icon('play', 18), t('send.resume'));
      if (c.status === PAUSED) secondary.push(stopButton());
    } else if (c.status === SCHEDULED) {
      primary = h('button', { class: 'btn btn-primary btn-lg', onclick: () => guard(() => api.cancelSchedule()) }, t('send.cancelSchedule'));
      secondary.push(h('button', { class: 'btn btn-secondary', onclick: async () => { if (await ensureReady(ctx)) await guard(() => api.start()); } }, t('send.startNow')));
    } else if (c.status === COMPLETED) {
      primary = h('button', { class: 'btn btn-primary btn-lg', onclick: () => newCampaign(ctx) }, icon('plus', 18), t('send.newCampaign'));
    }
    if (s.failed && c.status !== RUNNING && c.status !== SCHEDULED) {
      secondary.push(h('button', { class: 'btn btn-secondary', onclick: () => guard(() => api.retryFailed(), t('send.retryQueued', { n: s.failed })) }, icon('refresh', 16), t('send.retry', { n: s.failed })));
    }

    return [
      h('div', { class: 'card-head' }, h('h2', {}, c.status === COMPLETED ? t('send.doneTitle') : t(`send.state.${c.status}`)),
        h('strong', {}, `${formatNumber(done)} / ${formatNumber(total)}`)),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done, 'aria-label': t('send.progress') },
        seg(s.sent, 'seg-sent'), seg(s.unconfirmed, 'seg-unconfirmed'), seg(s.failed + s.invalid, 'seg-failed'), seg(s.skipped, 'seg-skipped')),
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('strong', {}, formatNumber(s.sent)), h('span', {}, t('status.sent'))),
        h('div', { class: 'stat' }, h('strong', {}, formatNumber(s.pending)), h('span', {}, t('send.left'))),
        h('div', { class: 'stat' }, h('strong', {}, formatNumber(s.failed + s.invalid)), h('span', {}, t('status.failed'))),
        h('div', { class: 'stat' }, h('strong', {}, formatNumber(s.skipped)), h('span', {}, t('status.skipped')))),
      line,
      eta ? h('p', { class: 'small muted' }, t('send.eta', { time: formatTime(eta) })) : null,
      c.status !== COMPLETED && c.status !== SCHEDULED ? h('div', { class: 'row' }, paceSelect(c)) : null,
      h('div', { class: 'btn-row' }, primary, secondary),
    ];
  }

  function stopButton() {
    return h('button', { class: 'btn btn-danger-ghost', onclick: async () => {
      if (await confirmDialog({ title: t('send.stopTitle'), message: t('send.stopBody'), confirmLabel: t('send.stop'), danger: true })) await guard(() => api.stop());
    } }, t('send.stop'));
  }

  function unconfirmedBox(c) {
    const list = c.contacts.filter((x) => x.status === STATUS.UNCONFIRMED);
    if (!list.length) return null;
    const locked = c.status === RUNNING || c.status === SCHEDULED;
    const ids = list.map((x) => x.id);
    return h('div', { class: 'problem problem-warning', role: 'alert' },
      h('span', { class: 'problem-icon' }, icon('alert', 20)),
      h('div', { class: 'problem-body' },
        h('strong', {}, t('unconfirmed.title', { n: list.length })),
        h('p', {}, t('unconfirmed.body')),
        h('ul', { class: 'list-plain' }, list.slice(0, 20).map((x) => h('li', {},
          h('span', { class: 'truncate' }, `${x.name || ''} +${x.phone}`),
          h('span', { class: 'btn-row' },
            h('button', { class: 'btn btn-secondary btn-sm', disabled: locked, onclick: () => guard(() => api.resolveUnconfirmed([x.id], true)) }, t('unconfirmed.wasSent')),
            h('button', { class: 'btn btn-ghost btn-sm', disabled: locked, onclick: () => guard(() => api.resolveUnconfirmed([x.id], false)) }, t('unconfirmed.sendAgain')))))),
        list.length > 1 ? h('div', { class: 'btn-row' },
          h('button', { class: 'btn btn-secondary btn-sm', disabled: locked, onclick: () => guard(() => api.resolveUnconfirmed(ids, true)) }, t('unconfirmed.allSent'))) : null,
        locked ? h('p', { class: 'small muted' }, t('unconfirmed.pauseFirst')) : null));
  }

  function update() {
    const c = ctx.state.campaign;
    const s = visibleStats(c);
    if (document.activeElement !== nameInput) nameInput.value = c.name;

    const problems = [];
    if (c.lastErrorCode && c.status === PAUSED) problems.push(problemBox(c.lastErrorCode, ctx, { detail: c.lastError, tone: c.lastErrorCode === 'SESSION_LIMIT' || c.lastErrorCode === 'RESTARTED' ? 'warning' : 'error' }));
    else if (c.lastError && c.status === PAUSED) problems.push(problemBox('UNKNOWN', ctx, { detail: c.lastError }));
    const wa = ctx.state.wa;
    if (wa && wa.state !== 'ready' && (c.status === RUNNING || c.status === IDLE) && c.contacts.length) problems.push(problemBox(wa.state, ctx, { tone: 'warning' }));
    problems.push(unconfirmedBox(c));
    setChildren(banner, ...problems);

    if (!c.contacts.length) {
      setChildren(main, h('h2', {}, t('send.noContactsTitle')), h('p', { class: 'muted' }, t('send.noContacts')),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-primary', onclick: () => ctx.go('contacts') }, t('send.addContacts'))));
    } else if (c.status === IDLE) {
      if (document.activeElement !== whenInput) setChildren(main, ...setupCard(c, s));
    } else {
      setChildren(main, ...progressCard(c, s));
    }
    resultsCard.hidden = c.status === IDLE || !c.contacts.length;
    if (!resultsCard.hidden) results.update();
    advanced.update();
  }

  /** Every second: just the countdown text. */
  function tick() {
    const c = ctx.state.campaign;
    if (c.status === RUNNING && c.waitingUntil) countdown.textContent = formatClock(c.waitingUntil - Date.now());
  }

  return { el, update, tick };
}

/** Before starting: WhatsApp must be ready, else show the problem with its fix. */
async function ensureReady(ctx) {
  const status = await api.checkWhatsApp().catch(() => null);
  ctx.setWa(status);
  if (status?.state === 'ready') return true;
  const { openConnectionCheck } = await import('../problems.js');
  await openConnectionCheck(ctx);
  return false;
}

async function newCampaign(ctx) {
  if (await confirmDialog({ title: t('send.newTitle'), message: t('send.newBody'), confirmLabel: t('send.newCampaign') })) {
    if (await guard(() => api.newCampaign())) ctx.go('contacts');
  }
}

/** Advanced settings (closed by default). Each change is saved at once. */
function createAdvanced(ctx) {
  const save = (settings) => guard(() => api.updateSetup({ settings }));
  const num = (key, label, hint, unit) => {
    const [min, max] = SETTING_BOUNDS[key];
    const input = h('input', { class: 'input', type: 'number', min, max, step: 1, onchange: (e) => { if (e.target.checkValidity()) save({ [key]: Number(e.target.value) }); else e.target.reportValidity(); } });
    return { key, input, el: h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), h('div', { class: 'row' }, input, h('span', { class: 'muted small' }, unit)), h('span', { class: 'field-hint' }, hint)) };
  };
  const hoursOn = h('input', { type: 'checkbox', onchange: (e) => save({ hoursEnabled: e.target.checked }) });
  const hoursFrom = h('input', { class: 'input', type: 'time', 'aria-label': t('adv.hoursFrom'), onchange: (e) => e.target.value && save({ hoursStart: timeToMinutes(e.target.value) }) });
  const hoursTo = h('input', { class: 'input', type: 'time', 'aria-label': t('adv.hoursTo'), onchange: (e) => e.target.value && save({ hoursEnd: timeToMinutes(e.target.value) }) });
  const fields = [
    num('skipRecentDays', t('adv.skipRecent'), t('adv.skipRecentHint'), t('adv.days')),
    num('delayBetween', t('adv.pace'), t('adv.paceHint'), t('adv.seconds')),
    num('maxPerSession', t('adv.sessionLimit'), t('adv.sessionLimitHint'), t('adv.messages')),
    num('chatLoadTimeout', t('adv.timeout'), t('adv.timeoutHint'), t('adv.seconds')),
    num('delayBeforeOpen', t('adv.beforeOpen'), t('adv.beforeOpenHint'), t('adv.seconds')),
    num('delayBeforeSend', t('adv.beforeSend'), t('adv.beforeSendHint'), t('adv.seconds')),
  ];
  const mode = h('select', { class: 'input', onchange: (e) => save({ openMode: e.target.value }) },
    h('option', { value: 'fast' }, t('adv.modeFast')), h('option', { value: 'reload' }, t('adv.modeReload')));
  const focus = h('input', { type: 'checkbox', onchange: (e) => save({ focusWhatsAppTab: e.target.checked }) });

  const el = details(t('adv.title'),
    h('div', { class: 'stack' },
      h('label', { class: 'check-row' }, hoursOn, h('span', {}, h('strong', {}, t('adv.hours')), h('br'), h('span', { class: 'muted small' }, t('adv.hoursHint')))),
      h('div', { class: 'row' }, hoursFrom, h('span', {}, '–'), hoursTo)),
    h('div', { class: 'form-grid' }, fields.map((f) => f.el),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, t('adv.mode')), mode, h('span', { class: 'field-hint' }, t('adv.modeHint')))),
    h('label', { class: 'check-row' }, focus, h('span', {}, t('adv.focus'))));

  function update() {
    if (el.contains(document.activeElement)) return;
    const s = ctx.state.campaign.settings;
    hoursOn.checked = s.hoursEnabled;
    hoursFrom.value = minutesToTime(s.hoursStart);
    hoursTo.value = minutesToTime(s.hoursEnd);
    for (const f of fields) f.input.value = s[f.key];
    mode.value = s.openMode;
    focus.checked = s.focusWhatsAppTab;
  }
  return { el, update };
}
