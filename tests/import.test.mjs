// Adding contacts from Excel (.xlsx) and from pasted text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateRawSync, deflateRawSync } from 'node:zlib';
import { parseXlsx, readXlsxRows } from '../xlsx-reader.js';
import { parsePasted } from '../csv-parser.js';
import { detectColumns, buildContacts } from '../contacts.js';

const inflate = (b) => new Uint8Array(inflateRawSync(b));
const fixture = readFileSync(new URL('./fixtures/contacts-openpyxl.xlsx', import.meta.url));

test('reads an .xlsx made by another program (openpyxl): first sheet, Unicode, numbers, dates', async () => {
  const { headers, records } = await parseXlsx(fixture, { inflate });
  assert.deepEqual(headers, ['Full Name', 'Mobile', 'City', 'Visit Date', 'Paid']);
  assert.equal(records.length, 5, 'trailing data after an empty row is kept; the other sheet is ignored');
  assert.deepEqual(records[0].values, { 'Full Name': 'Asha Test', Mobile: '919000000001', City: 'Hyderabad', 'Visit Date': '2026-12-24', Paid: 'TRUE' });
  assert.equal(records[1].values['Full Name'], 'Ravi & Sons');
  assert.equal(records[2].values['Full Name'], 'सीता परीक्षण');
  assert.equal(records[2].values['Visit Date'], '2027-01-05');
  assert.equal(records[3].isEmpty, true);
  assert.equal(records[4].values['Full Name'], 'తెలుగు పేరు');

  const cols = detectColumns(headers, records);
  assert.deepEqual(cols, { nameColumn: 'Full Name', phoneColumn: 'Mobile' });
  const contacts = buildContacts(records, cols);
  assert.deepEqual(contacts.filter((c) => !c.isEmpty).map((c) => c.phone), ['919000000001', '919000000002', '919000000003', '919000000004']);
});

/* A hand-built workbook covering inline strings, gaps, scientific numbers and stored entries. */
function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text, store] of files) {
    const data = enc.encode(text);
    const body = store ? data : deflateRawSync(data);
    const nameBuf = enc.encode(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    parts.push(local, nameBuf, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(store ? 0 : 8, 10);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
}

test('handles inline strings, skipped columns, scientific numbers and stored (uncompressed) entries', async () => {
  const sheet = `<worksheet><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c><c r="C1" t="inlineStr"><is><r><t>Pho</t></r><r><t>ne</t></r></is></c></row>
    <row r="2"><c r="A2" t="str"><v>Tom &amp; Jerry</v></c><c r="C2"><v>9.19000000005E+11</v></c></row>
  </sheetData></worksheet>`;
  const bytes = zip([['xl/worksheets/sheet1.xml', sheet, true]]);
  const rows = await readXlsxRows(bytes, { inflate });
  assert.deepEqual(rows, [['Name', '', 'Phone'], ['Tom & Jerry', '', '919000000005']]);
});

test('a CSV or other file renamed to .xlsx gets a plain-language error', async () => {
  await assert.rejects(parseXlsx(new TextEncoder().encode('Name,Phone\nA,1'), { inflate }), /not an \.xlsx file/);
});

test('paste: rows copied from a spreadsheet (tabs) with a header row', () => {
  const { headers, records } = parsePasted('Name\tMobile\tCity\nAsha\t919000000001\tPune\nRavi\t919000000002\tGoa\n');
  assert.deepEqual(headers, ['Name', 'Mobile', 'City']);
  assert.equal(records[1].values.City, 'Goa');
});

test('paste: "name, number" lines or bare numbers work without a header', () => {
  const a = parsePasted('Asha Test, 919000000001\nRavi Test, +91 90000 00002\n');
  assert.deepEqual(a.headers, ['Name', 'Phone']);
  assert.deepEqual(a.records.map((r) => r.values.Phone), ['919000000001', '+91 90000 00002']);

  const b = parsePasted('919000000001\n919000000002\n\n');
  assert.deepEqual(b.headers, ['Phone']);
  assert.equal(b.records.length, 2);

  const c = parsePasted('919000000001\tAsha');
  assert.deepEqual(c.headers, ['Phone', 'Name']);
  assert.deepEqual(detectColumns(c.headers, c.records), { nameColumn: 'Name', phoneColumn: 'Phone' });
  assert.throws(() => parsePasted('   '), /Nothing was pasted/);
});
