# Contributing

Thanks for helping! Bug reports, translations, fixes and small focused features are all welcome.

## Ground rules

This project helps people message contacts **who agreed to hear from them**. Pull requests that add any of the following will be closed:

- ways around WhatsApp's limits or bans, or randomized "human-like" timing
- message spinning or random variations to avoid detection
- switching between accounts
- collecting numbers from groups, chats or websites (scraping)
- analytics, remote code, external servers, or anything that sends user data out of the browser

Keep the consent checkbox. Keep the code simple: no framework, no runtime dependencies, and explain any new dev dependency in the pull request.

## Getting started

```bash
git clone https://github.com/chsrajavarma8/WhatsApp-Web-campaign-extension.git
cd WhatsApp-Web-campaign-extension
npm ci
npm test
npx playwright install chromium   # once, for the browser tests
npm run test:e2e
```

Load `dist/` (created by `npm run build` or `npm run test:e2e`) on `chrome://extensions` with **Developer mode → Load unpacked**. After changing code, run `node scripts/build.mjs` and click ↻ on the extension.

**Never test with real contacts.** The browser tests use `e2e/fake-whatsapp.html`. If you must try real WhatsApp, send only to your own number.

## Pull requests

- One change per pull request, with a test: unit tests in `tests/`, browser tests in `e2e/`.
- `npm test` and `npm run test:e2e` must pass. CI runs them on Linux and Windows with Node 20 and 22.
- UI change? Attach a screenshot made with fake data (`npm run screenshots` uses made-up contacts).
- Add a line to `CHANGELOG.md` under **Unreleased**.
- Never break saved data. If you change what is stored, migrate old data and add a test for it.

## Translations

UI text lives in `ui/locales/en.js`. Hindi and Telugu are in `hi.js` and `te.js`. To add a language:

1. Copy `en.js` to `<code>.js` and translate the values. Keep every `{placeholder}` exactly as it is.
2. Add it to `LANGUAGES` in `ui/i18n.js`.
3. Add `_locales/<code>/messages.json` for the extension name and description.
4. Run `npm test`. A test checks that every key and placeholder is present.

Native speakers: corrections to the Hindi and Telugu text are very welcome.

## When WhatsApp Web changes

WhatsApp Web changes its page now and then. Every selector the extension uses is in `wa-selectors.js`.

1. Open WhatsApp Web, right-click the element (message box, Send button, …) and choose **Inspect**.
2. Find a stable attribute: `aria-label`, `data-icon`, `data-tab`, `role` or an `id`.
3. Add it **at the top** of the matching list in `wa-selectors.js`. Keep the old ones as fallbacks.
4. For WhatsApp in another language, add the popup wording to `WA_TEXT_HINTS`.
5. If the fake page in `e2e/fake-whatsapp.html` no longer matches, update it too, so the tests keep covering the real structure.
6. Rebuild, click ↻ on the extension, and reload the WhatsApp tab.
