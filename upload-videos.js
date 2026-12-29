const { google } = require("googleapis");
const { authenticate } = require("@google-cloud/local-auth");

const fs = require("fs");
const path = require("path");
const ffmpegPath = require("ffmpeg-static");
const { spawnSync } = require("child_process");
const os = require("os");
const crypto = require("crypto");

const SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
];

const ROOT = __dirname;

const CLIENT_SECRET_FILE = path.join(ROOT, "client_secret.json");

const TOKEN_FILE = path.join(ROOT, "token.json");
const MAX_VIDEOS = 10;

const MODES = {
  instant: {
    videosFile: path.join(ROOT, "instant.json"),
    videoDirectory: path.join(ROOT, "videos", "instant"),
    resultsFile: path.join(ROOT, "instant-upload-results.json"),
  },
  scheduled: {
    videosFile: path.join(ROOT, "scheduled.json"),
    videoDirectory: path.join(ROOT, "videos", "scheduled"),
    resultsFile: path.join(ROOT, "scheduled-upload-results.json"),
  },
};

// Extract thumbnail from video at specified timestamp
function extractThumbnail(videoPath, timestamp) {
  const thumbnailPath = path.join(
    os.tmpdir(),
    `youtube-thumb-${crypto.randomUUID()}.jpg`,
  );

  const result = spawnSync(ffmpegPath, [
    "-y",
    "-ss",
    timestamp,
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    thumbnailPath,
  ]);

  if (result.status !== 0) {
    throw new Error(
      result.stderr?.toString() || "Failed to extract video thumbnail",
    );
  }

  if (!fs.existsSync(thumbnailPath)) {
    throw new Error("Thumbnail extraction failed.");
  }

  console.log(`Thumbnail extracted at ${timestamp}`);

  return thumbnailPath;
}

// --------------------------------------------------
// 1. Save OAuth token
// --------------------------------------------------

function saveToken(auth) {
  const credentials = auth.credentials;

  fs.writeFileSync(TOKEN_FILE, JSON.stringify(credentials, null, 2));
}

// --------------------------------------------------
// 2. Authenticate with Google
// --------------------------------------------------

async function authorize() {
  if (!fs.existsSync(CLIENT_SECRET_FILE)) {
    throw new Error("client_secret.json is missing!");
  }

  const clientConfig = JSON.parse(fs.readFileSync(CLIENT_SECRET_FILE, "utf8"));

  const installed = clientConfig.installed || clientConfig.web;

  if (!installed) {
    throw new Error("Invalid OAuth client credentials file.");
  }

  let auth;

  // Reuse existing credentials
  if (fs.existsSync(TOKEN_FILE)) {
    const oauth2Client = new google.auth.OAuth2(
      installed.client_id,
      installed.client_secret,
      installed.redirect_uris?.[0],
    );

    const credentials = JSON.parse(fs.readFileSync(TOKEN_FILE, "utf8"));

    oauth2Client.setCredentials(credentials);

    auth = oauth2Client;

    console.log("Using saved Google credentials...");
  } else {
    // First-time browser authentication
    console.log("Starting Google authentication...");

    auth = await authenticate({
      scopes: SCOPES,
      keyfilePath: CLIENT_SECRET_FILE,
    });

    console.log("Google authentication successful!");
  }

  // Save initial credentials and future refreshed tokens
  saveToken(auth);

  auth.on("tokens", (newTokens) => {
    auth.setCredentials({
      ...auth.credentials,
      ...newTokens,
    });

    saveToken(auth);
  });

  return auth;
}

