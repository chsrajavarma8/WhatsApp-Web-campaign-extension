/** Step 1 · Contacts: add from a CSV/Excel file or by pasting; review; do-not-contact list. */
import { CAMPAIGN_STATE, STATUS } from '../../constants.js';
import { parseCSV, parsePasted, readFileAsText } from '../../csv-parser.js';
import { parseXlsx } from '../../xlsx-reader.js';
import { detectColumns, buildContacts, rebuildContacts, normalizePhone } from '../../contacts.js';
import { store } from '../../storage.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, icon, setChildren, guard, toast, confirmDialog, details } from '../dom.js';
import { createContactTable } from '../contact-table.js';
import { downloadText } from '../export.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SAMPLE = 'Name,Phone,City\r\nAsha Test,919000000001,Hyderabad\r\nRavi Test,919000000002,Pune\r\n';

export function create(ctx) {
  let tab = 'file';
  const fileInput = h('input', {
    type: 'file', accept: '.csv,.xlsx,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'aria-label': t('contacts.chooseFile'), onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; addFromFile(ctx, f); },
  });
  const dropzone = h('label', { class: 'dropzone' },
    fileInput, icon('upload', 28),
    h('strong', {}, t('contacts.dropTitle')),
    h('span', { class: 'muted small' }, t('contacts.dropHint')));
  dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('dragover'); });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => { e.preventDefault(); dropzone.classList.remove('dragover'); addFromFile(ctx, e.dataTransfer.files[0]); });

  const pasteBox = h('textarea', { class: 'input', rows: 6, placeholder: t('contacts.pastePlaceholder'), 'aria-label': t('contacts.pasteLabel') });
  const pastePanel = h('div', { class: 'stack' }, pasteBox,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-secondary', onclick: () => addFromPaste(ctx, pasteBox) }, icon('plus', 16), t('contacts.addPasted'))));
  const filePanel = h('div', { class: 'stack' }, dropzone,
    h('button', { class: 'btn btn-ghost btn-sm', style: { alignSelf: 'flex-start' }, onclick: () => downloadText('sample-contacts.csv', SAMPLE) }, icon('download', 16), t('contacts.sample')));
  const tabs = h('div', { class: 'tabs', role: 'tablist' });
  const panel = h('div', {});
  const renderTabs = () => {
    setChildren(tabs, ['file', 'paste'].map((id) => h('button', {
      class: 'tab', role: 'tab', 'aria-selected': String(tab === id),
      onclick: () => { tab = id; renderTabs(); },
    }, t(`contacts.tab.${id}`))));
    setChildren(panel, tab === 'file' ? filePanel : pastePanel);
  };
  renderTabs();

  const addCard = h('section', { class: 'card' }, h('h2', {}, t('contacts.addTitle')), tabs, panel);
  const summary = h('div', { class: 'stack' });
  const table = createContactTable(ctx, { mode: 'contacts' });
  const listCard = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, t('contacts.listTitle'))), summary, table.el);

  // Column settings (advanced, closed by default)
  const onRemap = () => remap(ctx, { nameSel, phoneSel, ccInput, dupCheck });
  const nameSel = h('select', { class: 'input', onchange: onRemap });
  const phoneSel = h('select', { class: 'input', onchange: onRemap });
  const ccInput = h('input', { class: 'input', inputmode: 'numeric', maxlength: 4, placeholder: '91', onchange: onRemap });
  const dupCheck = h('input', { type: 'checkbox', onchange: onRemap });
  const columns = details(t('contacts.columnsTitle'),
    h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, t('contacts.nameColumn')), nameSel),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, t('contacts.phoneColumn')), phoneSel),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, t('contacts.countryCode')), ccInput, h('span', { class: 'field-hint' }, t('contacts.countryCodeHint')))),
    h('label', { class: 'check-row' }, dupCheck, h('span', {}, t('contacts.skipDuplicates'))));

  // Do-not-contact list
  const dncInput = h('textarea', { class: 'input', rows: 3, placeholder: t('dnc.placeholder'), 'aria-label': t('dnc.addLabel') });
  const dncList = h('div', {});
  const dncSummary = h('span', {});
  const dnc = details(dncSummary,
    h('p', { class: 'muted small' }, t('dnc.explain')),
    dncInput,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-secondary btn-sm', onclick: () => addDnc(ctx, dncInput) }, t('dnc.add'))),
    dncList);

  const nextBtn = h('button', { class: 'btn btn-primary btn-lg', onclick: () => ctx.go('message') }, t('contacts.next'), icon('arrowRight', 18));
  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, t('contacts.title')), h('p', {}, t('contacts.subtitle')))),
    addCard, listCard, columns, dnc,
    h('div', { class: 'next-bar' }, h('span', {}), nextBtn));

  function fillSelect(sel, headers, value, allowNone) {
    setChildren(sel, allowNone ? h('option', { value: '' }, t('contacts.noColumn')) : null,
      headers.map((x) => h('option', { value: x, selected: x === value }, x)));
    sel.value = value || '';
  }

  function update() {
    const c = ctx.state.campaign;
    const has = c.contacts.length > 0;
    const locked = c.status === CAMPAIGN_STATE.RUNNING || c.status === CAMPAIGN_STATE.SCHEDULED;
    listCard.hidden = !has;
    columns.hidden = !has;
    // With a list loaded, the list comes first and the drop area shrinks to one line.
    dropzone.classList.toggle('compact', has);
    if (has && listCard.nextSibling !== addCard) listCard.after(addCard);
    if (!has && addCard.nextSibling !== listCard) addCard.after(listCard);
    fileInput.disabled = locked;
    dropzone.classList.toggle('disabled', locked);

    if (has) {
      const ready = c.contacts.filter((x) => x.status === STATUS.PENDING || x.status === STATUS.PAUSED).length;
      const invalid = c.contacts.filter((x) => x.invalid).length;
      const dups = c.contacts.filter((x) => x.duplicate).length;
      const dncSet = new Set(ctx.state.doNotContact.map((e) => e.phone));
      const blocked = c.contacts.filter((x) => x.phone && dncSet.has(x.phone) && x.status === STATUS.PENDING).length;
      const noCc = c.contacts.some((x) => x.issues?.some((i) => i.code === 'invalid_phone')) && !c.source.defaultCountryCode;
      setChildren(summary,
        h('div', { class: 'summary-line' },
          h('strong', {}, t('contacts.ready', { n: ready })),
          c.source.fileName ? h('span', { class: 'muted small' }, c.source.fileName) : null,
          invalid ? h('span', { class: 'badge badge-invalid' }, t('contacts.invalidCount', { n: invalid })) : null,
          dups ? h('span', { class: 'badge badge-skipped' }, t('contacts.duplicateCount', { n: dups })) : null,
          blocked ? h('span', { class: 'badge badge-skipped' }, t('contacts.dncCount', { n: blocked })) : null),
        noCc ? h('div', { class: 'notice notice-warning' }, icon('alert', 18), h('span', {}, t('contacts.countryCodeTip'))) : null);
      if (!columns.contains(document.activeElement)) {
        fillSelect(nameSel, c.source.headers, c.source.nameColumn, true);
        fillSelect(phoneSel, c.source.headers, c.source.phoneColumn, false);
        ccInput.value = c.source.defaultCountryCode || '';
        dupCheck.checked = c.source.skipDuplicates !== false;
      }
      for (const x of [nameSel, phoneSel, ccInput, dupCheck]) x.disabled = locked;
      table.update();
    }

    const list = ctx.state.doNotContact;
    dncSummary.textContent = t('dnc.title', { n: list.length });
    setChildren(dncList, list.length
      ? h('ul', { class: 'list-plain' }, list.slice(-200).reverse().map((e) => h('li', {},
        h('span', { class: 'mono' }, `+${e.phone}`),
        h('button', { class: 'btn btn-danger-ghost btn-sm', 'aria-label': t('dnc.removeNumber', { phone: e.phone }), onclick: () => guard(() => store.removeDoNotContact([e.phone])) }, t('common.remove')))))
      : h('p', { class: 'muted small' }, t('dnc.empty')));

    nextBtn.disabled = !c.contacts.some((x) => x.status === STATUS.PENDING || x.status === STATUS.PAUSED || x.status === STATUS.SENT);
  }

  return { el, update };
}

