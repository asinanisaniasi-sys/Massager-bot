const { execFile } = require("child_process");
const { createWriteStream, existsSync, mkdirSync, statSync, unlinkSync } = require("fs");
const { pipeline } = require("stream/promises");
const { Readable } = require("stream");
const { tmpdir } = require("os");
const { join } = require("path");
const net = require("net");

const MAX_VIDEO_BYTES = 24 * 1024 * 1024; // Messenger attachment safe limit (~24 MB)
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 45000;

const SUPPORTED_VIDEO_HOSTS = [
  "tiktok.com",
  "vm.tiktok.com",
  "vt.tiktok.com",
  "facebook.com",
  "fb.watch",
  "fb.com",
  "instagram.com",
  "youtube.com",
  "youtu.be",
  "x.com",
  "twitter.com",
  "reddit.com",
  "redd.it",
  "threads.net",
  "pinterest.com",
  "pin.it",
  "snapchat.com",
  "vimeo.com",
  "dailymotion.com",
  "likee.video",
  "kwai.com"
];

function isPrivateOrLoopbackHost(hostname) {
  const host = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split(".").map((n) => parseInt(n, 10));
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  } else if (ipVersion === 6) {
    if (host === "::1" || host === "::" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80:")) {
      return true;
    }
  }

  return false;
}

function isSafePublicUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function isSupportedSocialVideoUrl(urlString) {
  if (!isSafePublicUrl(urlString)) return false;
  try {
    const host = new URL(urlString).hostname.toLowerCase().replace(/^www\./, "").replace(/^m\./, "");
    return SUPPORTED_VIDEO_HOSTS.some((domain) => host === domain || host.endsWith("." + domain));
  } catch (_) {
    return false;
  }
}

function extractSocialVideoUrl(text) {
  const raw = String(text || "");
  const matches = raw.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/gi);
  if (!matches) return null;

  for (const candidate of matches) {
    const cleaned = candidate.replace(/[),.!?]+$/, "");
    if (isSupportedSocialVideoUrl(cleaned)) {
      return cleaned;
    }
  }
  return null;
}

function createTempMp4Path() {
  const dir = join(tmpdir(), "saidul-bot-videos");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const filename = `video-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`;
  return join(dir, filename);
}

function safeUnlink(filePath) {
  try {
    if (filePath && existsSync(filePath)) {
      unlinkSync(filePath);
    }
  } catch (_) {}
}

