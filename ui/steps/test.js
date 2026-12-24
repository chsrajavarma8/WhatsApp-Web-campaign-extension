/** Step 3 · Test: send the message to your own number first. */
import { CAMPAIGN_STATE } from '../../constants.js';
import { personalize } from '../../message-template.js';
import { normalizePhone } from '../../contacts.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { h, icon, setChildren, guard } from '../dom.js';
import { problemBox } from '../problems.js';
import { bubble, attachmentImageUrl } from './message.js';

export function create(ctx) {
  let sending = false;
  let result = null; // {ok, phone, code, error}

  const numberInput = h('input', {
    class: 'input', type: 'tel', inputmode: 'tel', autocomplete: 'tel', id: 'own-number', placeholder: t('test.numberPlaceholder'),
    oninput: () => { result = null; update(); },
    onchange: () => ctx.savePrefs({ ownNumber: numberInput.value.trim() }),
  });
  const numberHint = h('span', { class: 'field-hint' });
  const phone = h('div', { class: 'phone' });
  const conn = h('div', {});
  const resultBox = h('div', { 'aria-live': 'polite' });
  const sendBtn = h('button', { class: 'btn btn-primary btn-lg', onclick: () => send() });
  const nextBtn = h('button', { class: 'btn btn-lg', onclick: () => ctx.go('send') });

  const el = h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, t('test.title')), h('p', {}, t('test.subtitle')))),
    h('div', { class: 'grid-2' },
      h('section', { class: 'card stack' },
        h('label', { class: 'field', for: 'own-number' }, h('span', { class: 'field-label' }, t('test.number')), numberInput, numberHint),
        conn, resultBox, h('div', { class: 'btn-row' }, sendBtn)),
      h('section', { class: 'card' }, h('h2', {}, t('test.preview')), phone)),
    h('div', { class: 'next-bar' }, h('button', { class: 'btn btn-ghost', onclick: () => ctx.go('message') }, icon('arrowLeft', 18), t('common.back')), nextBtn));

  function target() {
    const cc = ctx.state.campaign.source.defaultCountryCode || ctx.state.prefs.countryCode || '';
    return normalizePhone(numberInput.value, cc);
  }
  const text = () => {
    const c = ctx.state.campaign;
    const contact = ctx.previewContact();
    return (contact ? personalize(c.template, contact).text : c.template).trim();
  };

  async function send() {
    const p = target();
    if (!p.valid) return numberInput.focus();
    await ctx.savePrefs({ ownNumber: numberInput.value.trim() });
    sending = true;
    result = null;
    update();
    const contact = ctx.previewContact();
    const r = await guard(() => api.sendTest({ contactId: contact?.id, phone: p.phone, message: text() }));
    sending = false;
    result = r ? { ...r } : null;
    update();
  }

  async function update() {
    const c = ctx.state.campaign;
    if (document.activeElement !== numberInput && !numberInput.value) numberInput.value = ctx.state.prefs.ownNumber || '';
    const p = target();
    numberHint.textContent = numberInput.value && !p.valid ? p.message : p.valid ? t('test.willSendTo', { phone: `+${p.phone}` }) : t('test.numberHint');
    numberHint.style.color = numberInput.value && !p.valid ? 'var(--danger)' : '';

    const wa = ctx.state.wa;
    setChildren(conn, wa && wa.state !== 'ready' ? problemBox(wa.state, ctx, { tone: 'warning' }) : null);

    const tested = c.log.some((e) => e.test && e.level === 'success');
    if (sending) setChildren(resultBox, h('div', { class: 'notice' }, icon('clock', 18), h('span', {}, t('test.sending'))));
    else if (result?.ok) setChildren(resultBox, h('div', { class: 'notice notice-success' }, icon('check', 18), h('span', {}, t('test.sent', { phone: `+${result.phone}` }))));
    else if (result && !result.ok) setChildren(resultBox, problemBox(result.code || 'UNKNOWN', ctx, { detail: result.error }));
    else setChildren(resultBox);

    const running = c.status === CAMPAIGN_STATE.RUNNING;
    sendBtn.disabled = sending || running || !p.valid || !(text() || c.attachment) || wa?.state !== 'ready';
    setChildren(sendBtn, icon('send', 18), sending ? t('test.sendingShort') : tested ? t('test.sendAgain') : t('test.send'));
    sendBtn.className = `btn btn-lg ${tested ? 'btn-secondary' : 'btn-primary'}`;
    nextBtn.className = `btn btn-lg ${tested ? 'btn-primary' : 'btn-ghost'}`;
    setChildren(nextBtn, tested ? t('test.next') : t('test.skip'), icon('arrowRight', 18));

    const url = await attachmentImageUrl(c.attachment);
    const body = text();
    setChildren(phone, body || c.attachment ? bubble(body, c.attachment, url) : h('p', { class: 'muted' }, t('message.previewEmpty')));
  }

  return { el, update };
}