// --------------------------------------------------
// 3. Wait until YouTube finishes processing video
// --------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForProcessing(youtube, videoId) {
  console.log("Waiting for video processing...");

  const maxAttempts = 120;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const response = await youtube.videos.list({
      part: ["processingDetails"],
      id: [videoId],
    });

    const video = response.data.items?.[0];

    if (!video) {
      throw new Error(`Could not find uploaded video: ${videoId}`);
    }

    const status = video.processingDetails?.processingStatus;

    console.log(`Processing status: ${status || "unknown"}`);

    if (status === "succeeded") {
      console.log("Video processing completed!");
      return;
    }

    if (status === "failed" || status === "terminated") {
      throw new Error(`Video processing failed: ${videoId}`);
    }

    await sleep(15000);
  }

  throw new Error("Video processing timed out after 30 minutes.");
}

// --------------------------------------------------
// 4. Upload custom thumbnail
// --------------------------------------------------

async function uploadThumbnail(youtube, videoId, thumbnailPath) {
  if (!thumbnailPath) {
    console.log("No thumbnail provided. Skipping...");
    return;
  }

  const fullPath = path.resolve(ROOT, thumbnailPath);

  if (!fs.existsSync(fullPath)) {
    throw new Error(`Thumbnail not found: ${fullPath}`);
  }

  const extension = path.extname(fullPath).toLowerCase();

  const mimeTypes = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
  };

  const mimeType = mimeTypes[extension];

  if (!mimeType) {
    throw new Error("Thumbnail must be JPG, JPEG or PNG.");
  }

  console.log("Uploading custom thumbnail...");

  await youtube.thumbnails.set({
    videoId,
    media: {
      mimeType,
      body: fs.createReadStream(fullPath),
    },
  });

  console.log("Thumbnail uploaded successfully!");
}

// --------------------------------------------------
// 5. Upload individual video
// --------------------------------------------------

function validatePublishAt(publishAt) {
  const timestampPattern =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  const match = timestampPattern.exec(publishAt || "");

  if (!match) {
    throw new Error(
      "Scheduled videos require publishAt in RFC3339 format, for example 2027-01-15T18:00:00Z.",
    );
  }

  const [year, month, day, hour, minute, second] = match
    .slice(1)
    .map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  if (
    Number(month) < 1 ||
    Number(month) > 12 ||
    Number(day) < 1 ||
    Number(day) > daysInMonth ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    throw new Error(`Invalid publishAt date: ${publishAt}`);
  }

  const publishTime = Date.parse(publishAt);

  if (!Number.isFinite(publishTime) || publishTime <= Date.now()) {
    throw new Error(`publishAt must be a future date: ${publishAt}`);
  }
}

async function uploadVideo(youtube, video, mode) {
  const { videoDirectory } = MODES[mode];
  const videoPath = path.resolve(videoDirectory, video.video);

  if (!fs.existsSync(videoPath)) {
    throw new Error(`Video not found: ${videoPath}`);
  }

  if (!video.title || !video.title.trim()) {
    throw new Error("Video title is required.");
  }

  if (mode === "scheduled") {
    validatePublishAt(video.publishAt);
  }

  console.log("\n--------------------------------");
  console.log(
    `${mode === "scheduled" ? "Scheduling" : "Uploading"}: ${video.title}`,
  );
  console.log("--------------------------------");

  // Upload video and metadata
  const response = await youtube.videos.insert({
    part: ["snippet", "status"],

    requestBody: {
      snippet: {
        title: video.title,
        description: video.description || "",
        tags: video.tags || [],
        categoryId: video.categoryId || "23",
      },

      status:
        mode === "scheduled"
          ? {
              privacyStatus: "private",
              publishAt: video.publishAt,
            }
          : {
              privacyStatus: video.privacyStatus || "private",
            },
    },

    media: {
      mimeType: "video/mp4",
      body: fs.createReadStream(videoPath),
    },
  });

  const videoId = response.data.id;

  if (!videoId) {
    throw new Error("YouTube did not return a video ID.");
  }

  console.log(
    mode === "scheduled"
      ? "Video uploaded and scheduled successfully!"
      : "Video uploaded successfully!",
  );
  console.log(`Video ID: ${videoId}`);
  console.log(`URL: https://www.youtube.com/watch?v=${videoId}`);

  // Wait for processing before applying a custom thumbnail.
  if (video.thumbnail || video.thumbnailTimestamp) {
    await waitForProcessing(youtube, videoId);

    if (video.thumbnailTimestamp) {
      const thumbnailPath = extractThumbnail(
        videoPath,
        video.thumbnailTimestamp,
      );

      try {
        await uploadThumbnail(youtube, videoId, thumbnailPath);
      } finally {
        if (fs.existsSync(thumbnailPath)) {
          fs.unlinkSync(thumbnailPath);
        }
      }
    } else {
      await uploadThumbnail(youtube, videoId, video.thumbnail);
    }
  }

  return {
    title: video.title,
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    status: "success",
    uploadedAt: new Date().toISOString(),
    ...(mode === "scheduled" ? { publishAt: video.publishAt } : {}),
  };
}

