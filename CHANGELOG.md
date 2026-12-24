# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [2.0.0] - 2026-12-25

Your saved campaign, drafts and saved messages from 1.1 are kept: drafts appear in History.

### Added
- Browser test for upgrading: real data saved by version 1.1.0 (a paused campaign, a draft, saved messages) opens in this version with nothing lost, and Resume only messages people still waiting.
- Open-source files: MIT license, privacy policy, security policy, contributing guide, issue templates, and Chrome Web Store listing text (`docs/store-listing.md`).
- Release workflow: pushing a version tag tests, builds and attaches the extension zip to a GitHub release.
- The extension's name and description in Chrome follow the browser language (English, Hindi, Telugu).
- **New, simpler interface: one guided flow, Contacts › Message › Test › Send.** Each screen has one main button. Advanced settings sit in a closed section. History (past campaigns, results, "Use again", backup and restore) is one page.
- Message editor with Bold / Italic / Strikethrough / Monospace buttons (Ctrl+B, Ctrl+I), insert-a-detail chips, warnings for misspelled or empty placeholders, and a live WhatsApp-style preview you can step through contact by contact.
- Image or PDF attachment from the Message step (up to 16 MB), sent with the message as its caption.
- Do-not-contact list on the Contacts step; sending hours and "skip people messaged in the last N days" in Advanced settings; schedule a start time on the Send step.
- Every problem is explained in plain words, with a button that fixes it (open WhatsApp, show the tab, reload it, check connection…). Sending can't start until WhatsApp is ready.
- "Check WhatsApp" box for messages that may or may not have gone out after an interruption: mark them sent, or send again.
- English, हिन्दी (Hindi) and తెలుగు (Telugu). The language follows the browser and can be changed at the top.
- Light and dark themes (follows the system, or choose one), readable contrast, full keyboard use, and a layout that works down to 360 px wide.
- Results download uses plain-language notes (for example "Not on WhatsApp").
- Read contacts from Excel `.xlsx` files (first sheet; dates and long phone numbers come through as typed) and from pasted text: rows copied from a spreadsheet, "name, number" lines, or just a list of numbers. No new library: the .xlsx reader uses the browser's built-in unzip.
- Engine support for: image or PDF attachment with a personalized caption; do-not-contact list (checked again right before every send); sending hours (local time, overnight windows allowed); skip people messaged in the last N days (off by default); scheduled start (a start missed by more than 10 minutes while the browser was closed waits for you); campaign History in IndexedDB (completed campaigns are saved automatically; "New campaign" and "Use again" never lose the current one); backup and restore files.
- Drafts saved by version 1.1 are copied into History on first start. The originals are not deleted.
- Connection check that reports each step separately (internet, WhatsApp tab, extension connected, logged in, not open in another window) and warns about duplicate WhatsApp tabs.
- Continuous integration (GitHub Actions): unit tests on Linux and Windows with Node 20 and 22, plus the browser test.
- Automated browser test (`npm run test:e2e`): loads the extension in Chromium and sends a campaign through a fake WhatsApp Web page. Uses Playwright (dev-only dependency); no real account or network is used.

### Fixed
- After closing a dialog with Escape, keyboard focus returns to the button that opened it, even if that button was redrawn meanwhile.
- Extension pages now use the app's font and size. Chrome's default extension style had made some text 25% smaller.
- Counts no longer include empty rows from the contacts file.
- Sending now stops with a clear reason when WhatsApp is open in another window ("Use here" popup), instead of failing contact by contact.
- **Never sends to the wrong chat.** The chat title and chat id must match the contact's number, and the check runs again right before Send is clicked. If they don't match, nothing is sent and the campaign pauses. Before, a mismatch was only noted after sending.
- **Never messages a contact twice after a crash, reload or closed tab.** The extension saves a "sending" stage just before clicking Send. If anything interrupts it after that point, the contact becomes **Unconfirmed** and is never sent again automatically. Before, such contacts went back to Pending and could be messaged twice.
- `npm test` now works on Node 20, 22 and later, on Windows and Linux (it failed on Node 22 with "Cannot find module tests").

### Removed
- The old dashboard (Overview, Templates, Drafts, Log and Settings tabs), its three stylesheets, and the "Reset campaign" and "Clear log" actions. "New campaign" and History replace them without losing past results.
- The build output folder `dist/` is no longer committed. Run `npm run build` to create it.

## [1.1.0]

- First public version: CSV upload, placeholders, pacing, test mode, drafts, logs and export.