async function downloadFileToTemp(directUrl, {
  fetchImpl = globalThis.fetch,
  maxBytes = MAX_VIDEO_BYTES,
  timeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS
} = {}) {
  if (!isSafePublicUrl(directUrl)) {
    throw new Error("Unsafe or invalid direct video URL.");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("fetch is not available.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const outPath = createTempMp4Path();

  try {
    const response = await fetchImpl(directUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      }
    });

    if (!response.ok) {
      throw new Error(`Video stream returned HTTP ${response.status}`);
    }

    const contentLength = Number(response.headers && response.headers.get && response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      const err = new Error("VIDEO_TOO_LARGE");
      err.code = "VIDEO_TOO_LARGE";
      err.directUrl = directUrl;
      throw err;
    }

    if (!response.body) {
      throw new Error("Empty video response body.");
    }

    let downloaded = 0;
    const nodeReadable = typeof response.body.getReader === "function"
      ? Readable.fromWeb(response.body)
      : response.body;

    nodeReadable.on("data", (chunk) => {
      downloaded += chunk.length;
      if (downloaded > maxBytes) {
        const err = new Error("VIDEO_TOO_LARGE");
        err.code = "VIDEO_TOO_LARGE";
        err.directUrl = directUrl;
        nodeReadable.destroy(err);
      }
    });

    await pipeline(nodeReadable, createWriteStream(outPath));
    return {
      filePath: outPath,
      sizeBytes: downloaded || (existsSync(outPath) ? statSync(outPath).size : 0),
      directUrl
    };
  } catch (err) {
    safeUnlink(outPath);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveViaCustomEndpoint(videoUrl, endpointUrl, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000
} = {}) {
  if (!endpointUrl || !isSafePublicUrl(endpointUrl) || typeof fetchImpl !== "function") {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(endpointUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({ url: videoUrl }),
      signal: controller.signal
    });

    if (!response.ok) return null;
    const data = await response.json();
    const directUrl =
      data?.url ||
      data?.downloadUrl ||
      data?.videoUrl ||
      data?.picker?.[0]?.url ||
      null;

    if (!directUrl || !isSafePublicUrl(directUrl)) return null;
    return {
      directUrl,
      title: data?.title || data?.filename || "",
      source: "custom-api"
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveViaTikwm(videoUrl, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 20000
} = {}) {
  if (typeof fetchImpl !== "function") return null;
  let host = "";
  try {
    host = new URL(videoUrl).hostname.toLowerCase();
  } catch (_) {
    return null;
  }
  if (!host.includes("tiktok.com")) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const apiUrl = `https://www.tikwm.com/api/?url=${encodeURIComponent(videoUrl)}`;
    const response = await fetchImpl(apiUrl, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) return null;
    const data = await response.json();
    const directUrl = data?.data?.play || data?.data?.wmplay || null;
    if (!directUrl || !isSafePublicUrl(directUrl)) return null;
    return {
      directUrl,
      title: data?.data?.title || "",
      source: "tikwm"
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function downloadViaYtDlp(videoUrl, {
  execFileImpl = execFile,
  maxBytes = MAX_VIDEO_BYTES,
  timeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS
} = {}) {
  return new Promise((resolve, reject) => {
    const outPath = createTempMp4Path();
    const maxMb = Math.max(1, Math.floor(maxBytes / (1024 * 1024)));
    const args = [
      "--no-playlist",
      "--no-warnings",
      "--max-filesize",
      `${maxMb}M`,
      "-f",
      `best[ext=mp4][filesize<=${maxMb}M]/best[ext=mp4]/best`,
      "-o",
      outPath,
      videoUrl
    ];

    execFileImpl("yt-dlp", args, { timeout: timeoutMs }, (err) => {
      if (err) {
        safeUnlink(outPath);
        return reject(err);
      }

      if (!existsSync(outPath)) {
        return reject(new Error("yt-dlp completed without creating output file."));
      }

      const sizeBytes = statSync(outPath).size;
      if (!sizeBytes || sizeBytes > maxBytes) {
        safeUnlink(outPath);
        const sizeErr = new Error("VIDEO_TOO_LARGE");
        sizeErr.code = "VIDEO_TOO_LARGE";
        return reject(sizeErr);
      }

      resolve({
        filePath: outPath,
        sizeBytes,
        source: "yt-dlp",
        title: ""
      });
    });
  });
}

async function downloadSocialVideo(videoUrl, options = {}) {
  if (!isSafePublicUrl(videoUrl)) {
    throw new Error("নিরাপদ বা বৈধ পাবলিক ভিডিও লিংক পাওয়া যায়নি।");
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const maxBytes = options.maxBytes || MAX_VIDEO_BYTES;
  const timeoutMs = options.timeoutMs || DEFAULT_DOWNLOAD_TIMEOUT_MS;
  const customEndpoint =
    options.customEndpoint !== undefined
      ? options.customEndpoint
      : (process.env.VIDEO_DOWNLOADER_API_URL || "").trim();

  // 1. Custom downloader API (e.g. Cobalt instance) if configured
  if (customEndpoint) {
    const customResolved = await resolveViaCustomEndpoint(videoUrl, customEndpoint, {
      fetchImpl,
      timeoutMs
    });
    if (customResolved && customResolved.directUrl) {
      const downloaded = await downloadFileToTemp(customResolved.directUrl, {
        fetchImpl,
        maxBytes,
        timeoutMs
      });
      return {
        ...downloaded,
        title: customResolved.title,
        source: customResolved.source,
        cleanup: () => safeUnlink(downloaded.filePath)
      };
    }
  }

  // 2. TikWM fallback for TikTok links
  const tikwmResolved = await resolveViaTikwm(videoUrl, { fetchImpl, timeoutMs });
  if (tikwmResolved && tikwmResolved.directUrl) {
    const downloaded = await downloadFileToTemp(tikwmResolved.directUrl, {
      fetchImpl,
      maxBytes,
      timeoutMs
    });
    return {
      ...downloaded,
      title: tikwmResolved.title,
      source: tikwmResolved.source,
      cleanup: () => safeUnlink(downloaded.filePath)
    };
  }

  // 3. yt-dlp CLI fallback (supports YouTube, Facebook, Instagram, TikTok, X, Reddit, etc.)
  const ytResult = await downloadViaYtDlp(videoUrl, {
    execFileImpl: options.execFileImpl || execFile,
    maxBytes,
    timeoutMs
  });

  return {
    ...ytResult,
    cleanup: () => safeUnlink(ytResult.filePath)
  };
}

module.exports = {
  MAX_VIDEO_BYTES,
  SUPPORTED_VIDEO_HOSTS,
  isPrivateOrLoopbackHost,
  isSafePublicUrl,
  isSupportedSocialVideoUrl,
  extractSocialVideoUrl,
  downloadFileToTemp,
  resolveViaCustomEndpoint,
  resolveViaTikwm,
  downloadViaYtDlp,
  downloadSocialVideo,
  safeUnlink
};
