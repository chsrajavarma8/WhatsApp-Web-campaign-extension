# Changelog

All notable changes to this project are listed here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Automated browser test (`npm run test:e2e`): loads the extension in Chromium and sends a campaign through a fake WhatsApp Web page. Uses Playwright (dev-only dependency); no real account or network is used.

### Fixed
- `npm test` now works on Node 20, 22 and later, on Windows and Linux (it failed on Node 22 with "Cannot find module tests").

### Removed
- The build output folder `dist/` is no longer committed. Run `npm run build` to create it.

## [1.1.0]

- First public version: CSV upload, placeholders, pacing, test mode, drafts, logs and export.
