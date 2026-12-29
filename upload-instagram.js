const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const ENV_FILE = path.join(ROOT, ".env");
const VIDEOS_FILE = path.join(ROOT, "instagram.json");
const RESULTS_FILE = path.join(ROOT, "instagram-upload-results.json");
const POLL_INTERVAL_MS = 5000;
const MAX_POLL_ATTEMPTS = 60;

function loadEnvFile() {
  if (!fs.existsSync(ENV_FILE)) {
    return;
  }

  const contents = fs.readFileSync(ENV_FILE, "utf8");

  for (const line of contents.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(
      line,
    );

    if (!match || match[1] in process.env) {
      continue;
    }

    let value = match[2];

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }

    process.env[match[1]] = value;
  }
}

function getConfig() {
  const accessToken = process.env.INSTAGRAM_ACCESS_TOKEN;
  const instagramUserId = process.env.INSTAGRAM_USER_ID;
  const apiVersion = process.env.META_GRAPH_API_VERSION;
  const missing = [
    ["INSTAGRAM_ACCESS_TOKEN", accessToken],
    ["INSTAGRAM_USER_ID", instagramUserId],
    ["META_GRAPH_API_VERSION", apiVersion],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missing.length) {
    throw new Error(
      `Set the required values in .env: ${missing.join(", ")}. See .env.example.`,
    );
  }

  if (!/^v\d+\.\d+$/.test(apiVersion)) {
    throw new Error(
      "META_GRAPH_API_VERSION must look like vXX.X, using a currently supported Meta Graph API version.",
    );
  }

  return { accessToken, instagramUserId, apiVersion };
}

async function graphRequest(config, endpoint, parameters, method = "POST") {
  const url = new URL(
    `https://graph.facebook.com/${config.apiVersion}/${endpoint}`,
  );
  const options = {
    method,
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
    },
  };

  if (method === "GET") {
    for (const [key, value] of Object.entries(parameters || {})) {
      url.searchParams.set(key, value);
    }
  } else {
    options.headers["Content-Type"] = "application/x-www-form-urlencoded";
    options.body = new URLSearchParams(parameters || {});
  }

  const response = await fetch(url, options);
  let data;

  try {
    data = await response.json();
  } catch {
    throw new Error(`Meta API returned a non-JSON response (HTTP ${response.status}).`);
  }

  const apiError = data?.error;
  if (!response.ok || apiError) {
    throw new Error(
      apiError?.message || `Meta API request failed (HTTP ${response.status}).`,
    );
  }

  return data;
}

function validateVideo(video, index) {
  if (!video || typeof video !== "object" || Array.isArray(video)) {
    throw new Error(`Entry ${index + 1} must be a JSON object.`);
  }

  if (typeof video.video_url !== "string" || !video.video_url.trim()) {
    throw new Error(`Entry ${index + 1} needs a video_url.`);
  }

  let parsedUrl;

  try {
    parsedUrl = new URL(video.video_url);
  } catch {
    throw new Error(`Entry ${index + 1} has an invalid video_url.`);
  }

  if (parsedUrl.protocol !== "https:") {
    throw new Error(`Entry ${index + 1} video_url must use HTTPS.`);
  }

  if (video.caption !== undefined && typeof video.caption !== "string") {
    throw new Error(`Entry ${index + 1} caption must be a string.`);
  }

  if ((video.caption || "").length > 2200) {
    throw new Error(
      `Entry ${index + 1} caption exceeds Instagram's 2,200-character limit.`,
    );
  }

  if (
    video.share_to_feed !== undefined &&
    typeof video.share_to_feed !== "boolean"
  ) {
    throw new Error(`Entry ${index + 1} share_to_feed must be true or false.`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForContainer(config, containerId) {
  for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt++) {
    const container = await graphRequest(
      config,
      containerId,
      { fields: "status_code" },
      "GET",
    );

    if (container.status_code === "FINISHED") {
      return;
    }

    if (
      container.status_code === "ERROR" ||
      container.status_code === "EXPIRED"
    ) {
      throw new Error(
        `Instagram media container ${containerId} status: ${container.status_code}.`,
      );
    }

    if (attempt < MAX_POLL_ATTEMPTS) {
      await sleep(POLL_INTERVAL_MS);
    }
  }

  throw new Error(
    `Timed out waiting for Instagram media container ${containerId}.`,
  );
}

async function publishVideo(config, video, index) {
  console.log(`\nCreating Reel ${index + 1}...`);

  const container = await graphRequest(
    config,
    `${encodeURIComponent(config.instagramUserId)}/media`,
    {
      media_type: "REELS",
      video_url: video.video_url,
      caption: video.caption || "",
      share_to_feed: String(video.share_to_feed ?? true),
    },
  );

  if (!container.id) {
    throw new Error("Meta API did not return a media container ID.");
  }

  console.log("Waiting for Instagram to process the video...");
  await waitForContainer(config, container.id);

  const published = await graphRequest(
    config,
    `${encodeURIComponent(config.instagramUserId)}/media_publish`,
    { creation_id: container.id },
  );

  if (!published.id) {
    throw new Error("Meta API did not return a published media ID.");
  }

  console.log(`Published Reel media ID: ${published.id}`);

  return {
    mediaId: published.id,
    status: "success",
    uploadedAt: new Date().toISOString(),
  };
}

async function main() {
  loadEnvFile();
  const config = getConfig();

  if (!fs.existsSync(VIDEOS_FILE)) {
    throw new Error("instagram.json is missing.");
  }

  const videos = JSON.parse(fs.readFileSync(VIDEOS_FILE, "utf8"));

  if (!Array.isArray(videos) || videos.length === 0) {
    throw new Error("instagram.json must contain at least one video object.");
  }

  const results = [];

  for (let index = 0; index < videos.length; index++) {
    try {
      validateVideo(videos[index], index);
      results.push({
        ...videos[index],
        ...(await publishVideo(config, videos[index], index)),
      });
    } catch (error) {
      console.error(`Reel ${index + 1} failed: ${error.message}`);
      results.push({
        caption: videos[index]?.caption || "",
        status: "failed",
        error: error.message,
      });
    }

    fs.writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2));
  }

  const successful = results.filter(
    (result) => result.status === "success",
  ).length;
  console.log(
    `\nInstagram publishing complete: ${successful} succeeded, ${results.length - successful} failed.`,
  );
  console.log(`Results saved to ${RESULTS_FILE}`);

  if (successful !== results.length) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`\nApplication error: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main, validateVideo };
