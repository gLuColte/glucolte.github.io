import {
  completeRoom, createRoom, drawPresent, joinRoom, newRoom, photoUrlPattern, randomId, readRoom, submitPresent, unlockRoom,
} from "./secret-santa-room.js";
import { translate } from "./secret-santa-i18n.js";

const $ = id => document.getElementById(id);
const languagePicker = $("santa-language");
const t = text => translate(languagePicker.value, text);
const localizedFields = Array.from(document.querySelectorAll("[data-i18n]")).flatMap(element =>
  (element.dataset.i18n || "text").split(" ").map(target => ({
    element, target, source: target === "text" ? element.textContent : element.getAttribute(target),
  })),
);
const lobby = $("lobby");
const createdPanel = $("created-room");
const roomPanel = $("room");
const createButton = $("create-room");
const joinButton = $("show-join");
const submitButton = $("show-submit");
const drawButton = $("get-present");
const adminButton = $("show-admin");
const joinForm = $("join-form");
const submitForm = $("submit-form");
const giftInput = $("gift-image");
const drawForm = $("draw-form");
const adminForm = $("admin-form");
const unlockButton = $("unlock-vault");
const endRoomButton = $("end-room");
const result = $("gift-result");
const photo = $("gift-photo");
const wrapping = $("gift-wrapping");
const unwrappingMessage = $("unwrapping-message");
const notice = $("santa-message");
const copyStatus = $("copy-status");
const languageKey = "secret-santa-language";

const uploadEndpoint = "https://litterbox.catbox.moe/resources/internals/api.php";
const maxImageSize = 10 * 1024 * 1024;
const imageFormats = new Map([
  ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["png", "image/png"],
  ["webp", "image/webp"], ["gif", "image/gif"], ["avif", "image/avif"],
]);

let room;
let createdRoom;
let busy = false;
let pendingRoom;
let pendingGift;
let panel;
let pollingRoom;
let nextRoomCheck = 0;
let noticeText = "";
let noticeLoading = false;
let copyStatusText = "";

function notify(message = "", loading = false) {
  noticeText = message;
  noticeLoading = loading;
  notice.hidden = !message;
  notice.classList.toggle("santa-message-loading", loading);
  $("message-motion").hidden = !loading;
  $("message-text").textContent = t(message);
}

function notifyCopy(message = "") {
  copyStatusText = message;
  copyStatus.hidden = !message;
  copyStatus.textContent = t(message);
}

function applyLanguage() {
  document.documentElement.lang = languagePicker.value;
  document.title = t("Secret Santa");
  for (const { element, target, source } of localizedFields) {
    if (target === "text") element.textContent = t(source);
    else element.setAttribute(target, t(source));
  }
  render();
  notify(noticeText, noticeLoading);
  notifyCopy(copyStatusText);
  const fallback = $("invite-fallback");
  if (createdRoom && !fallback.hidden) fallback.value = roomInvite(createdRoom.code);
}

async function uploadPhoto(file, filename) {
  const form = new FormData();
  form.set("reqtype", "fileupload");
  form.set("time", "24h");
  form.set("fileToUpload", file, filename);
  let response;
  try {
    response = await fetch(uploadEndpoint, { method: "POST", body: form, signal: AbortSignal.timeout(45000) });
  } catch {
    throw new Error("Could not reach Litterbox. Please try uploading again.");
  }
  const url = (await response.text()).trim();
  if (!response.ok || !photoUrlPattern.test(url)) throw new Error("Litterbox did not accept the upload. Please try again.");
  return url;
}

async function resizedJpeg(image) {
  const width = image.naturalWidth ?? image.width;
  const height = image.naturalHeight ?? image.height;
  const scale = Math.min(1, 2400 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const photoFile = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .88));
  if (!photoFile) throw new Error("Photo encoding failed.");
  return { photoFile, extension: "jpg" };
}

