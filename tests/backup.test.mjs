// Backup files and reusing a past campaign.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBackup, parseBackup, BACKUP_FORMAT } from '../backup.js';
import { CampaignRunner, createEmptyCampaign } from '../campaign-manager.js';
import { STATUS } from '../constants.js';

const sample = () => {
  const c = createEmptyCampaign();
  c.contacts = [{ id: 'c1', name: 'Asha', phone: '919000000001', status: STATUS.SENT, fields: {}, issues: [] }];
  return makeBackup({
    campaign: c,
    templates: [{ id: 't', name: 'Hi', body: 'Hi {Name}' }],
    doNotContact: [{ phone: '919000000009', addedAt: 1 }],
    sentIndex: { 919000000001: { ts: 1, campaignId: c.id } },
    prefs: { lang: 'te' },
    history: [{ summary: { id: 'old', name: 'Old' }, campaign: createEmptyCampaign() }],
    files: [{ id: 'f', name: 'a.png', type: 'image/png', size: 1, data: 'eA==' }],
  }, 0);
};

test('a backup round-trips through JSON and reports what it holds', () => {
  const b = sample();
  assert.equal(b.format, BACKUP_FORMAT);
  const r = parseBackup(JSON.stringify(b));
  assert.equal(r.ok, true);
  assert.deepEqual(r.summary, { contacts: 1, history: 1, templates: 1, doNotContact: 1, files: 1 });
  assert.equal(r.data.prefs.lang, 'te');
});

test('damaged, foreign or newer files are refused with a plain reason', () => {
  assert.match(parseBackup('not json').error, /not valid JSON/);
  assert.match(parseBackup('{"hello":1}').error, /not a Campaign Sender backup/);
  const newer = sample();
  newer.version = 99;
  assert.match(parseBackup(newer).error, /newer version/);
  const bad = sample();
  bad.data.doNotContact = [{ phone: 'abc' }];
  assert.match(parseBackup(bad).error, /do-not-contact/);
  const bad2 = sample();
  delete bad2.data.history;
  assert.equal(parseBackup(bad2).ok, false);
});

test('reuse: archives the current campaign, then starts a fresh copy of the past one', async () => {
  let saved = null;
  const archived = [];
  const store = { getCampaign: async () => null, saveCampaign: async (c) => { saved = structuredClone(c); } };
  const runner = new CampaignRunner({ store, driver: {}, archive: async (c) => archived.push(c) });
  await runner.init();
  await runner.updateSetup({ template: 'current work' });
  const past = createEmptyCampaign();
  past.name = 'Diwali offer';
  past.template = 'Hi {Name}';
  past.contacts = [{ id: 'c1', name: 'Asha', phone: '919000000001', status: STATUS.SENT, fields: {}, issues: [], invalid: false, isEmpty: false }];
  await runner.reuse(past);
  assert.equal(archived.length, 1, 'current campaign kept in History');
  assert.equal(archived[0].template, 'current work');
  assert.equal(saved.name, 'Diwali offer');
  assert.notEqual(saved.id, past.id);
  assert.equal(saved.contacts[0].status, STATUS.PENDING);
});
