const photoLifetime = 24 * 60 * 60 * 1000;
const uploadFailure = "The reindeer couldn’t deliver your present. Please contact Santa Claus.";
const providerCooldown = 5 * 60 * 1000;
const uploads = new WeakMap();
let uploadQueue = Promise.resolve();

const providers = [
  {
    name: "tempfile",
    endpoint: "https://tempfile.org/api/upload/local",
    photoUrl: /^https:\/\/tempfile\.org\/[a-z0-9_-]{1,128}\/preview$/i,
    form: (file, filename) => photoForm("files", file, filename, { expiryHours: "24" }),
    read: readTempfile,
  },
  {
    name: "aisense",
    endpoint: "https://aisenseapi.com/services/v1/storage",
    photoUrl: /^https:\/\/aisenseapi\.com\/services\/v1\/storage\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
    form: aisenseForm,
    read: readAisense,
  },
  {
    name: "litterbox",
    endpoint: "https://litterbox.catbox.moe/resources/internals/api.php",
    photoUrl: /^https:\/\/litter\.catbox\.moe\/[a-z0-9]{6,16}\.(?:jpe?g|png|webp|gif|avif)$/i,
    form: (file, filename) => photoForm("fileToUpload", file, filename, { reqtype: "fileupload", time: "24h" }),
    read: async response => ({ url: (await response.text()).trim(), expiresAt: Date.now() + photoLifetime }),
  },
].map(provider => ({ ...provider, failures: 0, retryAt: 0 }));

const maxImageSize = 10 * 1024 * 1024;
// 30 fallback photos use at most 75 MB of AISense's 80 MB daily allowance per IP.
const maxFallbackSize = 2_500_000;
const imageFormats = new Map([
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"],
  ["webp", "image/webp"], ["gif", "image/gif"], ["avif", "image/avif"],
]);

export function isPhotoUrl(url) {
  return typeof url === "string" && providers.some(provider => provider.photoUrl.test(url));
}

function photoForm(field, file, filename, fields = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  form.set(field, file, filename);
  return form;
}

async function readTempfile(response) {
  const result = await response.json();
  const { id, expiryTime } = result?.files?.[0] ?? {};
  if (result?.success === false || typeof id !== "string" || !/^[a-z0-9_-]+$/i.test(id)) return null;
  return { url: `https://tempfile.org/${id}/preview`, expiresAt: expiryTime };
}

async function aisenseForm(file, filename) {
  if (file.size > maxFallbackSize) {
    const source = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = source;
      await image.decode();
      let resized = await resizedJpeg(image, 1600, .85);
      if (resized.photoFile.size > maxFallbackSize) resized = await resizedJpeg(image, 1000, .8);
      file = resized.photoFile;
      filename = filename.replace(/\.[^.]+$/, ".jpg");
    } finally {
      URL.revokeObjectURL(source);
    }
  }
  if (file.size > maxFallbackSize) throw new Error(uploadFailure);
  return photoForm("file", file, filename);
}

async function readAisense(response) {
  const { storage_url: url, expire_timestamp: expiry } = await response.json();
  const expiresAt = Number.isSafeInteger(expiry) && expiry > 0 ? expiry * 1000 : Date.now() + photoLifetime;
  return { url, expiresAt };
}

function retryAtFor(response, now) {
  const { headers, status } = response;
  const retryAfter = headers.get("Retry-After");
  let deadline = /^\d+$/.test(retryAfter) ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter) || 0;
  const rateLimited = status === 429;
  let exhausted = rateLimited;
  // TempFile.org sends an absolute upload reset and a relative global reset.
  for (const [header, offset] of [["X-RateLimit", 0], ["RateLimit", now]]) {
    const remaining = headers.get(`${header}-Remaining`);
    if (remaining === "0") exhausted = true;
    if (remaining === "0" || (rateLimited && remaining === null)) {
      const seconds = Number(headers.get(`${header}-Reset`));
      if (Number.isFinite(seconds) && seconds > 0) deadline = Math.max(deadline, offset + seconds * 1000);
    }
  }
  if (Number.isFinite(deadline) && deadline > now) return deadline;
  return exhausted ? now + providerCooldown : 0;
}