// --------------------------------------------------
// 6. Upload all videos sequentially
// --------------------------------------------------

async function uploadAllVideos(youtube, mode) {
  const { videosFile, resultsFile } = MODES[mode];

  if (!fs.existsSync(videosFile)) {
    throw new Error(`${path.basename(videosFile)} not found!`);
  }

  const videos = JSON.parse(fs.readFileSync(videosFile, "utf8"));

  if (!Array.isArray(videos) || videos.length === 0) {
    throw new Error(`No videos found in ${path.basename(videosFile)}`);
  }

  const selectedVideos = videos.slice(0, MAX_VIDEOS);

  if (videos.length > MAX_VIDEOS) {
    console.warn(
      `Found ${videos.length} entries; processing only the first ${MAX_VIDEOS}.`,
    );
  }

  const results = [];

  console.log(`Total videos to process: ${selectedVideos.length}`);

  for (let i = 0; i < selectedVideos.length; i++) {
    const video = selectedVideos[i];

    console.log(`\nVideo ${i + 1} of ${selectedVideos.length}`);

    let authorizationFailed = false;

    try {
      const result = await uploadVideo(youtube, video, mode);

      results.push(result);
    } catch (error) {
      const status = error.response?.status;
      const apiError = error.response?.data?.error;
      const reasons = apiError?.errors
        ?.map((item) => item.reason)
        .filter(Boolean);
      const errorDetails = [
        status ? `HTTP ${status}` : null,
        reasons?.length ? `reason: ${reasons.join(", ")}` : null,
      ].filter(Boolean);
      const errorMessage = `${apiError?.message || error.message}${
        errorDetails.length ? ` (${errorDetails.join("; ")})` : ""
      }`;

      console.error(
        `${mode === "scheduled" ? "Scheduling" : "Upload"} failed: ${video.title}`,
        errorMessage,
      );

      results.push({
        title: video.title,
        status: "failed",
        error: errorMessage,
      });

      authorizationFailed = status === 401;
    }

    // Save results after each video
    fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));

    if (authorizationFailed) {
      console.error("Stopping after an HTTP 401 authentication failure.");
      break;
    }
  }

  console.log(
    `\n========== ${mode === "scheduled" ? "SCHEDULE" : "UPLOAD"} SUMMARY ==========`,
  );

  const successful = results.filter((item) => item.status === "success").length;

  const failed = results.length - successful;

  console.log(`Successful: ${successful}`);
  console.log(`Failed: ${failed}`);

  console.log(`Results saved to: ${resultsFile}`);
}

// --------------------------------------------------
// 7. Main
// --------------------------------------------------

async function main(mode = "instant") {
  try {
    if (!MODES[mode]) {
      throw new Error(`Unsupported upload mode: ${mode}`);
    }

    const auth = await authorize();

    const youtube = google.youtube({
      version: "v3",
      auth,
    });

    await uploadAllVideos(youtube, mode);
  } catch (error) {
    console.error("\nApplication error:", error.message);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = { main, authorize };
