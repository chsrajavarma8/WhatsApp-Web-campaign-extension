/** CSV export of campaign results (generated locally, never uploaded). */
import { personalize } from '../message-template.js';
import { STATUS } from '../constants.js';
import { contactNote } from './contact-table.js';

/** Excel treats cells starting with these characters as formulas. */
const FORMULA_START = /^[=+\-@\t\r]/;

function escapeCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(escapeCell).join(',')];
  for (const row of rows) lines.push(headers.map((h) => escapeCell(row[h])).join(','));
  return lines.join('\r\n');
}

export function stamp(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export const RESULT_HEADERS = ['Row', 'Name', 'Phone', 'Message', 'Status', 'Note', 'Timestamp', 'Error'];

export function resultRows(campaign, note = contactNote) {
  return (campaign?.contacts ?? []).filter((c) => !c.isEmpty).map((c) => ({
    Row: c.row,
    Name: c.name,
    Phone: c.phone || c.rawPhone,
    Message: c.message || (c.status === STATUS.PENDING ? personalize(campaign.template, c).text : ''),
    Status: c.status,
    Timestamp: stamp(c.timestamp),
    Note: note(c),
    Error: c.error || '',
  }));
}

export function downloadText(filename, text, mime = 'text/csv;charset=utf-8') {
  // BOM so Excel opens UTF-8 (Hindi, Telugu, emoji) correctly.
  const blob = new Blob(mime.startsWith('text/csv') ? ['\uFEFF', text] : [text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const safeName = (s) => String(s || 'campaign').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60);

export function exportResults(campaign) {
  if (!campaign) throw new Error('This campaign could not be found.');
  downloadText(`${safeName(campaign.name)}-results-${stamp(Date.now()).replace(/[: ]/g, '-')}.csv`, toCsv(RESULT_HEADERS, resultRows(campaign)));
}