async function prepareImage(file) {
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

function render() {
  lobby.hidden = Boolean(room || createdRoom);
  createdPanel.hidden = !createdRoom;
  roomPanel.hidden = !room;
  createButton.disabled = busy;
  joinButton.disabled = busy;
  joinForm.querySelector("button").disabled = busy;
  $("created-room-code").textContent = createdRoom?.code ?? "";
  $("created-admin-code").textContent = createdRoom?.adminCode ?? "";
  if (!room) return;

  const { access, state } = room;
  $("room-code").textContent = access.code;
  const count = t(state.presents.length === 1 ? "{count} gift submitted." : "{count} gifts submitted.")
    .replace("{count}", state.presents.length.toLocaleString(languagePicker.value));
  const status = t(state.present_ready ? "The vault is unlocked." : "Please wait for the host to unlock the vault.");
  $("room-status").textContent = `${count} ${status}`;

  if (state.present_ready && panel === "submit") panel = undefined;
  $("room-status").hidden = panel === "admin";
  $("room-actions").hidden = panel === "admin";
  submitButton.disabled = busy || state.present_ready;
  drawButton.disabled = busy || !state.present_ready;
  adminButton.disabled = busy;
  $("leave-room").disabled = busy;
  submitForm.querySelector("button").disabled = busy;
  giftInput.disabled = busy;
  drawForm.querySelector("button").disabled = busy;
  unlockButton.hidden = state.present_ready;
  unlockButton.disabled = busy || state.present_ready;
  endRoomButton.hidden = !state.present_ready;
  endRoomButton.disabled = busy || !state.present_ready;
  $("draw-methods").disabled = busy || state.present_ready;
  if (state.present_ready) adminForm.elements.drawMethod.value = state.draw_method ?? "circle";
  submitForm.hidden = panel !== "submit";
  drawForm.hidden = panel !== "draw";
  adminForm.hidden = panel !== "admin";
  submitButton.setAttribute("aria-expanded", String(!submitForm.hidden));
  drawButton.setAttribute("aria-expanded", String(!drawForm.hidden));
  adminButton.setAttribute("aria-expanded", String(!adminForm.hidden));
}

function updateRoom(state) {
  room = { ...room, state };
  render();
}

function openRoom(session) {
  room = session;
  nextRoomCheck = 0;
  $("admin-code").value = "";
  render();
  roomPanel.focus();
}

function clearPresent() {
  result.hidden = true;
  result.classList.remove("santa-unwrapped");
  unwrappingMessage.hidden = true;
  photo.removeAttribute("src");
}

async function decodePresentPhoto(imageUrl, useCors = false) {
  photo.removeAttribute("src");
  if (useCors) photo.crossOrigin = "anonymous";
  else photo.removeAttribute("crossorigin");
  photo.src = imageUrl;

  let timeout;
  try {
    await Promise.race([
      photo.decode(),
      new Promise((_, reject) => { timeout = setTimeout(reject, 10000); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function unwrapPresent(imageUrl) {
  result.hidden = false;
  unwrappingMessage.hidden = false;
  notify();
  result.scrollIntoView({ block: "nearest" });
  try {
    await decodePresentPhoto(imageUrl).catch(() => decodePresentPhoto(imageUrl, true));
  } catch {
    clearPresent();
    throw new Error("The gift photo could not load. Try again.");
  }

  result.classList.add("santa-unwrapped");
  const animations = wrapping.getAnimations({ subtree: true });
  await Promise.allSettled(animations.map(animation => animation.finished));
  unwrappingMessage.hidden = true;
  photo.focus();
}

function returnToLobby() {
  room = undefined;
  createdRoom = undefined;
  panel = undefined;
  pendingGift = undefined;
  submitForm.reset();
  updateSelectedPhoto();
  drawForm.reset();
  adminForm.reset();
  joinForm.reset();
  joinForm.hidden = true;
  joinButton.setAttribute("aria-expanded", "false");
  const fallback = $("invite-fallback");
  fallback.hidden = true;
  fallback.value = "";
  clearPresent();
  notify();
  notifyCopy();
  render();
  (busy ? lobby : createButton).focus();
}

async function perform(message, action) {
  if (busy) return;
  busy = true;
  notify(message, true);
  render();
  notice.scrollIntoView({ block: "nearest" });
  try {
    await action();
  } catch (error) {
    if (room && error.status === 404) returnToLobby();
    if (room && error.status === 429) nextRoomCheck = Date.now() + error.retryAfter;
    notify(error.message);
  } finally {
    busy = false;
    if (noticeLoading) notify();
    render();
  }
}

createButton.addEventListener("click", () => perform("Sending the reindeer to set up your room (about 30 seconds)…", async () => {
  if (!pendingRoom || pendingRoom.expiresAt <= Date.now()) pendingRoom = newRoom();
  const session = await createRoom(pendingRoom);
  createdRoom = { code: session.access.code, adminCode: pendingRoom.adminCode };
  pendingRoom = undefined;
  render();
  createdPanel.focus();
  notify();
}));

joinButton.addEventListener("click", () => {
  joinForm.hidden = !joinForm.hidden;
  joinButton.setAttribute("aria-expanded", String(!joinForm.hidden));
  if (!joinForm.hidden) $("join-code").focus();
  notify();
});

joinForm.addEventListener("submit", event => {
  event.preventDefault();
  perform("Finding your Christmas island (about 15 seconds)…", async () => {
    openRoom(await joinRoom($("join-code").value));
    notify();
  });
});

function togglePanel(name, input) {
  panel = panel === name ? undefined : name;
  notify();
  render();
  if (panel === name) $(input).focus();
}

submitButton.addEventListener("click", () => togglePanel("submit", "keyphrase"));
drawButton.addEventListener("click", () => {
  clearPresent();
  togglePanel("draw", "draw-keyphrase");
});
adminButton.addEventListener("click", () => {
  clearPresent();
  togglePanel("admin", "admin-code");
});
$("leave-room").addEventListener("click", returnToLobby);
$("leave-created").addEventListener("click", returnToLobby);

async function copyCreatedDetails(text, confirmation, fallbackMessage, selectFallback) {
  const current = createdRoom;
  try {
    await navigator.clipboard.writeText(text);
    if (createdRoom === current) notifyCopy(confirmation);
  } catch {
    if (createdRoom !== current) return;
    selectFallback();
    notifyCopy(fallbackMessage);
  }
}

function roomInvite(code) {
  const gameUrl = new URL(location.pathname, location.origin);
  return `🎄 ${t("Secret Santa Room")}\n${gameUrl.href}\n${t("Room Code: {code}").replace("{code}", code)}`;
}

$("copy-room").addEventListener("click", () => {
  if (!createdRoom) return;
  const invite = roomInvite(createdRoom.code);
  const fallback = $("invite-fallback");
  fallback.hidden = true;
  copyCreatedDetails(invite, "Room invite copied!", "Copy the selected room invite.", () => {
    fallback.value = invite;
    fallback.hidden = false;
    fallback.focus();
    fallback.select();
  });
});

$("copy-admin").addEventListener("click", () => {
  if (!createdRoom) return;
  copyCreatedDetails(createdRoom.adminCode, "Admin code copied!", "Copy the selected admin code.", () => {
    const range = document.createRange();
    range.selectNodeContents($("created-admin-code"));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  });
});

function updateSelectedPhoto() {
  const filename = giftInput.files[0]?.name ?? "";
  const selected = $("selected-photo");
  selected.textContent = filename;
  selected.hidden = !filename;
}

giftInput.addEventListener("change", updateSelectedPhoto);

submitForm.addEventListener("submit", event => {
  event.preventDefault();
  perform("Sending your gift with the reindeer (about 30 seconds)…", async () => {
    if (!room || room.state.present_ready) return;
    const keyphrase = $("keyphrase").value.trim();
    if (!keyphrase) throw new Error("Enter a short gift keyphrase.");
    const file = giftInput.files[0];
    if (!pendingGift || pendingGift.file !== file) {
      const { photoFile, extension } = await prepareImage(file);
      const imageUrl = await uploadPhoto(photoFile, `${room.access.namespace}_${randomId()}.${extension}`);
      pendingGift = { file, imageUrl };
    }
    await submitPresent(room.access, keyphrase, pendingGift.imageUrl);
    returnToLobby();
    notify("You have successfully put the present under the tree");
  });
});

adminForm.addEventListener("submit", event => {
  event.preventDefault();
  if (event.submitter === endRoomButton) {
    if (!window.confirm(t("End this room and delete its settings? Players will lose access to the draw."))) return;
    perform("Ending the room…", async () => {
      await completeRoom(room.access, $("admin-code").value);
      returnToLobby();
      notify("The room has ended.");
    });
    return;
  }
  perform("Unlocking the vault", async () => {
    await unlockRoom(room.access, $("admin-code").value, adminForm.elements.drawMethod.value);
    returnToLobby();
    notify("The vault is unlocked.");
  });
});

drawForm.addEventListener("submit", event => {
  event.preventDefault();
  perform("Checking Santa’s list…", async () => {
    const keyphrase = $("draw-keyphrase").value.trim();
    const imageUrl = await drawPresent(room.access, keyphrase);
    panel = undefined;
    render();
    try {
      await unwrapPresent(imageUrl);
      drawForm.reset();
    } catch (error) {
      panel = "draw";
      throw error;
    }
  });
});

async function refreshRoom() {
  if (!room || busy || document.hidden || pollingRoom === room.access) return;
  const current = room;
  if (current.state.expiresAt > Date.now() && Date.now() < nextRoomCheck) return;
  pollingRoom = current.access;
  try {
    const state = await readRoom(current.access, current.state);
    if (current === room && !busy) {
      nextRoomCheck = state.present_ready ? Date.now() + 60000 : 0;
      updateRoom(state);
    }
  } catch (error) {
    if (current === room && !busy) {
      if (error.status === 404) {
        returnToLobby();
        notify(error.message);
      } else if (error.status === 429) {
        nextRoomCheck = Date.now() + error.retryAfter;
      }
    }
  } finally {
    if (pollingRoom === current.access) pollingRoom = undefined;
  }
}

setInterval(refreshRoom, 12000);
document.addEventListener("visibilitychange", refreshRoom);

try {
  const savedLanguage = localStorage.getItem(languageKey);
  if ([...languagePicker.options].some(option => option.value === savedLanguage)) languagePicker.value = savedLanguage;
} catch {
  // Language selection still works when browser storage is unavailable.
}

languagePicker.addEventListener("change", () => {
  try {
    localStorage.setItem(languageKey, languagePicker.value);
  } catch {
    // The selected language applies for the current visit.
  }
  applyLanguage();
});
applyLanguage();
