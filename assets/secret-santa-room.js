const mantleOrigin = "https://mantledb.sh";
const mantleApi = `${mantleOrigin}/v2`;
const aliasApi = "https://is.gd/";
const roomLifetime = 24 * 60 * 60 * 1000;
const maxPresents = 60;
const drawMethods = new Set(["circle", "shuffle", "swap"]);
const roomAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const roomCodePattern = /^[A-Z0-9]{12}$/;
const photoExtensions = "jpe?g|png|webp|gif|avif";
export const photoUrlPattern = new RegExp(`^https://litter\\.catbox\\.moe/[a-z0-9]{6,16}\\.(?:${photoExtensions})$`, "i");
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function randomBytes(length) {
  return crypto.getRandomValues(new Uint8Array(length));
}

function toBase64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64(text) {
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), char => char.charCodeAt(0));
}

export function randomId() {
  return Array.from(randomBytes(16), byte => byte.toString(16).padStart(2, "0")).join("");
}

function newAdminPin() {
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= 4_294_000_000);
  return String(sample[0] % 1_000_000).padStart(6, "0");
}

function newRoomCode() {
  return Array.from(randomBytes(12), byte => roomAlphabet[byte % roomAlphabet.length]).join("");
}

function roomError(message, status) {
  return Object.assign(new Error(message), { status });
}

async function digest(value) {
  const buffer = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, "0")).join("");
}

function roomAddress(value) {
  const namespace = typeof value === "string" &&
    /^https:\/\/mantledb\.sh\/v2\/(ss-[a-f0-9]{32})\/room$/.exec(value)?.[1];
  if (!namespace) {
    throw new Error("The room lookup returned an invalid address.");
  }
  return { namespace, url: value };
}

async function aliasFor(code) {
  return (await digest(`secret-santa:lookup:${code}`)).slice(0, 24);
}

async function queryAlias(endpoint, fields) {
  const url = new URL(endpoint, aliasApi);
  url.search = new URLSearchParams({ format: "json", ...fields });
  let response;
  let data;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(12000), referrerPolicy: "no-referrer" });
    data = await response.json();
  } catch {
    throw new Error("Could not reach the room code lookup. Please try again.");
  }
  if (data.errorcode === 3 || response.status === 429) {
    throw new Error("The room code lookup is busy. Wait a minute and try again.");
  }
  return data;
}

async function lookupRoom(code) {
  const shorturl = await aliasFor(code);
  const data = await queryAlias("forward.php", { shorturl });
  if (data.errorcode === 1 || data.errorcode === 2) return null;
  return roomAddress(data.url);
}

async function registerRoomCode(draft, url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const shorturl = await aliasFor(draft.code);
    const data = await queryAlias("create.php", { url, shorturl });
    if (data.shorturl === `${aliasApi}${shorturl}`) return;
    if (data.errorcode !== 2) throw new Error("Could not register the room code. Please try again.");
    const existing = await queryAlias("forward.php", { shorturl });
    if (existing.url === url) return;
    draft.code = newRoomCode();
  }
  throw new Error("Could not register a unique room code. Please try again.");
}

async function adminHash(access, code) {
  const normalized = code.normalize("NFKC").trim();
  if (!/^\d{6}$/.test(normalized)) throw new Error("Enter the six-digit admin code.");
  const key = await crypto.subtle.importKey("raw", encoder.encode(normalized), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", iterations: 210_000, salt: encoder.encode(`${access.code}:admin`),
  }, key, 256);
  return toBase64(new Uint8Array(bits));
}

function keyphraseHash(access, keyphrase) {
  const phrase = keyphrase.normalize("NFKC").trim().toLowerCase();
  if (!phrase || phrase.length > 120) throw new Error("Enter a keyphrase of up to 120 characters.");
  return digest(`${access.code}:gift:${phrase}`);
}

async function shortRoomAccess(code, address) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(`secret-santa:room-key:${code}`));
  const key = await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
  return { code, ...address, key };
}

async function accessFor(value) {
  const code = value.normalize("NFKC").trim().toUpperCase();
  if (!roomCodePattern.test(code)) throw new Error("Enter the 12 letters and numbers shared by your host.");
  const address = await lookupRoom(code);
  if (!address) throw roomError("That room could not be found or has expired.", 404);
  return shortRoomAccess(code, address);
}

function retryAfter(response) {
  const header = response.headers.get("Retry-After");
  if (!header) return 60000;
  const seconds = Number(header);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(delay) ? Math.max(1000, delay) : 60000;
}