async function tryProviders(file, filename, onFallback) {
  let attempts = 0;
  for (const provider of providers) {
    if (Date.now() < provider.retryAt) continue;
    if (attempts === 1) onFallback?.();
    attempts += 1;

    let body;
    try {
      body = await provider.form(file, filename);
    } catch {
      continue;
    }
    const response = await fetch(provider.endpoint, {
      method: "POST", body, signal: AbortSignal.timeout(45000),
    }).catch(() => null);
    const retryAt = response ? retryAtFor(response, Date.now()) : 0;
    provider.retryAt = retryAt;

    if (response?.ok) {
      const upload = await provider.read(response).catch(() => null);
      if (typeof upload?.url === "string" && provider.photoUrl.test(upload.url) &&
          Number.isSafeInteger(upload.expiresAt) && upload.expiresAt > Date.now()) {
        provider.failures = 0;
        return { url: upload.url, provider: provider.name, expiresAt: upload.expiresAt };
      }
    } else if (response && response.status !== 403 && response.status !== 429 && response.status < 500) {
      provider.failures = 0;
      throw new Error(uploadFailure);
    }

    provider.failures += 1;
    if (provider.failures >= 2 && !retryAt) provider.retryAt = Date.now() + providerCooldown;
  }
  throw new Error(uploadFailure);
}

export function uploadPhoto(file, filename, onFallback) {
  const cached = uploads.get(file);
  if (cached && (cached.expiresAt === undefined || cached.expiresAt > Date.now())) return cached.promise;

  const entry = {};
  entry.promise = uploadQueue.then(() => tryProviders(file, filename, onFallback)).then(upload => {
    entry.expiresAt = upload.expiresAt;
    return upload;
  }, error => {
    uploads.delete(file);
    throw error;
  });
  uploads.set(file, entry);
  uploadQueue = entry.promise.catch(() => {});
  return entry.promise;
}

async function resizedJpeg(image, maxDimension = 2400, quality = .88) {
  const width = image.naturalWidth ?? image.width;
  const height = image.naturalHeight ?? image.height;
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const photoFile = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!photoFile) throw new Error("Photo encoding failed.");
  return { photoFile, extension: "jpg" };
}

export async function prepareImage(file) {
  if (!file?.size) throw new Error("Choose a gift photo.");
  if (file.size > maxImageSize) throw new Error("Choose a photo smaller than 10 MB.");
  const extension = file.name.split(".").at(-1).toLowerCase();
  const mime = ["image/jpg", "image/pjpeg"].includes(file.type) ? "image/jpeg" : file.type;
  const isHeic = ["heic", "heif"].includes(extension) || /^image\/hei[cf](?:-sequence)?$/.test(mime);
  const format = [...imageFormats].find(([, type]) => type === mime);
  if (format && !isHeic) {
    const photoFile = mime === file.type ? file : file.slice(0, file.size, mime);
    return { photoFile, extension: format[0] };
  }
  if (imageFormats.has(extension) && ["", "application/octet-stream"].includes(file.type)) {
    return { photoFile: file.slice(0, file.size, imageFormats.get(extension)), extension };
  }
  if (!file.type.startsWith("image/") && !isHeic) {
    throw new Error("Choose a gift photo in JPEG, PNG, WebP, GIF, AVIF, or HEIC format.");
  }
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    try {
      await image.decode();
    } catch (error) {
      if (!isHeic) throw error;
      const { heicTo } = await import("./vendor/heic-to-1.6.7/heic-to.js");
      const bitmap = await heicTo({ blob: file, type: "bitmap" });
      try {
        return await resizedJpeg(bitmap);
      } finally {
        bitmap.close();
      }
    }
    return await resizedJpeg(image);
  } catch {
    throw new Error("This browser could not open that photo. Export it as JPEG and try again.");
  } finally {
    URL.revokeObjectURL(source);
  }
}
