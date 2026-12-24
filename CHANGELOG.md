# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Connection check that reports each step separately (internet, WhatsApp tab, extension connected, logged in, not open in another window) and warns about duplicate WhatsApp tabs.
- Continuous integration (GitHub Actions): unit tests on Linux and Windows with Node 20 and 22, plus the browser test.
- Automated browser test (`npm run test:e2e`): loads the extension in Chromium and sends a campaign through a fake WhatsApp Web page. Uses Playwright (dev-only dependency); no real account or network is used.

### Fixed
- Sending now stops with a clear reason when WhatsApp is open in another window ("Use here" popup), instead of failing contact by contact.
- **Never sends to the wrong chat.** The chat title and chat id must match the contact's number, and the check runs again right before Send is clicked. If they don't match, nothing is sent and the campaign pauses. Before, a mismatch was only noted after sending.
- **Never messages a contact twice after a crash, reload or closed tab.** The extension saves a "sending" stage just before clicking Send. If anything interrupts it after that point, the contact becomes **Unconfirmed** and is never sent again automatically. Before, such contacts went back to Pending and could be messaged twice.
- `npm test` now works on Node 20, 22 and later, on Windows and Linux (it failed on Node 22 with "Cannot find module tests").

### Removed
- The build output folder `dist/` is no longer committed. Run `npm run build` to create it.

## [1.1.0]

- First public version: CSV upload, placeholders, pacing, test mode, drafts, logs and export.
