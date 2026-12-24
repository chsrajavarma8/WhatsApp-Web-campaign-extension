# Privacy policy

*Campaign Sender for WhatsApp Web. Last updated: 25 December 2026.*

**In short: everything stays in your browser. The extension collects nothing and sends nothing to anyone.**

## What the extension stores, and where

All of it is stored only in your own browser profile, on your computer:

| Data | Where | Why |
|---|---|---|
| Contact lists you add (names, numbers, other columns) | `chrome.storage.local` | To send each person their message |
| Your message, saved messages, settings, language, theme, your own number for tests | `chrome.storage.local` | To remember your work |
| Do-not-contact list and a record of when each number was last messaged by the extension | `chrome.storage.local` | To never message those numbers, and to skip recently messaged people if you turn that on |
| Image or PDF you attach | IndexedDB | To send it with the message |
| Past campaigns and their results | IndexedDB | For History, "Use again" and result downloads |

Nothing is synced to a Google account. Removing the extension deletes all of it. You can also delete past campaigns in History.

## What the extension sends, and to whom

**Nothing, to no one.** There are no analytics, no telemetry, no crash reports, no ads, no remote code, no fonts or scripts from other sites, and no servers of ours.

The extension works only on `https://web.whatsapp.com`, in the tab where you are logged in. There it opens the chat for each contact you chose, types your message (and attaches your file), presses Send and checks that the message was sent. Those messages go through WhatsApp, as if you had typed them yourself, and WhatsApp's own [privacy policy](https://www.whatsapp.com/legal/privacy-policy) applies to them. The extension does not read your other chats or your contact list, and it copies nothing out of WhatsApp.

Files you download (results CSV, backup) are created in your browser and saved straight to your computer.

## Permissions

- `storage`: save your work in the browser (see the table above).
- `alarms`: wait between messages and start a scheduled campaign at the right time.
- Access to `https://web.whatsapp.com/*`: open chats and send the messages you asked for.

## Your responsibilities

Message only people who agreed to hear from you, and follow WhatsApp's terms and the law where you and they live. You must confirm this before every campaign.

## Contact

Questions or concerns: open an issue at https://github.com/chsrajavarma8/WhatsApp-Web-campaign-extension/issues. Changes to this policy are recorded in the repository history.
