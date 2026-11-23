# Google Drive course import

## Next integration milestone — 18 November 2026

Google sign-in comes first; Microsoft school/work sign-in is the recommended next provider, while Apple waits for developer enrollment. Project `inkwire-lms`, its basic-identity web OAuth client, and the website's sign-in credentials are configured. The website advertises Google and the OAuth app is In production; the real account-linking round trip has passed, with Google connected on the original teaching account and its existing classes still available. Forms and Drive remain separate, unconfigured integrations. The implementation described below is the current folder importer, not the preferred public onboarding design.

Recommended public flow:

1. **Continue with Google** authenticates the Ink Wire account with basic identity only (`openid`, `email`, `profile`). Drive/Forms authorization is separate and optional. Use Google's stable subject ID for identity; securely link existing Ink Wire accounts after proving ownership rather than merging accounts solely by email. Keep class memberships and roles subject to Ink Wire's existing authorization checks.
2. **Choose files from Google Drive** requests `drive.file` in context and opens Google Picker. Let teachers select individual documents and review which private course will receive copies. Replace broad folder scanning as the default. A folder selection must not be presented as a Google-enforced boundary over its contents; individual file grants are the intended default. Existing local/synced-folder uploads remain available.
3. Google `drive.file` is limited to files shared with the app, but it is **not read-only**: it can permit changes to those files. Implement the importer using only read/download/export operations and explain that originals stay unchanged. Never claim Google has granted read-only access when using this scope. Previously granted file access can remain until revoked; selecting a file is not a one-time permission by itself.
4. For Forms, prefer selecting the form through Picker using `drive.file` (supported by `forms.get`). A pasted link alone is not permission. The existing `forms.body.readonly` link-import flow is read-only across accessible forms, not restricted by Google to the pasted form; it remains a separate explicitly described option if retained. Import question content and keys only; no responses and no automatic assignment.
5. Before importing, explain where copies are retained, who can see them, and whether content will be sent to the AI service for processing. Connecting Google alone must not import files, send contents to AI, or publish to students. Current course-resource ingestion uploads selected content to the private AI resource library, so the disclosure must occur before that import.
6. Provide connection/account identity, granted permissions, cancellation, and revocation controls. Explain that disconnecting stops future access but does not delete imported Ink Wire copies. Removing those copies is a separate operation. Avoid offline access for one-off imports; if ongoing sync is added, obtain separate consent and encrypt retained credentials. Keep credentials out of logs, browser storage and AI requests.
7. Use Ink Wire LMS branding, a verified domain and accurate support/privacy information on Google's consent screen; complete applicable verification before public launch. Use the system browser for Google authorization on macOS. Test declined permissions, account switching, expired/revoked grants, cancelled browser return, cross-user isolation and deletion before activation.

The Drive/Forms flow above is a recorded implementation direction, not a shipped connection. Pending work: complete the real Google sign-in test, then Picker replacement, import connection/disconnect controls, native browser return, separate Google API permissions, and real website/Mac acceptance checks. Apple follows separately.

