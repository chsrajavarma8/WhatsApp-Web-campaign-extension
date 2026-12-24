/**
 * Plain-language problems with one button that fixes each: used for paused
 * campaigns, failed contacts, the connection chip and "Check connection".
 */
import { api } from './api.js';
import { t } from './i18n.js';
import { h, icon, openModal, setChildren, guard } from './dom.js';

/** Fix button for each problem: what it says and what it does. */
const FIXES = {
  open_wa: { label: 'fix.openWhatsApp', run: () => api.openWhatsApp() },
  show_wa: { label: 'fix.showWhatsApp', run: () => api.openWhatsApp() },
  reload_wa: { label: 'fix.reloadWhatsApp', run: () => api.reloadWhatsApp() },
  check: { label: 'fix.checkConnection', run: (ctx) => openConnectionCheck(ctx) },
  contacts: { label: 'fix.editContacts', run: (ctx) => ctx.go('contacts') },
  message: { label: 'fix.chooseFile', run: (ctx) => ctx.go('message') },
  resume: { label: 'fix.resume', run: () => api.resume() },
};

/** Problem code (connection state or error code) -> fix id. */
const FIX_FOR = {
  offline: 'check', no_tab: 'open_wa', no_script: 'reload_wa', not_logged_in: 'show_wa', loading: 'show_wa', elsewhere: 'show_wa',
  OFFLINE: 'check', NO_TAB: 'open_wa', TAB_CLOSED: 'open_wa', NOT_LOGGED_IN: 'show_wa', WA_ELSEWHERE: 'show_wa',
  WA_LOAD_TIMEOUT: 'reload_wa', NO_RESPONSE: 'reload_wa', CHAT_OPEN_TIMEOUT: 'check', COMPOSER_UNAVAILABLE: 'reload_wa',
  COMPOSER_INSERT_FAILED: 'reload_wa', SEND_FAILED: 'reload_wa', ATTACH_FAILED: 'reload_wa', REPEATED_FAILURES: 'check',
  INVALID_NUMBER: 'contacts', ATTACHMENT_MISSING: 'message', WRONG_CHAT: 'resume', RESTARTED: 'resume',
  SESSION_LIMIT: 'resume', SCHEDULE_MISSED: 'resume', SCHEDULE_FAILED: 'check',
};

const KNOWN = new Set(Object.keys(FIX_FOR).concat(['CHAT_OPEN_FAILED', 'UNKNOWN']));

/** {title, body, fixId} for a problem code. Unknown codes use the raw detail text. */
export function describeProblem(code, detail = '') {
  const key = KNOWN.has(code) ? code : 'UNKNOWN';
  return {
    title: t(`problem.${key}.title`),
    body: key === 'UNKNOWN' && detail ? detail : t(`problem.${key}.body`),
    fixId: FIX_FOR[code] || null,
  };
}

export function fixButton(fixId, ctx, variant = 'btn-primary') {
  const fix = FIXES[fixId];
  if (!fix) return null;
  return h('button', { class: `btn ${variant}`, onclick: () => guard(() => fix.run(ctx)) }, t(fix.label));
}

/** A problem box: icon, title, plain explanation, fix button (and optional details). */
export function problemBox(code, ctx, { detail = '', extra = null, tone = 'error' } = {}) {
  const p = describeProblem(code, detail);
  return h('div', { class: `problem problem-${tone}`, role: 'alert' },
    h('span', { class: 'problem-icon' }, icon('alert', 20)),
    h('div', { class: 'problem-body' },
      h('strong', {}, p.title),
      h('p', {}, p.body),
      detail && p.body !== detail ? h('details', { class: 'problem-detail' }, h('summary', {}, t('common.technicalDetails')), h('code', {}, detail)) : null,
      h('div', { class: 'btn-row' }, fixButton(p.fixId, ctx), extra)));
}

const CHECKS = ['internet', 'tab', 'connected', 'logged_in', 'this_window'];

/** "Check connection": runs every check and shows exactly what is not working. */
export async function openConnectionCheck(ctx) {
  const list = h('ol', { class: 'checks' });
  const result = h('div', {});
  const run = async () => {
    setChildren(list, CHECKS.map((id) => h('li', { class: 'check-running' }, h('span', { class: 'check-mark' }, '…'), t(`check.${id}`))));
    setChildren(result);
    const status = await api.checkWhatsApp().catch((err) => ({ state: 'error', checks: [], label: err.message }));
    ctx?.setWa?.(status);
    const byId = Object.fromEntries((status.checks || []).map((c) => [c.id, c.ok]));
    setChildren(list, CHECKS.map((id) => {
      const ok = byId[id];
      const cls = ok === true ? 'check-ok' : ok === false ? 'check-bad' : 'check-unknown';
      return h('li', { class: cls },
        h('span', { class: 'check-mark', 'aria-hidden': 'true' }, ok === true ? icon('check', 16) : ok === false ? icon('x', 16) : '–'),
        h('span', {}, t(`check.${id}`)),
        h('span', { class: 'sr-only' }, ok === true ? t('check.passed') : ok === false ? t('check.failed') : t('check.notChecked')));
    }));
    if (status.state === 'ready') {
      setChildren(result,
        h('div', { class: 'notice notice-success' }, icon('check', 18), h('span', {}, t('check.allGood'))),
        status.tabCount > 1 ? h('div', { class: 'notice notice-warning' }, t('check.manyTabs', { n: status.tabCount })) : null);
    } else if (status.state === 'error') {
      setChildren(result, problemBox('UNKNOWN', ctx, { detail: status.label }));
    } else {
      setChildren(result, problemBox(status.state, ctx));
    }
  };
  const body = h('div', { class: 'stack' }, list, result);
  run();
  await openModal({
    title: t('check.title'),
    body,
    actions: [{ label: t('check.again'), variant: 'btn-secondary', onClick: () => { run(); return false; } }, { label: t('common.close'), variant: 'btn-primary', value: true }],
  });
}

/** Short connection chip text and tone for the header. */
export function connectionChip(wa) {
  if (!wa) return { tone: 'unknown', text: t('conn.checking') };
  if (wa.state === 'ready') return { tone: 'ok', text: t('conn.ready') };
  if (wa.state === 'loading') return { tone: 'warn', text: t('problem.loading.title') };
  return { tone: 'bad', text: describeProblem(wa.state).title };
}
