/**
 * FoE-Hub — pure helpers (no Foundry): the hub address, the presence key and reading settings saved by the
 * Fallout: Equestria system before the sync moved into this module.
 */

/** Hub address without trailing slashes; "" when unset. */
export const hubBase = url => String(url ?? "").trim().replace(/\/+$/, "");

/**
 * Presence key: HMAC-SHA256(sync key, "obecnosc") in hex. It lets any browser report who is online without
 * revealing the sync key. The hub computes the same value.
 */
export async function presenceKeyFrom(token, subtle = globalThis.crypto.subtle) {
  const enc = new TextEncoder();
  const key = await subtle.importKey("raw", enc.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await subtle.sign("HMAC", key, enc.encode("obecnosc"));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/** A stored setting value (Foundry keeps them as JSON text) → string; "" when missing or unreadable. */
export function storedString(raw) {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") return String(raw);
  try {
    const v = JSON.parse(raw);
    return typeof v === "string" ? v : "";
  } catch {
    return raw;
  }
}

/** Keeps only the listed keys of an object. */
export const pick = (obj, keys) => Object.fromEntries(keys.map(k => [k, obj?.[k]]));
