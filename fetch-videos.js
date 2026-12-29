const { google } = require("googleapis");
const fs = require("fs");
const path = require("path");
const { authorize } = require("./upload-videos");

const ROOT = __dirname;
const OUTPUT_FILE = path.join(ROOT, "channel-videos.json");
const PAGE_SIZE = 50;
const VIDEO_PARTS = [
  "contentDetails",
  "fileDetails",
  "liveStreamingDetails",
  "localizations",
  "player",
  "processingDetails",
  "recordingDetails",
  "snippet",
  "statistics",
  "status",
  "suggestions",
  "topicDetails",
];

async function getUploadedVideoIds(youtube) {
  const response = await youtube.channels.list({
    part: ["contentDetails"],
    mine: true,
    maxResults: PAGE_SIZE,
  });
  const channels = response.data.items || [];

  if (channels.length === 0) {
    throw new Error("No YouTube channel was found for the authenticated account.");
  }

  const videoIds = [];

  for (const channel of channels) {
    const uploadsPlaylistId =
      channel.contentDetails?.relatedPlaylists?.uploads;

    if (!uploadsPlaylistId) {
      throw new Error(
        `Could not find the uploads playlist for channel ${channel.id}.`,
      );
    }

    let pageToken;

    do {
      const page = await youtube.playlistItems.list({
        part: ["contentDetails"],
        playlistId: uploadsPlaylistId,
        maxResults: PAGE_SIZE,
        ...(pageToken ? { pageToken } : {}),
      });

      for (const item of page.data.items || []) {
        const videoId = item.contentDetails?.videoId;

        if (videoId) {
          videoIds.push(videoId);
        }
      }

      pageToken = page.data.nextPageToken || undefined;
    } while (pageToken);
  }

  return [...new Set(videoIds)];
}

async function getVideoDetails(youtube, videoIds) {
  const videosById = new Map();

  for (let index = 0; index < videoIds.length; index += PAGE_SIZE) {
    const response = await youtube.videos.list({
      part: VIDEO_PARTS,
      id: videoIds.slice(index, index + PAGE_SIZE),
    });

    for (const video of response.data.items || []) {
      videosById.set(video.id, video);
    }
  }

  const unavailableIds = videoIds.filter((videoId) => !videosById.has(videoId));

  if (unavailableIds.length > 0) {
    console.warn(
      `${unavailableIds.length} upload(s) had no accessible video details and were omitted.`,
    );
  }

  return videoIds
    .map((videoId) => videosById.get(videoId))
    .filter(Boolean)
    .map((video) => ({
      ...video,
      url: `https://www.youtube.com/watch?v=${video.id}`,
    }));
}

function getErrorMessage(error) {
  const apiError = error.response?.data?.error;
  const details = [
    error.response?.status ? `HTTP ${error.response.status}` : null,
    apiError?.errors?.length
      ? `reason: ${apiError.errors.map((item) => item.reason).join(", ")}`
      : null,
  ].filter(Boolean);

  return `${apiError?.message || error.message}${
    details.length ? ` (${details.join("; ")})` : ""
  }`;
}

async function main() {
  try {
    const auth = await authorize();
    const youtube = google.youtube({
      version: "v3",
      auth,
    });
    const videoIds = await getUploadedVideoIds(youtube);
    const videos = await getVideoDetails(youtube, videoIds);

    fs.writeFileSync(OUTPUT_FILE, JSON.stringify(videos, null, 2));
    console.log(`Fetched metadata for ${videos.length} channel video(s).`);
    console.log(`Metadata saved to: ${OUTPUT_FILE}`);
  } catch (error) {
    console.error("\nApplication error:", getErrorMessage(error));
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}
