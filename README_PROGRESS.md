# Project progress and handoff

This document records the current project state so work can continue in a new folder, machine, or Copilot conversation. It is a handoff, not proof that external accounts or credentials will automatically transfer. For setup instructions, see [README.md](./README.md).

## Implemented

- YouTube OAuth uses a local Google OAuth client file (`client_secret.json`) and creates/reuses `token.json`. Both files are ignored by Git.
- `fetch-videos.js` reads the authenticated channel's uploads playlist and writes metadata to `channel-videos.json`; the current file contains 185 records. This does not download the video files.
- `upload-videos.js` handles immediate uploads and shared YouTube upload behavior, including optional FFmpeg thumbnail extraction and per-run result output.
- `schedule-videos.js` invokes the shared upload code in scheduled mode.
- `upload-instagram.js` publishes Reels from public HTTPS video URLs, waits for Meta's processing status, and writes per-entry results.
- `instant.json`, `scheduled.json`, and `instagram.json` are the editable upload inputs.
- npm commands are defined in `package.json`; see [README.md](./README.md).

## Current state and follow-up

- YouTube metadata: `channel-videos.json` currently has 185 records. Previous validation found titles and descriptions present and no duplicate video IDs.
- Immediate YouTube input: `instant.json` has one entry and its local video is under `videos/instant/`.
- Scheduled YouTube input: `scheduled.json` has ten entries and the corresponding files are under `videos/scheduled/`.
- Last saved scheduled run: `scheduled-upload-results.json` has nine successes and one failure (`Thumbnail extraction failed`). A failed result can occur after YouTube has already accepted the video, so check YouTube Studio before retrying that entry to avoid a duplicate.
- The scheduled entries currently include publish times from December 2026. Re-check every `publishAt` value and update any past or undesired times before running the scheduler again.
- Instagram input is still an example (`instagram.json` uses an example URL/caption). Replace it with a real, publicly reachable HTTPS video URL and caption before publishing.
- Instagram credentials have not been verified in this workspace. The script requires `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_USER_ID`, and `META_GRAPH_API_VERSION` in a local `.env`. Complete Meta app/account setup and perform a real test only when credentials and a hosted video are ready.
- The Instagram flow was previously checked with input validation and a mocked create/process/publish request sequence; no real Instagram publication was confirmed.
- When moving or cloning the project, separately transfer the ignored `videos/` assets and any generated files that should be retained. Re-create local credentials safely rather than committing them.

## Suggested next steps

1. On a new machine, install dependencies with `npm ci`; configure a fresh `client_secret.json` and authorize YouTube to create a local `token.json`.
2. Inspect YouTube Studio and `scheduled-upload-results.json` to determine the actual status of the failed scheduled entry before retrying.
3. Update stale scheduled dates, then continue scheduling only after reviewing all ten entries and confirming the correct video files.
4. Replace the Instagram example URL and caption, create `.env` with valid Meta settings, and test with a single Reel.
5. For future changes, run the relevant npm command only after checking its input JSON and considering whether a previous partial run may already have published content.

## Context prompt for a new Copilot conversation

> Continue work on this YouTube and Instagram uploader repository. First read `README.md` and `README_PROGRESS.md` for setup and current status. Preserve existing behavior and do not read, print, or commit the contents of `client_secret.json`, `token.json`, or `.env`. The YouTube metadata fetch reads the authenticated channel and does not download video files. Before retrying failed YouTube entries, check YouTube Studio because a failure may happen after upload. Ask before making product decisions that would change publishing behavior.
