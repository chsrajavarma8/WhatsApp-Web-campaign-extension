/**
 * Paged contact table used by Contacts (with include checkboxes) and Send
 * (results). Renders 50 rows at a time, so large lists stay fast.
 */
import { STATUS } from '../constants.js';
import { personalize } from '../message-template.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { h, setChildren, guard, statusBadge, statusKey, formatTime, debounce } from './dom.js';
import { describeProblem } from './problems.js';

const PAGE = 25;

/** Plain-language note for a contact, in the current language. */
export function contactNote(c) {
  const parts = [];
  for (const issue of c.issues || []) {
    if (issue.code === 'duplicate') parts.push(t('issue.duplicate', { row: /\d+/.exec(issue.message)?.[0] || '?' }));
    else parts.push(t(`issue.${issue.code}`));
  }
  if (c.notOnWhatsApp) parts.push(t('note.not_on_whatsapp'));
  if (c.noteCode) parts.push(c.noteCode === 'recent' && c.noteDays !== null ? t('note.recent', { n: c.noteDays }) : t(`note.${c.noteCode}`));
  else if (c.note && !c.notOnWhatsApp) parts.push(c.note);
  if (c.status === STATUS.FAILED && c.errorCode) parts.push(describeProblem(c.errorCode, c.error).title);
  else if (c.status === STATUS.FAILED && c.error) parts.push(c.error);
  return [...new Set(parts.filter(Boolean))].join(' · ');
}

const FILTERS = ['all', 'pending', 'sent', 'failed', 'unconfirmed', 'skipped', 'invalid'];

/**
 * @param {object} ctx
 * @param {{mode:'contacts'|'results'}} opts
 */
export function createContactTable(ctx, { mode }) {
  const view = { filter: 'all', search: '', page: 0 };
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('table.filter') });
  const search = h('input', {
    class: 'input', type: 'search', placeholder: t('table.search'), 'aria-label': t('table.search'),
    oninput: debounce((e) => { view.search = e.target.value.trim().toLowerCase(); view.page = 0; update(); }, 150),
  });
  const table = h('div', { class: 'table-wrap' });
  const pager = h('div', { class: 'pager' });
  const el = h('div', { class: 'stack' }, h('div', { class: 'toolbar' }, search), chips, table, pager);

  function matches(c) {
    if (c.isEmpty) return false;
    if (view.filter !== 'all' && statusKey(c.status) !== view.filter) return false;
    if (view.search && !`${c.name} ${c.phone} ${c.rawPhone}`.toLowerCase().includes(view.search)) return false;
    return true;
  }

  function update() {
    const campaign = ctx.state.campaign;
    const all = campaign.contacts;
    const counts = {};
    for (const c of all) if (!c.isEmpty) counts[statusKey(c.status)] = (counts[statusKey(c.status)] || 0) + 1;
    counts.all = all.filter((c) => !c.isEmpty).length;
    setChildren(chips, FILTERS.filter((f) => f === 'all' || counts[f]).map((f) =>
      h('button', { class: 'chip', 'aria-pressed': String(view.filter === f), onclick: () => { view.filter = f; view.page = 0; update(); } },
        `${t(f === 'all' ? 'table.all' : `status.${f}`)} (${counts[f] || 0})`)));

    const rows = all.filter(matches);
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    view.page = Math.min(view.page, pages - 1);
    const slice = rows.slice(view.page * PAGE, (view.page + 1) * PAGE);
    const editable = new Set([STATUS.PENDING, STATUS.SKIPPED, STATUS.PAUSED]);
    const locked = campaign.status === 'running' || campaign.status === 'scheduled';

    // The message column only appears once there is a message to show.
    const showMsg = !!campaign.template.trim();
    const head = mode === 'contacts'
      ? [h('th', {}, h('span', { class: 'sr-only' }, t('table.include'))), h('th', {}, t('table.name')), h('th', {}, t('table.phone')), showMsg ? h('th', { class: 'hide-sm' }, t('table.message')) : null, h('th', {}, t('table.status')), h('th', { class: 'hide-sm' }, t('table.note'))].filter(Boolean)
      : [h('th', {}, t('table.name')), h('th', {}, t('table.phone')), h('th', {}, t('table.status')), h('th', { class: 'hide-sm' }, t('table.time')), h('th', {}, t('table.note'))];

    const body = slice.map((c) => {
      const note = contactNote(c);
      if (mode === 'results') {
        return h('tr', {},
          h('td', {}, c.name || h('span', { class: 'muted' }, t('table.noName'))),
          h('td', { class: 'mono' }, c.phone ? `+${c.phone}` : c.rawPhone),
          h('td', {}, statusBadge(c.status)),
          h('td', { class: 'hide-sm muted' }, formatTime(c.timestamp)),
          h('td', { class: 'note' }, note));
      }
      const canToggle = !locked && !c.invalid && editable.has(c.status) && !c.noteCode;
      const preview = c.invalid ? '' : c.message || personalize(campaign.template, c).text;
      return h('tr', {},
        h('td', {}, h('input', {
          type: 'checkbox', checked: c.status !== STATUS.SKIPPED && !c.invalid, disabled: !canToggle,
          'aria-label': t('table.includeName', { name: c.name || c.rawPhone }),
          onchange: (e) => guard(() => api.setExcluded([c.id], !e.target.checked)),
        })),
        h('td', {}, c.name || h('span', { class: 'muted' }, t('table.noName'))),
        h('td', { class: 'mono' }, c.phone ? `+${c.phone}` : h('span', { class: 'muted' }, c.rawPhone || '–')),
        showMsg ? h('td', { class: 'msg hide-sm', title: preview }, preview) : null,
        h('td', {}, statusBadge(c.status)),
        h('td', { class: 'note hide-sm' }, note));
    });
    const cols = head.length;
    setChildren(table, h('table', { class: 'table' },
      h('thead', {}, h('tr', {}, head)),
      h('tbody', {}, body.length ? body : h('tr', {}, h('td', { colspan: cols, class: 'empty' }, t('table.none'))))));

    setChildren(pager,
      h('span', { class: 'muted small' }, t('table.showing', { from: rows.length ? view.page * PAGE + 1 : 0, to: Math.min(rows.length, (view.page + 1) * PAGE), n: rows.length })),
      pages > 1 ? h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-secondary btn-sm', disabled: view.page === 0, onclick: () => { view.page--; update(); } }, t('table.prev')),
        h('button', { class: 'btn btn-secondary btn-sm', disabled: view.page >= pages - 1, onclick: () => { view.page++; update(); } }, t('table.next'))) : null);
  }

  return { el, update };
}