/** Replaces the list; a campaign that already sent messages is kept in History first. */
async function load(ctx, parsed, fileName) {
  const c = ctx.state.campaign;
  if (c.status === CAMPAIGN_STATE.RUNNING || c.status === CAMPAIGN_STATE.SCHEDULED) return toast(t('contacts.lockedRunning'), 'error');
  const started = c.contacts.some((x) => x.status === STATUS.SENT || x.status === STATUS.FAILED || x.status === STATUS.UNCONFIRMED);
  if (c.contacts.length) {
    const ok = await confirmDialog({
      title: t('contacts.replaceTitle'),
      message: started ? t('contacts.replaceStarted') : t('contacts.replaceBody'),
      confirmLabel: t('contacts.replace'),
    });
    if (!ok) return;
    if (started && !(await guard(() => api.newCampaign()))) return;
  }
  const { nameColumn, phoneColumn } = detectColumns(parsed.headers, parsed.records);
  const source = {
    fileName,
    headers: parsed.headers,
    nameColumn,
    phoneColumn,
    defaultCountryCode: c.source.defaultCountryCode || ctx.state.prefs.countryCode || '',
    skipDuplicates: c.source.skipDuplicates ?? true,
    loadedAt: Date.now(),
  };
  const contacts = buildContacts(parsed.records, source);
  const name = started || !c.name || c.name === 'Untitled campaign' ? fileName.replace(/\.[^.]+$/, '') : undefined;
  if (!(await guard(() => api.loadContacts(contacts, source, name)))) return;
  const ready = contacts.filter((x) => x.status === STATUS.PENDING).length;
  toast(t('contacts.loaded', { n: ready }), 'success');
  if (!phoneColumn) toast(t('contacts.noPhoneColumn'), 'error', 8000);
  return true;
}