async function mantleRequest(url, method, { writeKey, body } = {}) {
  const headers = {};
  if (writeKey) headers["X-Mantle-Key"] = writeKey;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new Error("Could not reach room storage. Please try again.");
  }
  if (response.status === 429) {
    const error = roomError("Room storage is busy. Wait a moment and try again.", 429);
    error.retryAfter = retryAfter(response);
    throw error;
  }
  return response;
}

async function claimRoomNamespace(draft) {
  const claim = await mantleRequest(`${mantleApi}/claim/${draft.namespace}`, "GET");
  if (claim.status === 409) {
    draft.namespace = `ss-${randomId()}`;
    throw new Error("Could not create room storage. Please try again.");
  }
  const data = claim.ok ? await claim.json().catch(() => null) : null;
  if (typeof data?.key !== "string" || !data.key) {
    throw new Error("Could not create room storage. Please try again.");
  }
  return data.key;
}

async function deleteRoomData(access, writeKey) {
  const response = await mantleRequest(access.url, "DELETE", { writeKey });
  if (!response.ok && response.status !== 404 && response.status !== 410) {
    throw new Error("Could not delete the room. Please try again.");
  }
}

async function rejectExpiredRoom(access, state) {
  if (state.expiresAt > Date.now()) return;
  await deleteRoomData(access, state.writeKey).catch(() => {});
  throw roomError("That room has expired.", 404);
}

async function saveRoom(access, state) {
  await rejectExpiredRoom(access, state);
  const iv = randomBytes(12);
  const bytes = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(access.url) },
    access.key, encoder.encode(JSON.stringify(state)));
  const response = await mantleRequest(access.url, "POST", {
    writeKey: state.writeKey,
    body: { iv: toBase64(iv), data: toBase64(new Uint8Array(bytes)) },
  });
  if (!response.ok) throw new Error("Could not save the room. Please try again.");
}

export function newRoom() {
  const createdAt = Date.now();
  return {
    adminCode: newAdminPin(),
    code: newRoomCode(),
    namespace: `ss-${randomId()}`,
    createdAt,
    expiresAt: createdAt + roomLifetime,
  };
}

async function saveDraft(draft, address) {
  const access = await shortRoomAccess(draft.code, address);
  const state = {
    writeKey: draft.writeKey,
    admin: await adminHash(access, draft.adminCode),
    createdAt: draft.createdAt,
    expiresAt: draft.expiresAt,
    present_ready: false,
    presents: [],
  };
  if (draft.savedCode !== draft.code) {
    await saveRoom(access, state);
    draft.savedCode = draft.code;
  }
  return { access, state };
}

export async function createRoom(draft) {
  draft.writeKey ??= await claimRoomNamespace(draft);
  const address = roomAddress(`${mantleApi}/${draft.namespace}/room`);
  const session = await saveDraft(draft, address);
  if (!draft.visible) {
    const response = await mantleRequest(`${mantleApi}/visibility/${draft.namespace}/room`, "PUT", {
      writeKey: draft.writeKey,
      body: { public_read: true },
    });
    if (!response.ok) throw new Error("Could not make the room available. Please try again.");
    draft.visible = true;
  }
  if (!draft.registered) {
    await registerRoomCode(draft, address.url);
    draft.registered = true;
  }
  return draft.code === session.access.code ? session : saveDraft(draft, address);
}

export async function readRoom(access, knownState) {
  if (knownState) await rejectExpiredRoom(access, knownState);
  const response = await mantleRequest(access.url, "GET");
  if ([401, 403, 404, 410].includes(response.status)) {
    throw roomError("That room could not be found or has expired.", 404);
  }
  if (!response.ok) throw new Error("Could not read the room. Please try again.");

  let state;
  try {
    const snapshot = await response.json();
    const iv = fromBase64(snapshot.iv);
    const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(access.url) },
      access.key, fromBase64(snapshot.data));
    state = JSON.parse(decoder.decode(bytes));
  } catch {
    throw new Error("That room code could not open the room. Copy the full code from your host.");
  }
  if (!Number.isSafeInteger(state?.createdAt) || state.expiresAt !== state.createdAt + roomLifetime ||
      typeof state.present_ready !== "boolean" || typeof state.admin !== "string" ||
      typeof state.writeKey !== "string" || !state.writeKey ||
      (state.draw_method !== undefined && !drawMethods.has(state.draw_method)) ||
      !Array.isArray(state.presents) || state.presents.length > maxPresents ||
      !state.presents.every((gift, index) => gift?.index === index && typeof gift.keyphrase === "string" &&
        typeof gift.litterbox_image_url === "string" && photoUrlPattern.test(gift.litterbox_image_url))) {
    throw new Error("The room file is invalid.");
  }
  await rejectExpiredRoom(access, state);
  return state;
}

