/**
 * Reads the first worksheet of an Excel .xlsx file into rows of text cells.
 * No library: an .xlsx file is a zip of XML files. Unzipping uses the
 * browser's built-in DecompressionStream; tests inject Node's zlib instead.
 *
 * Handles shared and inline strings, rich text, booleans, empty cells, long
 * numbers (phone numbers are never shown as 9.19E+11) and date cells.
 */
import { CsvParseError, rowsToRecords } from './csv-parser.js';

/** Inflates raw-deflate bytes with the platform's DecompressionStream. */
async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Lists the files in a zip and returns a reader for each (by name). */
export function readZipDirectory(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new CsvParseError('This is not an Excel .xlsx file (or it is damaged).');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const entries = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new CsvParseError('The Excel file is damaged.');
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function readEntry(bytes, entry, inflate) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const o = entry.localOffset;
  const start = o + 30 + view.getUint16(o + 26, true) + view.getUint16(o + 28, true);
  const data = bytes.subarray(start, start + entry.compSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflate(data);
  throw new CsvParseError('This Excel file uses an unsupported compression.');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeXml(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e] ?? m;
  });
}

/** Text of all <t> runs inside a fragment (ignores phonetic <rPh> hints). */
function textOf(fragment) {
  const noPhonetic = fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of noPhonetic.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)) out += decodeXml(m[1] ?? '');
  return out;
}

const attr = (tag, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

/** "AB" -> 27 (zero-based column index from a cell reference like "AB12"). */
function columnIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref || '')?.[0] || '';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

/** Indexes of cell styles that display dates. */
function dateStyles(stylesXml) {
  if (!stylesXml) return new Set();
  const custom = new Map();
  for (const m of stylesXml.matchAll(/<numFmt\b[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), decodeXml(attr(m[0], 'formatCode') || ''));
  const isDateFormat = (id) => {
    if (BUILTIN_DATE_FORMATS.has(id)) return true;
    const code = custom.get(id);
    if (!code) return false;
    const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return /[dmy]/i.test(bare) && !/^[#0.,%\s]+$/.test(bare);
  };
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] || '';
  const out = new Set();
  [...xfs.matchAll(/<xf\b[^>]*>/g)].forEach((m, i) => {
    if (isDateFormat(Number(attr(m[0], 'numFmtId')))) out.add(i);
  });
  return out;
}

/** Excel serial day number -> "2026-12-24" (or with time if it has one). */
function serialToDate(serial) {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const iso = new Date(ms).toISOString();
  return serial % 1 ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso.slice(0, 10);
}

/** Numbers as people typed them: 919876543210, never 9.19876543210E+11. */
function numberText(v) {
  if (!/e/i.test(v)) return v;
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return Number.isInteger(n) ? BigInt(Math.round(n)).toString() : String(n);
}

/**
 * Reads the first sheet of an .xlsx file into rows of strings.
 * @param {Uint8Array|ArrayBuffer} input
 * @param {{inflate?: (bytes:Uint8Array)=>Promise<Uint8Array>|Uint8Array}} [opts]
 * @returns {Promise<string[][]>}
 */
export async function readXlsxRows(input, { inflate = inflateRaw } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new CsvParseError('This is not an .xlsx file. In Excel use File → Save As → Excel Workbook (.xlsx) or CSV UTF-8.');
  }
  const entries = readZipDirectory(bytes);
  const dec = new TextDecoder();
  const text = async (name) => {
    const entry = entries.get(name);
    return entry ? dec.decode(await readEntry(bytes, entry, inflate)) : null;
  };

  // First sheet in workbook order (not necessarily sheet1.xml).
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const workbook = await text('xl/workbook.xml');
  const rels = await text('xl/_rels/workbook.xml.rels');
  const firstSheet = workbook && /<sheet\b[^>]*>/.exec(workbook)?.[0];
  const relId = firstSheet && attr(firstSheet, 'r:id');
  if (relId && rels) {
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => attr(r, 'Id') === relId);
    const target = rel && attr(rel, 'Target');
    if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const sheet = await text(sheetPath);
  if (!sheet) throw new CsvParseError('No worksheet found in this Excel file.');

  const shared = [];
  const sst = await text('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) shared.push(textOf(m[1] ?? ''));
  const dates = dateStyles(await text('xl/styles.xml'));

  const rows = [];
  for (const rowMatch of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g)) {
    const rowNum = Number(attr(rowMatch[1] ?? rowMatch[3] ?? '', 'r')) || rows.length + 1;
    const cells = [];
    for (const c of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const head = c[1];
      const body = c[2] ?? '';
      const ref = attr(head, 'r');
      const idx = ref ? columnIndex(ref) : cells.length;
      const type = attr(head, 't');
      const v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = textOf(body);
      else if (type === 'str') value = decodeXml(v ?? '');
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'e') value = '';
      else if (v !== undefined) {
        const style = Number(attr(head, 's'));
        value = dates.has(style) && Number.isFinite(Number(v)) ? serialToDate(Number(v)) : numberText(v);
      }
      cells[idx] = value;
    }
    while (rows.length < rowNum - 1) rows.push([]);
    rows.push(Array.from(cells, (x) => x ?? ''));
  }
  return rows;
}

/** Parses an .xlsx file into the same {headers, records} shape as parseCSV. */
export async function parseXlsx(input, opts) {
  const rows = await readXlsxRows(input, opts);
  if (!rows.some((r) => r.some((c) => String(c).trim()))) throw new CsvParseError('The first sheet of this Excel file is empty.');
  return rowsToRecords(rows);
}
