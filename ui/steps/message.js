/** Step 2 · Message: editor with placeholders and formatting, attachment, saved messages, live preview. */
import { CAMPAIGN_STATE, STATUS, MAX_ATTACHMENT_BYTES, ATTACHMENT_TYPES } from '../../constants.js';
import { personalize, extractPlaceholders, availablePlaceholders, normalizeKey, formatTokens, toggleFormat } from '../../message-template.js';
import { store } from '../../storage.js';
import { db } from '../../db.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, icon, setChildren, guard, toast, debounce, confirmDialog, details, openModal } from '../dom.js';

const MAX_LEN = 4096;
const FORMATS = [
  { marker: '*', label: 'B', key: 'message.bold', style: { fontWeight: 700 } },
  { marker: '_', label: 'I', key: 'message.italic', style: { fontStyle: 'italic' } },
  { marker: '~', label: 'S', key: 'message.strike', style: { textDecoration: 'line-through' } },
  { marker: '```', label: '</>', key: 'message.mono', style: { fontFamily: 'monospace' } },
];

/** WhatsApp-formatted text as DOM nodes (no innerHTML). */
export function formattedNodes(text) {
  const TAG = { bold: 'strong', italic: 'em', strike: 's', mono: 'code' };
  const build = (tokens) => tokens.map((tok) => (typeof tok === 'string' ? tok : h(TAG[tok.type], {}, build(tok.children))));
  return build(formatTokens(text));
}

/** Chat-bubble preview: attachment (image thumbnail or file name) and formatted text. */
export function bubble(text, attachment, imageUrl) {
  return h('div', { class: 'bubble' },
    attachment ? (imageUrl ? h('img', { src: imageUrl, alt: attachment.name }) : h('div', { class: 'bubble-file' }, icon('file', 20), attachment.name)) : null,
    text ? formattedNodes(text) : null);
}

let imageCache = { id: null, url: null };
/** Object URL for an image attachment (cached), or null for PDFs. */
export async function attachmentImageUrl(attachment) {
  if (!attachment || !attachment.type.startsWith('image/')) return null;
  if (imageCache.id === attachment.id) return imageCache.url;
  const file = await db.getFile(attachment.id).catch(() => null);
  if (imageCache.url) URL.revokeObjectURL(imageCache.url);
  imageCache = { id: attachment.id, url: file ? URL.createObjectURL(file.blob) : null };
  return imageCache.url;
}

