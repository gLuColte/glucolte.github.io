const litterboxEndpoint = "https://litterbox.catbox.moe/resources/internals/api.php";
const aisenseEndpoint = "https://aisenseapi.com/services/v1/storage";
const litterboxPhotoUrl = /^https:\/\/litter\.catbox\.moe\/[a-z0-9]{6,16}\.(?:jpe?g|png|webp|gif|avif)$/i;
const aisensePhotoUrl = /^https:\/\/aisenseapi\.com\/services\/v1\/storage\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const photoLifetime = 24 * 60 * 60 * 1000;
const uploadFailure = "The reindeer couldn’t deliver your present. Please contact Santa Claus.";
const litterboxCooldown = 5 * 60 * 1000;
let litterboxFailures = 0;
let litterboxRetryAt = 0;

const maxImageSize = 10 * 1024 * 1024;
// 30 fallback photos use at most 75 MB of AISense's 80 MB daily allowance per IP.
const maxFallbackSize = 2_500_000;
const imageFormats = new Map([
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"],
  ["webp", "image/webp"], ["gif", "image/gif"], ["avif", "image/avif"],
]);

export function isPhotoUrl(url) {
  return typeof url === "string" && (litterboxPhotoUrl.test(url) || aisensePhotoUrl.test(url));
}

async function uploadToLitterbox(file, filename) {
  const form = new FormData();
  form.set("reqtype", "fileupload");
  form.set("time", "24h");
  form.set("fileToUpload", file, filename);
  const response = await fetch(litterboxEndpoint, {
    method: "POST", body: form, signal: AbortSignal.timeout(45000),
  }).catch(() => null);
  if (!response || response.status === 403 || response.status === 429 || response.status >= 500) return null;
  if (!response.ok) throw new Error(uploadFailure);

  const url = (await response.text().catch(() => "")).trim();
  if (!litterboxPhotoUrl.test(url)) return null;
  return { url, provider: "litterbox", expiresAt: Date.now() + photoLifetime };
}

async function fallbackForm(file, filename) {
  const form = new FormData();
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
  form.set("file", file, filename);
  return form;
}

async function uploadToAisense(file, filename) {
  const form = await fallbackForm(file, filename);
  const response = await fetch(aisenseEndpoint, {
    method: "POST", body: form, signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error(uploadFailure);
  const { storage_url: url, expire_timestamp: expiry } = await response.json();
  if (typeof url !== "string" || !aisensePhotoUrl.test(url)) throw new Error(uploadFailure);
  const expiresAt = Number.isSafeInteger(expiry) && expiry > 0 ? expiry * 1000 : Date.now() + photoLifetime;
  return { url, provider: "aisense", expiresAt };
}

export async function uploadPhoto(file, filename, onFallback) {
  if (Date.now() >= litterboxRetryAt) {
    const upload = await uploadToLitterbox(file, filename);
    if (upload) {
      litterboxFailures = 0;
      return upload;
    }
    litterboxFailures += 1;
    if (litterboxFailures >= 2) litterboxRetryAt = Date.now() + litterboxCooldown;
    onFallback?.();
  }

  try {
    return await uploadToAisense(file, filename);
  } catch {
    throw new Error(uploadFailure);
  }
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
