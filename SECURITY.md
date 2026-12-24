# Security policy

## Supported versions

Only the latest release gets fixes.

## Reporting a vulnerability

Please **do not** open a public issue for a security problem.

Report it privately on GitHub: open the repository's **Security** tab and click **Report a vulnerability**. If that button is not there, open an issue that only says you have a security report and asks for a private way to send it. Don't include the details.

Please include what an attacker could do, the steps to reproduce it, and the extension and browser versions. You can expect a first reply within 7 days.

## Scope

In scope: anything that lets a web page, file or other extension read your stored contacts or messages, send messages you did not approve, message someone twice or the wrong person, or run code in the extension. A malicious contacts file, backup file or attachment that does any of this counts too.

Out of scope: WhatsApp's own service, and problems that need someone who already controls your computer or browser profile.

## Design notes

- No remote code: every script ships in the extension package. No `eval`, and no `innerHTML` with user data.
- Only `storage` and `alarms` permissions, plus access to `web.whatsapp.com`.
- Backup files are checked before anything is replaced, and your current data is downloaded first.