async function addFromFile(ctx, file) {
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) return toast(t('contacts.tooBig'), 'error');
  let parsed;
  try {
    if (/\.xlsx$/i.test(file.name)) parsed = await parseXlsx(await file.arrayBuffer());
    else if (/\.xls$/i.test(file.name)) throw new Error(t('contacts.oldExcel'));
    else parsed = parseCSV(await readFileAsText(file));
  } catch (err) {
    return toast(t('contacts.readError', { file: file.name, error: err.message }), 'error', 9000);
  }
  await load(ctx, parsed, file.name);
}

async function addFromPaste(ctx, box) {
  let parsed;
  try {
    parsed = parsePasted(box.value);
  } catch (err) {
    return toast(err.message === 'Nothing was pasted.' ? t('contacts.pasteEmpty') : err.message, 'error');
  }
  if (await load(ctx, parsed, t('contacts.pastedName'))) box.value = '';
}

async function remap(ctx, { nameSel, phoneSel, ccInput, dupCheck }) {
  const c = ctx.state.campaign;
  const source = {
    ...c.source,
    nameColumn: nameSel.value || null,
    phoneColumn: phoneSel.value || null,
    defaultCountryCode: ccInput.value.replace(/\D/g, ''),
    skipDuplicates: dupCheck.checked,
  };
  if (source.defaultCountryCode) ctx.savePrefs({ countryCode: source.defaultCountryCode });
  await guard(() => api.loadContacts(rebuildContacts(c.contacts, source), source), t('contacts.updated'));
}

async function addDnc(ctx, input) {
  const cc = ctx.state.campaign.source.defaultCountryCode || ctx.state.prefs.countryCode || '';
  const phones = [];
  const bad = [];
  for (const raw of input.value.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)) {
    const p = normalizePhone(raw, cc);
    (p.valid ? phones : bad).push(p.valid ? p.phone : raw);
  }
  if (!phones.length && !bad.length) return;
  const r = await guard(() => store.addDoNotContact(phones));
  if (!r) return;
  input.value = bad.join('\n');
  toast(t('dnc.added', { n: r.added }), 'success');
  if (bad.length) toast(t('dnc.invalid', { n: bad.length }), 'error', 7000);
}
