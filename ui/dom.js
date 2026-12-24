/**
 * Tiny DOM toolkit for the extension pages.
 * All user/CSV data is inserted as text nodes (never innerHTML) so contact
 * names or messages can't inject markup.
 */
import { STATUS } from '../constants.js';
import { t, dateLocale } from './i18n.js';

const PROP_KEYS = new Set(['value', 'checked', 'disabled', 'selected', 'readOnly', 'indeterminate', 'hidden', 'open']);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (PROP_KEYS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** Like el.replaceChildren(), but skips null/false/undefined. */
export function setChildren(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
  append(el, children);
  return el;
}

/** 24x24 line icons (stroke = currentColor). */
const ICONS = {
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  flask: 'M9 3h6M10 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L14 9V3M7 15h10',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  check: 'M20 6 9 17l-5-5',
  x: 'M18 6 6 18M6 6l12 12',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  paperclip: 'm21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  contrast: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 2v20',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  wifi: 'M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0M12 20h.01',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  play: 'M6 4l14 8-14 8z',
  skip: 'M5 4l10 8-10 8V4zM19 5v14',
  refresh: 'M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15',
  trash: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  arrowRight: 'M5 12h14M12 5l7 7-7 7',
  arrowLeft: 'M19 12H5M12 19l-7-7 7-7',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
  ban: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM4.9 4.9l14.2 14.2',
  calendar: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  plus: 'M12 5v14M5 12h14',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
};

export function icon(name, size = 18) {
  return svg('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' },
    svg('path', { d: ICONS[name] || ICONS.help }));
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function debounce(fn, ms) {
  let timer;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.flush = (...args) => {
    clearTimeout(timer);
    return fn(...args);
  };
  return wrapped;
}

/* ---------------- formatting ---------------- */

export function formatTime(ts, withDate = true) {
  if (!ts) return '';
  const d = new Date(ts);
  return withDate ? d.toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }) : d.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' });
}

export const formatNumber = (n) => Number(n || 0).toLocaleString(dateLocale());

/** Countdown text: 0:45, 14:59, 1:02:03. */
export function formatClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hh = Math.floor(total / 3600);
  const mm = Math.floor((total % 3600) / 60);
  const ss = String(total % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

/** "45 sec", "3 min", "1 h 20 min" in the current language. */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const hrs = Math.floor(total / 3600);
  const min = Math.round((total % 3600) / 60);
  if (hrs) return min ? t('time.hoursMinutes', { h: hrs, m: min }) : t('time.hours', { n: hrs });
  if (total >= 60) return t('time.minutes', { n: Math.max(1, Math.round(total / 60)) });
  return t('time.seconds', { n: total });
}

const STATUS_KEY = {
  [STATUS.PENDING]: 'pending',
  [STATUS.PROCESSING]: 'processing',
  [STATUS.SENT]: 'sent',
  [STATUS.FAILED]: 'failed',
  [STATUS.INVALID]: 'invalid',
  [STATUS.SKIPPED]: 'skipped',
  [STATUS.PAUSED]: 'pending',
  [STATUS.UNCONFIRMED]: 'unconfirmed',
};

export const statusKey = (status) => STATUS_KEY[status] || 'pending';
export const statusLabel = (status) => t(`status.${statusKey(status)}`);

export function statusBadge(status) {
  return h('span', { class: `badge badge-${statusKey(status)}` }, statusLabel(status));
}

/* ---------------- toasts ---------------- */

export function toast(message, type = 'info', ms = 4000) {
  let host = $('#toasts');
  if (!host) {
    host = h('div', { id: 'toasts', class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const el = h('div', { class: `toast toast-${type}` }, message);
  host.append(el);
  setTimeout(() => {
    el.classList.add('toast-out');
    setTimeout(() => el.remove(), 300);
  }, ms);
}

/** Runs an async action, showing a toast on error. Returns the result or undefined. */
export async function guard(fn, successMessage) {
  try {
    const r = await fn();
    if (successMessage) toast(successMessage, 'success');
    return r;
  } catch (err) {
    toast(err?.message || String(err), 'error', 7000);
    return undefined;
  }
}

/* ---------------- dialogs ---------------- */

/**
 * Opens a modal dialog. Resolves with the clicked action's value (or what its
 * onClick returned), or null when dismissed. onClick may return false to keep
 * it open. Focus stays inside the dialog and returns to where it was.
 */
export function openModal({ title, body, actions = [], wide = false }) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const previousId = previous?.id; // the element may be re-rendered while the dialog is open
    const overlay = h('div', { class: 'modal-overlay' });
    const onKey = (e) => {
      if (e.key === 'Escape') close(null);
      if (e.key === 'Tab') {
        const items = $$('button:not([disabled]), input:not([disabled]), select, textarea, a[href], [tabindex]:not([tabindex="-1"])', dialog);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    function close(value) {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      (previous?.isConnected ? previous : previousId && document.getElementById(previousId))?.focus?.();
      resolve(value);
    }
    const buttons = actions.map((a) =>
      h('button', {
        class: `btn ${a.variant || 'btn-secondary'}`,
        'data-role': a.role || null,
        disabled: a.disabled || false,
        onclick: async () => {
          if (!a.onClick) return close(a.value ?? null);
          const r = await a.onClick();
          if (r === false) return;
          close(r === undefined ? a.value ?? null : r);
        },
      }, a.label));
    const titleId = `modal-title-${Date.now()}`;
    const dialog = h('div', { class: `modal${wide ? ' modal-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      h('div', { class: 'modal-header' },
        h('h2', { id: titleId }, title),
        h('button', { class: 'icon-btn', 'aria-label': t('common.close'), onclick: () => close(null) }, icon('x', 18))),
      h('div', { class: 'modal-body' }, body),
      buttons.length ? h('div', { class: 'modal-actions' }, buttons) : null);
    overlay.append(dialog);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(null); });
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
    (dialog.querySelector('input:not([type=checkbox]), textarea') || dialog.querySelector('.btn-primary, .btn-danger') || dialog.querySelector('button'))?.focus();
  });
}

export function confirmDialog({ title, message, confirmLabel, danger = false }) {
  return openModal({
    title,
    body: typeof message === 'string' ? h('p', {}, message) : message,
    actions: [
      { label: t('common.cancel'), value: false },
      { label: confirmLabel || t('common.ok'), variant: danger ? 'btn-danger' : 'btn-primary', value: true, role: 'confirm' },
    ],
  }).then((v) => v === true);
}

/** A collapsible section (closed by default) for advanced options. */
export function details(summary, ...children) {
  return h('details', { class: 'more' }, h('summary', {}, summary), h('div', { class: 'more-body' }, children));
}