export function create(ctx) {
  let lastSaved = null;
  const save = debounce((value) => {
    lastSaved = value;
    return guard(() => api.updateSetup({ template: value }));
  }, 400);

  const textarea = h('textarea', {
    class: 'input composer', rows: 9, maxlength: MAX_LEN, id: 'message-text',
    placeholder: t('message.placeholder'),
    oninput: () => { ctx.state.campaign.template = textarea.value; save(textarea.value); renderLive(); },
    onblur: () => { if (!textarea.readOnly && textarea.value !== lastSaved) save.flush(textarea.value); },
  });

  const applyFormat = (marker) => {
    if (textarea.readOnly) return;
    const r = toggleFormat(textarea.value, textarea.selectionStart, textarea.selectionEnd, marker);
    textarea.value = r.value;
    textarea.focus();
    textarea.setSelectionRange(r.start, r.end);
    textarea.dispatchEvent(new Event('input'));
  };
  const insert = (text) => {
    if (textarea.readOnly) return;
    const { selectionStart: s, selectionEnd: e, value } = textarea;
    textarea.value = value.slice(0, s) + text + value.slice(e);
    textarea.focus();
    textarea.setSelectionRange(s + text.length, s + text.length);
    textarea.dispatchEvent(new Event('input'));
  };
  textarea.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const marker = { b: '*', i: '_' }[e.key.toLowerCase()];
    if (marker) { e.preventDefault(); applyFormat(marker); }
  });

  const tools = h('div', { class: 'editor-tools', role: 'toolbar', 'aria-label': t('message.formatting') },
    FORMATS.map((f) => h('button', { class: 'fmt-btn', type: 'button', title: t(f.key), 'aria-label': t(f.key), style: f.style, onclick: () => applyFormat(f.marker) }, f.label)));
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': t('message.insert') });
  const meta = h('div', { class: 'row small muted' });
  const warnings = h('div', { class: 'stack' });

  // Attachment
  const fileInput = h('input', { type: 'file', accept: ATTACHMENT_TYPES.join(','), hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; attach(ctx, f); } });
  const attachBox = h('div', {});

  // Saved messages
  const templateSel = h('select', { class: 'input input-sm', 'aria-label': t('message.useSaved'), onchange: (e) => useTemplate(ctx, e.target, textarea) });
  const savedList = h('div', {});

  // Preview
  const previewNav = h('div', { class: 'preview-nav' });
  const phone = h('div', { class: 'phone', 'aria-live': 'polite' });
  const previewNote = h('div', {});

  const lockNotice = h('div', { class: 'notice notice-warning', hidden: true }, icon('alert', 18), h('span', {}, t('message.locked')));
  const nextBtn = h('button', { class: 'btn btn-primary btn-lg', onclick: () => ctx.go('test') }, t('message.next'), icon('arrowRight', 18));

  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, t('message.title')), h('p', {}, t('message.subtitle')))),
    lockNotice,
    h('div', { class: 'grid-2' },
      h('section', { class: 'card stack' },
        h('div', { class: 'card-head' }, h('label', { for: 'message-text' }, h('h2', {}, t('message.yourMessage'))), templateSel),
        tools, textarea, meta,
        h('div', {}, h('div', { class: 'field-label', style: { marginBottom: '6px' } }, t('message.insert')), chips),
        warnings,
        h('div', { class: 'stack' }, h('div', { class: 'field-label' }, t('message.attachment')), fileInput, attachBox)),
      h('section', { class: 'card' }, h('h2', {}, t('message.preview')), previewNav, phone, previewNote)),
    details(t('message.savedTitle'), savedList),
    h('div', { class: 'next-bar' }, h('button', { class: 'btn btn-ghost', onclick: () => ctx.go('contacts') }, icon('arrowLeft', 18), t('common.back')), nextBtn));

  function renderLive() {
    const c = ctx.state.campaign;
    const tpl = textarea.value;
    const used = extractPlaceholders(tpl);
    setChildren(meta, h('span', {}, t('message.length', { n: tpl.length, max: MAX_LEN })));

    const known = new Set([...c.source.headers, 'Name', 'First Name', 'Phone'].map(normalizeKey));
    const unknown = c.contacts.length ? used.filter((p) => !known.has(normalizeKey(p))) : [];
    const list = [];
    if (unknown.length) list.push(h('div', { class: 'notice notice-warning' }, icon('alert', 18), h('span', {}, t('message.unknown', { list: unknown.map((p) => `{${p}}`).join(', ') }))));
    if (c.contacts.length && used.length) {
      const counts = {};
      for (const x of c.contacts) {
        if (x.status !== STATUS.PENDING && x.status !== STATUS.PAUSED) continue;
        for (const m of personalize(tpl, x).missing) counts[m] = (counts[m] || 0) + 1;
      }
      const [first] = Object.keys(counts);
      if (first) list.push(h('div', { class: 'notice' }, icon('help', 18), h('span', {}, t('message.empty', { name: `{${first}}`, n: counts[first], example: `{${first}|…}` }))));
    }
    setChildren(warnings, ...list);
    renderPreview();
  }

  async function renderPreview() {
    const c = ctx.state.campaign;
    const list = c.contacts.filter((x) => !x.isEmpty && !x.invalid);
    const contact = ctx.previewContact();
    const idx = contact ? list.indexOf(contact) : -1;
    setChildren(previewNav,
      h('button', { class: 'icon-btn', disabled: idx <= 0, 'aria-label': t('message.prevContact'), onclick: () => ctx.setPreview(list[idx - 1].id) }, icon('arrowLeft', 16)),
      h('span', { class: 'truncate small' }, contact ? `${contact.name || t('table.noName')} · +${contact.phone}` : t('message.noContact')),
      h('button', { class: 'icon-btn', disabled: idx < 0 || idx >= list.length - 1, 'aria-label': t('message.nextContact'), onclick: () => ctx.setPreview(list[idx + 1].id) }, icon('arrowRight', 16)));
    const r = contact ? personalize(textarea.value, contact) : { text: textarea.value, missing: [] };
    const url = await attachmentImageUrl(c.attachment);
    if (!r.text && !c.attachment) setChildren(phone, h('p', { class: 'muted' }, t('message.previewEmpty')));
    else setChildren(phone, bubble(r.text, c.attachment, url));
    setChildren(previewNote, r.missing.length ? h('p', { class: 'small muted', style: { marginTop: '8px' } }, t('message.missingHere', { list: r.missing.join(', ') })) : null);
  }

  function update() {
    const c = ctx.state.campaign;
    const locked = c.status === CAMPAIGN_STATE.RUNNING || c.status === CAMPAIGN_STATE.SCHEDULED;
    if (document.activeElement !== textarea && textarea.value !== c.template) textarea.value = c.template;
    textarea.readOnly = locked;
    lockNotice.hidden = !locked;

    const cols = c.source.headers.filter((x) => x !== c.source.phoneColumn && x !== c.source.nameColumn);
    setChildren(chips, availablePlaceholders(cols, { hasName: true }).map((p) =>
      h('button', { class: 'chip', type: 'button', disabled: locked, onclick: () => insert(`{${p}}`) }, `{${p}}`)));

    setChildren(attachBox, c.attachment
      ? h('div', { class: 'attachment' }, icon(c.attachment.type.startsWith('image/') ? 'paperclip' : 'file', 20),
        h('div', { class: 'grow' }, h('div', { class: 'truncate' }, c.attachment.name), h('div', { class: 'small muted' }, `${Math.max(1, Math.round(c.attachment.size / 1024))} KB · ${t('message.captionHint')}`)),
        h('button', { class: 'btn btn-danger-ghost btn-sm', disabled: locked, onclick: () => guard(() => api.setAttachment(null)) }, t('common.remove')))
      : h('button', { class: 'btn btn-secondary', disabled: locked, onclick: () => fileInput.click() }, icon('paperclip', 16), t('message.addFile')));

    const templates = ctx.state.templates;
    setChildren(templateSel, h('option', { value: '' }, t('message.useSaved')), templates.map((x) => h('option', { value: x.id }, x.name)));
    templateSel.disabled = locked || !templates.length;
    setChildren(savedList,
      h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-secondary btn-sm', onclick: () => saveTemplate(textarea.value) }, t('message.saveCurrent'))),
      templates.length
        ? h('ul', { class: 'list-plain' }, templates.map((x) => h('li', {},
          h('span', { class: 'truncate' }, x.name),
          h('button', { class: 'btn btn-danger-ghost btn-sm', 'aria-label': t('message.deleteSaved', { name: x.name }), onclick: () => deleteTemplate(x) }, t('common.delete')))))
        : h('p', { class: 'muted small' }, t('message.noSaved')));

    nextBtn.disabled = !(c.template.trim() || c.attachment);
    renderLive();
  }

  return { el, update };
}