References: [Google Identity Services separates sign-in and authorization](https://developers.google.com/identity/gsi/web/guides/overview), [Drive scope capabilities](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [Picker overview](https://developers.google.com/workspace/drive/picker/guides/overview), [Forms get scopes](https://developers.google.com/workspace/forms/api/reference/rest/v1/forms/get), [Google ID token verification and stable identifiers](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [OAuth best practices](https://developers.google.com/identity/protocols/oauth2/resources/best-practices), [Brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification).

## Current implementation

Ink Wire can read a teacher-selected private Drive folder, list supported documents in its subfolders, and import selected files into the existing private OpenAI course resource library. The teacher then chooses **Prepare whole course**. Local files and synced-folder uploads work without this setup.

## Administrator setup

1. In your Google Cloud project, enable **Google Drive API**.
2. Configure Google Auth Platform branding, audience and data access. Add `https://www.googleapis.com/auth/drive.readonly`. This is a restricted scope allowing read/download access to Drive, not a folder-scoped permission. Ink Wire traverses only the entered folder. For testing, add your teacher Google account as a test user. Complete Google's required verification and security assessment before broad public use; do not ask teachers to bypass an unverified-app warning.
3. Create a **Web application** OAuth client with authorized JavaScript origin `https://inkwire-education.com`. No redirect URI or client secret is needed for this browser token flow. For local testing, add the exact localhost origin separately.
4. Set the non-secret Cloudflare Worker variable `GOOGLE_DRIVE_CLIENT_ID` to the OAuth client ID, and deploy. Retain it in deployment configuration so later Git builds do not remove it. Never put a client secret in browser code.
5. In a teacher course, open **Prepare Course with AI → Import a private Google Drive folder**, paste the folder link, connect the Google account, select files and import. Verify with a small test folder containing a PDF and a Google Doc before using live materials.

## Behaviour and limits

- Google access tokens live only in this browser tab, never in cookies, local storage, Ink Wire's database, logs or OpenAI requests. The browser downloads from Google's API and uploads only the selected file content to Ink Wire. Disconnect revokes the current token. Imported files persist until removed from course resources.
- Google Docs and Slides export as PDF; Sheets export as XLSX. PDF, Word, CSV, Excel, TXT and VTT files retain their format. Google's export-size limit also applies.
- Scan limit: 50 folders and 500 items. Shortcuts are not followed. The user sees supported files before import. No Drive files are modified.
- Existing course limits apply: eight resources, 40 MiB total, 20 MiB per file. Larger studies should be divided into relevant excerpts.
- Google login domains are permitted by the teacher-page content security policy only when the client ID is configured. Student, parent and account pages retain their existing policy.

References: [Google token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model), [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [downloads and exports](https://developers.google.com/workspace/drive/api/guides/manage-downloads).

## Google Forms quiz import

For **Forms only**, enable only the Forms API and request only `forms.body.readonly`; Drive API and the broader Drive scope above are not required. Create a web OAuth client with authorized JavaScript origin `https://inkwire-education.com` and set `GOOGLE_DRIVE_CLIENT_ID` (the existing shared configuration name). Configure branding, audience and test users before connection. The same web OAuth client can support **Quiz studio → Google Forms** after these additions:

1. Enable **Google Forms API** in the Google Cloud project.
2. Add `https://www.googleapis.com/auth/forms.body.readonly` to the consent-screen data access configuration. The importer requests only this read-only scope, with incremental scope inclusion disabled; it never requests `forms.responses.readonly`.
3. Keep the existing `GOOGLE_DRIVE_CLIENT_ID` and authorized JavaScript origin. The deployed teacher CSP allows `https://forms.googleapis.com` when this client is configured.
4. In Quiz studio, paste the form's **editor URL** (`https://docs.google.com/forms/d/FORM_ID/edit`), connect the owner/editor account, review the items and select up to 20 questions. Student response URLs and `forms.gle` links do not identify the editor resource and are rejected with guidance.
5. Choose **Use selected questions**, review the answer key, then **Save draft** or **Save & assign quiz**. Imports do not overwrite the Google Form and do not automatically publish anything.

This first version imports text-based, single-answer multiple choice and dropdown questions with 2–4 choices. It preserves wording, section text, the answer key when present, and text feedback. A missing/ambiguous key stays unset and must be completed before assignment. Checkboxes, grids, short answers, images/video, branching, “Other”, oversized text and unsupported choices are listed for manual adaptation; none are silently turned into different questions. All questions are worth one point in Ink Wire; differences from Google grading are shown during review. Select a subset if the form has more than 20 questions.

Google access is temporary and discarded after reading the form. No respondents, responses or response grades are requested, persisted or sent to OpenAI. This import does not use AI. As with other browser OAuth grants, Google retains the consent grant until the account holder revokes it in their Google account. The application does not store a refresh token. A form read is bounded to 30 seconds and 2 MiB of JSON.

### Mac app browser handoff

Apply migration `0023_google_forms_imports.sql` before deploying this flow. The updated Mac app opens `/google-forms-connect` in the system browser through a bridge restricted to that exact Ink Wire URL. Google OAuth never runs inside the embedded WKWebView. The current website still connects directly in the teacher's browser.

The signed-in teacher starts a ten-minute, single-use import for the specified form ID. A random ticket is passed in the URL fragment, removed from browser history on load, and stored only as a hash on the server. The browser exchanges its temporary Google token for that exact form read on the backend; the token is never stored or logged. The result is available only to the initiating teacher's authenticated session. The Mac editor polls for completion, consumes the result, and presents the existing question selection/review screen. No quiz is changed or assigned automatically.

Converted question data exists in the handoff table only until consumed/cancelled or expired; the five-minute scheduled cleanup removes expired records. The teacher must save a draft or assign to retain an imported quiz. Cancel and retry are available without leaving the editor. Old Mac builds show update/browser guidance instead of attempting Google's unsupported embedded sign-in. This handoff currently covers Forms; private Drive folder imports still use the website browser.

Verification: unit checks cover teacher isolation, single-use consumption, cancellation, expiry, origins, and no automatic publication; browser fixtures cover signing in externally and returning to the existing editor. A real Google Cloud client, consent and live import still need verification in the configured account.

Without the Google client setup, the UI explains that it is not connected and offers the existing PDF/source-text AI workflow as an alternative; that workflow needs teacher review of generated questions and answer keys.

References: [forms.get and scopes](https://developers.google.com/workspace/forms/api/reference/rest/v1/forms/get), [Forms question types and grading](https://developers.google.com/workspace/forms/api/reference/rest/v1/forms), [Google OAuth embedded-browser policy](https://developers.google.com/identity/protocols/oauth2/policies).
