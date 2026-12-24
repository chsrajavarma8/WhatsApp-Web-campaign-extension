/**
 * Translations for the extension pages. The user picks the language in the
 * app (stored in prefs); the default follows the browser language.
 *   t('send.start')                 -> "Start sending"
 *   t('contacts.ready', { n: 5 })   -> "5 contacts ready"
 * Keys missing in a language fall back to English.
 */
import en from './locales/en.js';
import hi from './locales/hi.js';
import te from './locales/te.js';

export const LANGUAGES = Object.freeze([
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'te', label: 'తెలుగు' },
]);

const DICTS = { en, hi, te };
let lang = 'en';

export function defaultLanguage() {
  const nav = (globalThis.navigator?.language || 'en').slice(0, 2).toLowerCase();
  return DICTS[nav] ? nav : 'en';
}

export function setLanguage(code) {
  lang = DICTS[code] ? code : 'en';
  if (globalThis.document) document.documentElement.lang = lang;
  return lang;
}

export const getLanguage = () => lang;

/** Translates `key`, filling {placeholders}. Plural forms: key.one / key.other when vars.n is given. */
export function t(key, vars = {}) {
  const dict = DICTS[lang];
  const form = typeof vars.n === 'number' ? `${key}.${vars.n === 1 ? 'one' : 'other'}` : null;
  // The chosen language first (plural form, then plain), then English.
  const s = (form && dict[form]) ?? dict[key] ?? (form && en[form]) ?? en[key];
  if (s === undefined) return key;
  return s.replace(/\{(\w+)\}/g, (m, name) => (vars[name] !== undefined ? formatVar(vars[name]) : m));
}

const formatVar = (v) => (typeof v === 'number' ? v.toLocaleString(lang === 'en' ? undefined : `${lang}-IN`) : String(v));

/** Locale for dates and numbers. */
export const dateLocale = () => (lang === 'en' ? undefined : `${lang}-IN`);