async function attach(ctx, file) {
  if (!file) return;
  if (!ATTACHMENT_TYPES.includes(file.type)) return toast(t('message.fileType'), 'error', 7000);
  if (file.size > MAX_ATTACHMENT_BYTES) return toast(t('message.fileSize'), 'error', 7000);
  const meta = { id: `f-${Date.now().toString(36)}`, name: file.name, type: file.type, size: file.size };
  await guard(async () => {
    await db.putFile({ ...meta, blob: file });
    await api.setAttachment(meta);
  }, t('message.fileAdded'));
}

async function useTemplate(ctx, select, textarea) {
  const tpl = ctx.state.templates.find((x) => x.id === select.value);
  select.value = '';
  if (!tpl) return;
  if (textarea.value.trim() && textarea.value !== tpl.body) {
    if (!(await confirmDialog({ title: t('message.replaceTitle'), message: t('message.replaceBody', { name: tpl.name }), confirmLabel: t('message.replace') }))) return;
  }
  textarea.value = tpl.body;
  textarea.dispatchEvent(new Event('input'));
}

async function saveTemplate(body) {
  if (!body.trim()) return toast(t('message.writeFirst'), 'error');
  const input = h('input', { class: 'input', maxlength: 80, placeholder: t('message.savedNamePlaceholder') });
  const name = await openModal({
    title: t('message.saveCurrent'),
    body: h('label', { class: 'field' }, h('span', { class: 'field-label' }, t('message.savedName')), input),
    actions: [
      { label: t('common.cancel'), value: null },
      { label: t('common.save'), variant: 'btn-primary', onClick: () => input.value.trim() || (input.classList.add('input-error'), false) },
    ],
  });
  if (name) await guard(() => store.saveTemplate({ name, body }), t('message.saved', { name }));
}

async function deleteTemplate(tpl) {
  if (await confirmDialog({ title: t('message.deleteTitle'), message: t('message.deleteBody', { name: tpl.name }), confirmLabel: t('common.delete'), danger: true })) {
    await guard(() => store.deleteTemplate(tpl.id));
  }
}
