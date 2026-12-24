# Chrome Web Store listing

Text to paste into the Chrome Web Store developer dashboard. Screenshots: `docs/screenshots/*.png` (made with fake data by `npm run screenshots`; the store wants 1280×800 or 640×400, so crop or pad them).

## Name

Personalized Campaign Sender for WhatsApp Web

## Short description (max 132 characters)

Send a personal message to each consenting contact from a CSV or Excel list via WhatsApp Web. Data stays in your browser.

## Category

Productivity / Communication

## Detailed description

Send a personal WhatsApp message to each person on your list, one by one, from your own WhatsApp Web. It's made for people who agreed to hear from you: order updates, appointment reminders, class and event notices.

FOUR SIMPLE STEPS
1. Contacts: add a CSV or Excel file, or paste from a spreadsheet. Number formats are fixed for you, and invalid or duplicate numbers are flagged.
2. Message: write once. {First Name}, {City} or any column becomes each person's details. Bold, italic and other WhatsApp formatting, with a live preview. Add an image or PDF if you like.
3. Test: send it to your own number first.
4. Send: confirm consent and start now or at a set time. Pause, resume and retry whenever you want.

SAFE BY DESIGN
• Consent confirmation before every campaign
• Checks that the open chat is the right person before pressing Send
• Never messages anyone twice, even after a crash or closed tab
• One message at a time, at the steady pace you choose
• Do-not-contact list, sending hours, skip people you messaged recently
• Every problem explained in plain words, with a button that fixes it

PRIVATE
Everything stays in your browser. No account, no servers, no analytics, no remote code.

ALSO
History with result downloads, "Use again", backup and restore. English, Hindi and Telugu. Light and dark themes. Free and open source (MIT).

Please follow WhatsApp's Terms of Service and Business Policy, and message only people who agreed to hear from you. Not affiliated with WhatsApp or Meta.

## Single purpose

Send personalized messages, one by one, to a user-provided list of consenting contacts through the user's own logged-in WhatsApp Web tab.

## Permission justifications

- **storage**: Saves the user's contact list, message, settings, do-not-contact list and campaign progress locally, so work survives restarts and no contact is messaged twice.
- **alarms**: Waits between messages at the pace the user chose, and starts a campaign at the time the user scheduled. Needed because Manifest V3 service workers can be stopped at any time.
- **Host permission https://web.whatsapp.com/***: The content script opens each chat the user chose in their WhatsApp Web tab, types the message, attaches the user's file, presses Send and confirms delivery. No other site is accessed.

## Remote code

No. All code is in the package.

## Data usage (privacy practices form)

- Collected and sent off the device: **none**. Tick no data categories.
- The extension handles personally identifiable information (names, phone numbers) and personal communications (messages) **only locally**, to provide the single purpose. It is not sold, transferred or used for anything else.
- Certify: not sold to third parties; not used for purposes unrelated to the single purpose; not used for creditworthiness or lending.

## Privacy policy URL

https://github.com/chsrajavarma8/WhatsApp-Web-campaign-extension/blob/main/PRIVACY.md