export async function joinRoom(code) {
  const access = await accessFor(code);
  return { access, state: await readRoom(access) };
}

export async function submitPresent(access, keyphrase, imageUrl) {
  const hash = await keyphraseHash(access, keyphrase);
  const state = await readRoom(access);
  if (state.present_ready) throw new Error("Submissions are closed. The vault is unlocked.");
  const previous = state.presents.find(gift => gift.keyphrase === hash);
  if (previous?.litterbox_image_url === imageUrl) return state;
  if (previous) throw new Error("That keyphrase is already in use. Choose a different one.");
  if (state.presents.length >= maxPresents) throw new Error("This room has reached its gift limit.");
  if (!photoUrlPattern.test(imageUrl)) throw new Error("Choose a valid Litterbox photo.");
  if (state.presents.some(gift => gift.litterbox_image_url === imageUrl)) {
    throw new Error("Litterbox returned the same photo link as another gift. Choose a different photo.");
  }
  state.presents.push({ index: state.presents.length, keyphrase: hash, litterbox_image_url: imageUrl });
  await saveRoom(access, state);
  return state;
}

async function readRoomAsAdmin(access, adminCode) {
  const state = await readRoom(access);
  const hash = await adminHash(access, adminCode);
  if (hash !== state.admin) throw new Error("That admin code is incorrect.");
  return state;
}

export async function unlockRoom(access, adminCode, method = "circle") {
  const state = await readRoomAsAdmin(access, adminCode);
  if (state.presents.length < 2) throw new Error("At least two gifts are needed to unlock the vault.");
  if (!state.present_ready) {
    if (!drawMethods.has(method)) throw new Error("Choose a draw method.");
    state.draw_method = method;
    state.present_ready = true;
    await saveRoom(access, state);
  }
  return state;
}

export async function completeRoom(access, adminCode) {
  const state = await readRoomAsAdmin(access, adminCode);
  if (!state.present_ready) throw new Error("Unlock the vault before ending the room.");
  await deleteRoomData(access, state.writeKey);
}

async function rankedIndexes(count, seed) {
  const ranked = await Promise.all(Array.from({ length: count }, async (_, index) => ({
    index,
    rank: await digest(`${seed}:${index}`),
  })));
  ranked.sort((a, b) => a.rank === b.rank ? a.index - b.index : (a.rank < b.rank ? -1 : 1));
  return ranked.map(({ index }) => index);
}

async function assignedIndex(count, seed, ownIndex, method) {
  if (method === "shuffle") {
    // Use the first seeded permutation with no self-matches.
    for (let attempt = 0; attempt < 32; attempt++) {
      const order = await rankedIndexes(count, `${seed}:shuffle:${attempt}`);
      if (order.every((index, position) => index !== position)) return order[ownIndex];
    }
  }

  const order = await rankedIndexes(count, method === "circle" ? seed : `${seed}:${method}`);
  const position = order.indexOf(ownIndex);
  if (method === "swap") {
    const trioStart = count - 3;
    // With an odd number, the final three players form a circle and the others swap in pairs.
    if (count % 2 && position >= trioStart) {
      return order[trioStart + (position - trioStart + 1) % 3];
    }
    const partner = position % 2 ? position - 1 : position + 1;
    return order[partner];
  }
  return order[(position + 1) % count];
}

export async function drawPresent(access, keyphrase) {
  const hash = await keyphraseHash(access, keyphrase);
  const state = await readRoom(access);
  if (!state.present_ready || state.presents.length < 2) throw new Error("The host has not unlocked the vault yet.");
  const own = state.presents.find(gift => gift.keyphrase === hash);
  if (!own) throw new Error("That keyphrase did not match a gift in this room.");
  const count = state.presents.length;
  const assigned = await assignedIndex(count, `${access.code}:draw:${count}`, own.index, state.draw_method ?? "circle");
  await rejectExpiredRoom(access, state);
  return state.presents[assigned].litterbox_image_url;
}
