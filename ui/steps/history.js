/** History: past campaigns (export, use again, delete) and backup / restore. */
import { db, blobToBase64 } from '../../db.js';
import { store } from '../../storage.js';
import { makeBackup, parseBackup } from '../../backup.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, icon, setChildren, guard, toast, confirmDialog, formatTime, formatNumber } from '../dom.js';
import { exportResults, downloadText, stamp } from '../export.js';

/** Collects everything into one backup object. */
export async function buildBackup(campaign) {
  const [templates, doNotContact, sentIndex, prefs, summaries, snapshots, files] = await Promise.all([
    store.getTemplates(), store.getDoNotContact(), store.getSentIndex(), store.getPrefs(), db.listHistory(), db.allSnapshots(), db.allFiles(),
  ]);
  const byId = new Map(snapshots.map((x) => [x.id, x.campaign]));
  return makeBackup({
    campaign,
    templates,
    doNotContact,
    sentIndex,
    prefs,
    history: summaries.filter((x) => byId.has(x.id)).map((summary) => ({ summary, campaign: byId.get(summary.id) })),
    files: await Promise.all(files.map(async (f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, data: await blobToBase64(f.blob) }))),
  });
}

export async function downloadBackup(campaign) {
  const backup = await buildBackup(campaign);
  downloadText(`campaign-sender-backup-${stamp(Date.now()).replace(/[: ]/g, '-')}.json`, JSON.stringify(backup), 'application/json');
  return true;
}

export function create(ctx) {
  let entries = null;
  const list = h('div', { class: 'stack' });
  const restoreInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; restore(ctx, f); } });

  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, t('history.title')), h('p', {}, t('history.subtitle'))),
      h('button', { class: 'btn btn-ghost', onclick: () => ctx.go('contacts') }, icon('arrowLeft', 18), t('history.backToCampaign'))),
    h('section', { class: 'card' }, h('h2', {}, t('history.past')), list),
    h('section', { class: 'card stack' },
      h('h2', {}, t('backup.title')),
      h('p', { class: 'muted' }, t('backup.explain')),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-primary', onclick: () => guard(() => downloadBackup(ctx.state.campaign), t('backup.downloaded')) }, icon('download', 18), t('backup.download')),
        h('button', { class: 'btn btn-secondary', onclick: () => restoreInput.click() }, icon('upload', 18), t('backup.restore')),
        restoreInput)));

  async function load() {
    entries = await db.listHistory().catch(() => []);
    draw();
  }

  function draw() {
    if (!entries) return setChildren(list, h('p', { class: 'muted' }, t('common.loading')));
    if (!entries.length) return setChildren(list, h('p', { class: 'muted' }, t('history.empty')));
    const locked = ['running', 'scheduled'].includes(ctx.state.campaign.status);
    setChildren(list, h('ul', { class: 'list-plain' }, entries.map((e) => h('li', { style: { flexWrap: 'wrap' } },
      h('div', { class: 'grow' },
        h('strong', {}, e.name),
        h('div', { class: 'small muted' }, [
          formatTime(e.finishedAt || e.archivedAt),
          e.kind === 'draft' ? t('history.draft') : null,
          t('history.counts', { sent: formatNumber(e.stats.sent), total: formatNumber(e.stats.total), failed: formatNumber(e.stats.failed + e.stats.invalid) }),
        ].filter(Boolean).join(' · '))),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn btn-secondary btn-sm', onclick: () => guard(async () => exportResults(await db.getSnapshot(e.id))) }, icon('download', 14), t('history.export')),
        h('button', { class: 'btn btn-secondary btn-sm', disabled: locked, onclick: () => reuse(e) }, icon('refresh', 14), t('history.useAgain')),
        h('button', { class: 'btn btn-danger-ghost btn-sm', 'aria-label': t('history.deleteName', { name: e.name }), onclick: () => remove(e) }, icon('trash', 14)))))));
  }

  async function reuse(e) {
    if (!(await confirmDialog({ title: t('history.useAgainTitle'), message: t('history.useAgainBody', { name: e.name }), confirmLabel: t('history.useAgain') }))) return;
    if (await guard(() => api.reuseHistory(e.id))) ctx.go('contacts');
  }

  async function remove(e) {
    if (!(await confirmDialog({ title: t('history.deleteTitle'), message: t('history.deleteBody', { name: e.name }), confirmLabel: t('common.delete'), danger: true }))) return;
    await guard(() => db.deleteHistory(e.id));
    load();
  }

  return { el, update: () => { load(); } };
}

async function restore(ctx, file) {
  if (!file) return;
  const text = await file.text();
  const parsed = parseBackup(text);
  if (!parsed.ok) return toast(parsed.error, 'error', 8000);
  const s = parsed.summary;
  const ok = await confirmDialog({
    title: t('backup.restoreTitle'),
    message: h('div', { class: 'stack' },
      h('p', {}, t('backup.restoreBody', { contacts: s.contacts, history: s.history, templates: s.templates, dnc: s.doNotContact })),
      h('p', { class: 'muted small' }, t('backup.restoreSafety'))),
    confirmLabel: t('backup.restore'),
    danger: true,
  });
  if (!ok) return;
  // Safety copy of the current data before anything is replaced.
  if (!(await guard(() => downloadBackup(ctx.state.campaign)))) return;
  if (await guard(() => api.restoreBackup(text), t('backup.restored'))) ctx.go('contacts');
}
