# Campaign Sender for WhatsApp Web

Send a personal WhatsApp message to each person on your list, one by one, from your own WhatsApp Web, to people who **agreed** to hear from you: order updates, appointment reminders, class or event notices.

Free and open source (MIT). Everything stays in your browser: no account, no server, no tracking.

![The Message step: write once, see the personal version for each contact](docs/screenshots/message.png)

## How it works, in four steps

| 1 · Contacts | 2 · Message | 3 · Test | 4 · Send |
|---|---|---|---|
| Add a CSV or Excel file, or paste from a spreadsheet. | Write once. `{First Name}` becomes each person's name. Add an image or PDF if you want. | Send it to your own number first and see it on your phone. | Tick the consent box and start, now or at a set time. Pause any time. |

![Contacts step](docs/screenshots/contacts.png)

<table><tr>
<td><img src="docs/screenshots/sending-dark.png" alt="Sending, in dark mode, with a countdown to the next message"></td>
<td width="30%"><img src="docs/screenshots/mobile-hindi.png" alt="The Contacts step in Hindi on a narrow window"></td>
</tr></table>

## Install

1. Download `wa-campaign-sender-<version>.zip` from the [Releases page](https://github.com/chsrajavarma8/WhatsApp-Web-campaign-extension/releases) and unzip it.
2. In Chrome (or Edge, Brave), open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder.
4. Click the puzzle icon in the toolbar and pin **Campaign Sender**. Click it, then **Open Campaign Sender**.

You also need [WhatsApp Web](https://web.whatsapp.com) open and logged in, in the same browser. The app tells you if it isn't and gives you a button to fix it.

## What it does

- **Contacts** from `.csv`, `.xlsx` or pasted text. It finds the name and phone columns, fixes number formats, adds a country code if you give one, and flags invalid or duplicate numbers. Untick anyone to leave them out.
- **Personal messages** with `{Name}`, `{First Name}` or any column (`{City}`, `{Order ID}`…), a fallback like `{City|your area}`, WhatsApp formatting (*bold*, _italic_, ~strike~, `monospace`) and a live preview for each person.
- **Image or PDF** (up to 16 MB), sent with your message as its caption.
- **Do-not-contact list**: numbers on it are never messaged, in any campaign.
- **Sending hours**, **skip people messaged in the last N days**, **scheduled start**, **pause / resume**, **retry failed**.
- **History** of past campaigns with results (CSV download) and **Use again**; **backup and restore** of everything in one file.
- **English, हिन्दी, తెలుగు**; light and dark themes; keyboard friendly; works in a narrow window.

## Safe by design

- **Consent first.** You must confirm that everyone on the list agreed to get your messages before anything is sent. Follow [WhatsApp's Terms of Service](https://www.whatsapp.com/legal/terms-of-service) and [Business Policy](https://business.whatsapp.com/policy). This tool is not for unsolicited bulk messaging.
- **Right person only.** Before pressing Send, the extension checks that the open chat belongs to the contact's number. If not, nothing is sent and sending pauses.
- **Never twice.** If the browser, tab or extension stops right after Send, that contact is marked **Check WhatsApp** and is never sent again on its own. You look at the chat and choose.
- **Steady pace, one at a time.** One message at a time, at the speed you choose (default: one a minute), only from the WhatsApp Web you are logged in to. There is no hidden randomizing, message spinning, account switching or contact scraping, and there never will be.
- **Problems explained.** If something is wrong (not logged in, tab closed, offline…), sending pauses and the app says what happened and which button fixes it.

## Privacy

Your contacts, messages, files and history are stored only in this browser (`chrome.storage.local` and IndexedDB). The extension sends nothing anywhere: no analytics, no remote code, no servers. It only touches `web.whatsapp.com`, to open the chats you asked for and press Send. See [PRIVACY.md](PRIVACY.md).

## Problems?

Click the connection status at the top of the app (**Check connection**). It tests each step and shows the fix.

| You see | What to do |
|---|---|
| Numbers show as `9.19E+11` | Excel changed them. Use the `.xlsx` file directly, or format the column as Text before saving as CSV. |
| Names look garbled | Save the CSV as **CSV UTF-8**, or use the `.xlsx` file. |
| "Not on WhatsApp" | The number isn't on WhatsApp, or it is missing its country code. Set the country code under **Columns and country code**. |
| "The message box was not found" again and again | WhatsApp Web may have changed. Update the extension. Developers: see [CONTRIBUTING.md](CONTRIBUTING.md#when-whatsapp-web-changes). |

## For developers

```bash
npm ci                          # installs Playwright (used only for the browser tests)
npm test                        # unit tests, Node 20 or later
npm run build                   # tests, then dist/ and release/*.zip
npx playwright install chromium # once
npm run test:e2e                # loads dist/ in Chromium and runs full campaigns against a fake WhatsApp page
npm run screenshots             # rebuilds docs/screenshots with made-up data
```

Load `dist/` with **Load unpacked** while developing. The extension has no runtime dependencies and no build step beyond copying files.

```
popup / dashboard ──commands──▶ background.js (service worker, owns all state)
        ▲                          campaign-manager.js   one-at-a-time runner, pause/resume, recovery
        │ storage.onChanged        whatsapp-tab.js       finds the tab, opens chats, talks to content.js
        └──── campaign state ◀─────┤
                                   ▼
            web.whatsapp.com (wa.me link inside the page, or /send?phone=… reload)
                     content.js + wa-dom.js + wa-selectors.js
                     check recipient → type → check again → Send → confirm
```

| Path | What it is |
|---|---|
| `campaign-manager.js` | Campaign model, statistics and the sequential runner |
| `whatsapp-tab.js`, `content.js`, `wa-dom.js` | Driving WhatsApp Web |
| `wa-selectors.js` | **Every WhatsApp DOM selector. Update here when WhatsApp changes.** |
| `csv-parser.js`, `xlsx-reader.js`, `contacts.js` | Reading files and cleaning numbers |
| `message-template.js` | Placeholders and WhatsApp formatting |
| `storage.js`, `db.js`, `backup.js` | Settings in `chrome.storage.local`; history and files in IndexedDB; backup files |
| `dashboard.*`, `popup.*`, `ui/` | The interface. `ui/steps/` has one file per step, `ui/locales/` the translations |
| `tests/`, `e2e/` | Unit tests (`node:test`) and browser tests (Playwright + `e2e/fake-whatsapp.html`) |

See [CONTRIBUTING.md](CONTRIBUTING.md) to help, and [CHANGELOG.md](CHANGELOG.md) for what changed.

## License

[MIT](LICENSE). Not affiliated with or endorsed by WhatsApp or Meta. "WhatsApp" is a trademark of its owner, used here only to say what the extension works with.
