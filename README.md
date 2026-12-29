# YouTube and Instagram uploader

Node.js scripts for reading metadata from an authenticated YouTube channel, uploading and scheduling YouTube videos, and publishing Instagram Reels.

See [README_PROGRESS.md](./README_PROGRESS.md) for what is already configured, known issues, and a handoff prompt for continuing work with Copilot.

## Requirements

- Node.js 18 or later and npm.
- A Google account with a YouTube channel, plus a Google Cloud project with the YouTube Data API v3 enabled.
- For Instagram publishing: an Instagram Business or Creator account connected to a Facebook Page, a Meta developer app with Instagram Graph API publishing access, and a public HTTPS URL for every video. Instagram's API fetches the video from that URL; it does not upload a local file from this script.

## Set up a new copy of the project

1. Copy or clone the project to the new machine.
2. Install dependencies from the lockfile:

   ```sh
   npm ci
   ```

3. Copy the `videos/` directory separately if it was not included in the copy. It contains the local YouTube upload files and is intentionally ignored by Git.
4. Configure YouTube OAuth as described below. `client_secret.json` and `token.json` are machine-specific credentials; they are ignored by Git and are not included in a fresh checkout.
5. If you plan to publish Instagram Reels, create a local `.env` as described in the Instagram section.
6. Review the input JSON and replace example/old entries before running an upload. Upload scripts do not prevent duplicates: running a command again can create additional uploads.

## YouTube OAuth setup

1. In Google Cloud Console, select or create a project and enable **YouTube Data API v3**.
2. Configure the OAuth consent screen for the Google account(s) that will authorize this tool.
3. Create an OAuth client ID. A Desktop app client is recommended.
4. Download the OAuth client JSON and place it in the project root as `client_secret.json`. The script accepts the `installed` or `web` client configuration format. Do not commit this file or share its contents.
5. Run one of the YouTube commands. On first run, a browser authorization flow requests YouTube upload and read access. Successful authorization creates `token.json`; subsequent runs reuse it and refresh it when possible.
6. If authorization needs to be reset, remove the local `token.json` and run the command again to authorize in the browser. Keep this file private too.

Both `client_secret.json` and `token.json` are listed in `.gitignore`. If either file is accidentally committed or exposed, revoke/rotate the affected Google credentials.

## YouTube inputs and commands

### Upload now

- Put video files in `videos/instant/`.
- Edit `instant.json`, which must be a JSON array. Each entry supports:
  - `video` (required): filename inside `videos/instant/`.
  - `title` (required) and optional `description`, `tags`, and `categoryId`.
  - `privacyStatus`: `private`, `unlisted`, or `public`; if omitted, the script uses `private`. Check this carefully before publishing.
  - `thumbnail`: optional path to an existing JPG, JPEG, or PNG thumbnail.
  - `thumbnailTimestamp`: optional timestamp such as `00:00:07`; the script extracts a frame with FFmpeg and sets it as the thumbnail.
- Run:

  ```sh
  npm run upload:instant
  ```

### Schedule YouTube videos

- Put video files in `videos/scheduled/`.
- Edit `scheduled.json` as a JSON array with the same metadata fields, except each entry must include `publishAt` in RFC 3339 format, for example `2027-01-15T18:00:00Z`. The date must be in the future when the command runs.
- Scheduled videos are uploaded as private with the requested publish time.
- Run:

  ```sh
  npm run upload:scheduled
  ```

Both upload modes process at most 10 entries per run, sequentially. Results are saved to `instant-upload-results.json` or `scheduled-upload-results.json`. Check YouTube Studio and the result file before retrying a failed entry: an upload may have reached YouTube before a later step (such as thumbnail extraction) failed.

### Fetch metadata from the authenticated channel

Run:

```sh
npm run videos:fetch
```

This uses the authenticated account's uploads playlist and writes video metadata, including available API fields and each video's URL, to `channel-videos.json`. It reads metadata only; the YouTube Data API does not provide a way for this script to download the actual video files. API quota and account permissions apply.

## Instagram Reels setup

The Instagram script publishes Reels using Meta's Graph API. It does not use YouTube OAuth.

1. Make sure the Instagram account is Business or Creator and connected to a Facebook Page.
2. In Meta for Developers, configure an app for Instagram API with Facebook Login and enable content publishing. Grant the permissions required by your app setup, including `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`, and `pages_show_list`.
3. Obtain an appropriate Page access token and the connected Instagram professional account ID through Meta's supported authorization flow. Do not paste credentials into source files or chat.
4. Copy `.env.example` to `.env`:

   ```sh
   cp .env.example .env
   ```

5. Set these values in `.env`:

   ```dotenv
   INSTAGRAM_ACCESS_TOKEN=your_page_access_token
   INSTAGRAM_USER_ID=your_instagram_professional_account_id
   META_GRAPH_API_VERSION=vXX.X
   ```

   Replace `vXX.X` with a currently supported Meta Graph API version. `.env` is ignored by Git. Keep the token private and rotate it if exposed.

6. Edit `instagram.json` as a non-empty JSON array. Each entry needs:
   - `video_url`: a publicly reachable HTTPS URL to the video. A local path or private URL will not work.
   - `caption`: optional text, up to 2,200 characters.
   - `share_to_feed`: optional boolean; defaults to `true`.
7. Publish with:

   ```sh
   npm run upload:instagram
   ```

The script creates a media container, polls until processing finishes, and then publishes it. Results are written to `instagram-upload-results.json`. Meta API access, permissions, video requirements, and account eligibility apply.

## npm commands

| Command | Purpose |
| --- | --- |
| `npm run videos:fetch` | Fetch metadata for uploads on the authenticated YouTube channel |
| `npm run upload:instant` | Upload entries from `instant.json` |
| `npm run upload:scheduled` | Upload and schedule entries from `scheduled.json` |
| `npm run upload:instagram` | Publish Reels from `instagram.json` |

## Data and secrets

- Never commit `client_secret.json`, `token.json`, or `.env`; all are ignored by `.gitignore`.
- The `videos/` directory and generated result/metadata files are also ignored. Back up or transfer the video assets and any useful generated data separately when moving machines.
- Input JSON files (`instant.json`, `scheduled.json`, and `instagram.json`) contain content and upload settings. Review them before running scripts, especially visibility and publish times.
- Do not put access tokens, OAuth client secrets, or other credentials in JSON input files.
