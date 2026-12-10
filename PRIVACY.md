# Privacy Policy — 云译 (Bilingual Translate)

**Last updated: 10 December 2026**

云译 ("the extension") is a browser extension that translates web pages, selected text, documents and subtitles using an OpenAI-compatible API that **you** configure. This policy explains exactly what the extension does with data.

The short version: the extension has no servers of its own, no accounts, no analytics and no telemetry. Nothing you translate is ever sent to the developer. Translation requests go only to the API endpoint you type in yourself.

## 1. Who we are

云译 is developed and published by an independent developer ("we", "us"). We do not operate any backend service, and we do not receive, store or have access to any of the data described below. Contact: `hicms@qq.com`.

## 2. What the extension sends, and where

### 2.1 Content you translate

When you translate a page, a selection, an input field, a document or a subtitle file, the text is sent to **the API address you configured** in the extension settings (for example `https://api.deepseek.com`, `https://api.openai.com`, a self-hosted gateway, or a local server such as Ollama on `http://localhost`).

- The recipient is the third-party provider **you** chose, and their own privacy policy applies to that request.
- We are not the recipient. We never see this text.
- Only text you actively trigger is sent. The extension does not upload whole browsing sessions, and it does not run on sites you have not authorised.
- Translations are cached locally so identical text is not sent twice.

### 2.2 Credentials

Your API key and any custom HTTP request headers are stored in this browser's extension storage (`chrome.storage`). They are sent only to the API endpoint they belong to, as part of the request they authenticate.

### 2.3 Optional GitHub features (off by default)

If you sign in to GitHub Sync or create an encrypted backup:

- Sync data — translation services and models, site rules, custom styles, glossaries, favourites and API keys — is stored in **a secret Gist in your own GitHub account**. API keys and custom headers are stored there **in plaintext**.
- Backups are encrypted on your device with a password you choose before upload.
- GitHub's privacy policy applies to that data. We have no access to your GitHub account or your Gists.
- Translation history and documents are **never** included in sync.

### 2.4 On-device processing

Images, image sets and scanned PDFs are processed by an OCR model (WASM) bundled inside the extension. **Images are not uploaded anywhere.** Only the text extracted from them can be sent to your API, and only when you ask for a translation.

### 2.5 Stored on your device only

Translation history, favourites, glossaries, custom styles, documents, subtitle files, settings and the translation cache are kept in this browser (IndexedDB / extension storage). They never leave the device unless you export them, or enable one of the GitHub features above.

### 2.6 What we never do

No accounts. No analytics or crash reporting. No advertising or tracking pixels. No selling, renting or sharing of data. No use of your data to determine creditworthiness or for lending purposes. No use for any purpose unrelated to translating content you asked to translate.

## 3. Permissions and why they are needed

| Permission | Why |
|---|---|
| `storage` | Save your API configuration, preferences, site rules and local translation cache. |
| `alarms` | Periodic cache cleanup; scheduled checks when GitHub sync is enabled. |
| `contextMenus` | The "Translate selected text" and "Translate text in image" menu items. |
| `activeTab` | Temporary access to the current tab when you click the icon, use a shortcut or a menu item. |
| `scripting` | Inject the page script on demand, when you start a translation. |
| `declarativeNetRequestWithHostAccess` | The extension removes the `Origin` header from its own HTTP POST requests to the `/v1/chat/completions` endpoint on `localhost`, `127.0.0.1`, or `[::1]` so it can connect to local model servers. |
| `http://localhost/*`, `http://127.0.0.1/*`, `http://[::1]/*` | Reach local model servers (Ollama, LM Studio) that use plain HTTP on the loopback interface. |
| HTTPS hosts (optional) | By default, API connections, automatic site translation, site checks, image access and GitHub features request the hosts they need. In translation service settings, you can choose **Allow all HTTPS sites** once to use future model API hosts without individual prompts. This grants access to all HTTPS webpages and leaves your translation feature settings as configured. Declining leaves individual host requests available. Enabling triple-Space input translation also requests all HTTPS sites. A full backup restore can request grants recorded in the backup. You can revoke access in the browser's extension settings. |

## 4. Data retention and deletion

- Local data: clear the translation cache in settings, or remove the extension — removing it deletes all extension storage and IndexedDB data.
- API provider: requests already sent are subject to that provider's retention policy. We cannot delete them on your behalf.
- GitHub: disconnect in settings, or delete the Gist from your GitHub account. Signing out of sync does not delete the Gist unless you choose the "sign out and delete cloud data" option.
- Developer: we hold no data, so there is nothing for us to delete.

## 5. Children

The extension is not directed at children under 13 and does not knowingly collect data from them.

## 6. Changes

If this policy changes materially, the "last updated" date above will change and the new version will be published at this URL. Continued use after an update means you accept the revised policy.

## 7. Contact

Questions about this policy: `hicms@qq.com`

### Limited Use disclosure

云译's use of information received from Chrome APIs adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements. We do not sell or transfer user data to third parties, we do not use or transfer user data for purposes unrelated to the extension's single purpose, and we do not use or transfer user data to determine creditworthiness or for lending purposes.
