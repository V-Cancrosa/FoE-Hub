/**
 * FoE-Hub — sends Fallout: Equestria character sheets to an external player hub (e.g. a team page outside Foundry).
 * Moved out of the Fallout: Equestria system (foe-rpg) into its own module.
 *
 *   - Hub address: world setting "hubUrl". Empty — sync is off.
 *   - Sync key: client setting "hubToken" — stored only in the browser that typed it (the GM). Players never see it,
 *     so they cannot pretend to be Foundry.
 *   - Only the active GM sends (one of several GMs), only characters (type "character"), batched every few seconds.
 *   The hub accepts POST {address}/api/foundry/postacie with "Authorization: Bearer {key}"
 *   and the body { world, characters: [snapshot, …] }.
 *
 * Presence: who is in the world now (the hub shows "on Forge" next to the character). One browser reports — the active
 * GM, or without a GM the active user with the smallest id — every minute and whenever someone joins or leaves.
 * The presence key (world setting "hubPresenceKey", readable by everyone) is HMAC-SHA256(sync key, "obecnosc"),
 * computed by the GM's browser. It only allows reporting presence. The hub accepts
 * POST {address}/api/foundry/obecnosc with { world, users: [{ name, gm, character: { id, name } | null }] }.
 */
import { hubBase, presenceKeyFrom, storedString, pick } from "./core.mjs";
import { resolveApi } from "./system-api.mjs";

let sheetApi;
const M = "foe-hub";
const SYS = "foe-rpg";
const DELAY = 3000;
const PRESENCE_EVERY = 60000;
const pending = new Set();
let timer = null;
let sending = false;
let waiting = false;
let warned = false;

const L = (key, data) => (data ? game.i18n.format(`FOEHUB.${key}`, data) : game.i18n.localize(`FOEHUB.${key}`));
const get = key => game.settings.get(M, key);

Hooks.once("init", () => {
  game.settings.register(M, "hubUrl", {
    name: "FOEHUB.Settings.Url.Name", hint: "FOEHUB.Settings.Url.Hint",
    scope: "world", config: true, type: String, default: ""
  });
  game.settings.register(M, "hubToken", {
    name: "FOEHUB.Settings.Token.Name", hint: "FOEHUB.Settings.Token.Hint",
    scope: "client", config: true, type: String, default: ""
  });
  game.settings.register(M, "hubPresenceKey", { scope: "world", config: false, type: String, default: "" });
  game.settings.register(M, "migrated", { scope: "world", config: false, type: Boolean, default: false });
});

Hooks.once("ready", async () => {
  // an older system still syncs by itself — don't send everything twice
  if (game.settings.settings.has(`${SYS}.hubUrl`)) {
    console.warn(`${M} | the Fallout: Equestria system still has its own hub sync; update the system — FoE-Hub waits.`);
    if (game.user.isGM) ui.notifications.warn(L("OldSystem"));
    return;
  }
  await migrate();
  startPresence();
  if (!game.user.isGM) return;
  try {
    sheetApi = await resolveApi(game.foe?.api?.v1);
  } catch {
    ui.notifications.warn(L("NoSheetApi"));
    return;
  }
  const actorOf = doc => (isPc(doc) ? doc : isPc(doc?.parent) ? doc.parent : null);
  for (const hook of ["createActor", "updateActor", "createItem", "updateItem", "deleteItem", "updateActiveEffect"]) {
    Hooks.on(hook, doc => queue(actorOf(doc)));
  }
  // when the world starts: all characters at once (the hub catches up after the break)
  setTimeout(() => game.actors?.filter(isPc).forEach(queue), 5000);
});

/** Settings saved by the system (foe-rpg.hubUrl, foe-rpg.hubToken) move here once. */
async function migrate() {
  try {
    if (!get("hubToken")) {
      const token = storedString(localStorage.getItem(`${SYS}.hubToken`));
      if (token) await game.settings.set(M, "hubToken", token);
    }
    if (!activeGm() || get("migrated")) return;
    if (!get("hubUrl")) {
      const old = game.settings.storage.get("world")?.getSetting?.(`${SYS}.hubUrl`);
      const url = storedString(old?._source?.value ?? old?.value);
      if (url && activeGm()) {
        await game.settings.set(M, "hubUrl", url);
        ui.notifications.info(L("Migrated"));
      }
    }
    if (activeGm()) await game.settings.set(M, "migrated", true);
  } catch (err) {
    console.warn(`${M} | moving settings from the system failed`, err);
  }
}

const isPc = actor => actor?.type === "character";
const activeGm = () => game.user?.isGM && game.users?.activeGM?.isSelf === true;

function queue(actor) {
  if (!isPc(actor) || !activeGm()) return;
  pending.add(actor.id);
  clearTimeout(timer);
  timer = setTimeout(flush, DELAY);
}

async function flush() {
  timer = null;
  // The active GM can change during the debounce interval or while an earlier request is running.
  if (!activeGm()) { pending.clear(); waiting = false; return; }
  if (sending) { waiting = true; return; }
  sending = true;
  try {
    await sendPending();
  } finally {
    sending = false;
    // Only a new event whose timer has expired can request another batch.
    const due = waiting && timer === null && pending.size > 0;
    waiting = false;
    if (due) await flush();
  }
}

async function sendPending() {
  const base = hubBase(get("hubUrl"));
  const token = String(get("hubToken") ?? "").trim();
  const ids = [...pending];
  pending.clear();
  if (!base || !token || !ids.length) return;
  try {
    const characters = ids.map(id => game.actors.get(id)).filter(isPc).map(snapshot);
    if (!characters.length) return;
    const res = await fetch(`${base}/api/foundry/postacie`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ world: game.world?.id ?? "", characters })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    warned = false;
  } catch (err) {
    // Retain IDs, never old snapshots or tokens. The next update will read current data.
    if (activeGm()) for (const id of ids) pending.add(id);
    console.warn(`${M} | sync failed`, err);
    if (!warned) ui.notifications?.warn(L("SyncFailed", { error: err.message }));
    warned = true;
  }
}

// --- Presence ----------------------------------------------------------------------------------------------------

// one browser reports: the active GM, or without one the active user with the smallest id
const reporter = () => game.users?.activeGM ?? game.users?.filter(u => u.active).sort((a, b) => a.id.localeCompare(b.id))[0];

function startPresence() {
  if (activeGm()) {
    const token = String(get("hubToken") ?? "").trim();
    if (token) presenceKeyFrom(token).then(k => {
      if (activeGm() && k !== get("hubPresenceKey")) return game.settings.set(M, "hubPresenceKey", k);
    }).catch(err => console.warn(`${M} | presence key`, err));
  }
  Hooks.on("userConnected", () => setTimeout(reportPresence, 1000));
  setTimeout(reportPresence, 3000);
  setInterval(reportPresence, PRESENCE_EVERY);
}

async function reportPresence() {
  const base = hubBase(get("hubUrl"));
  const key = String(get("hubPresenceKey") ?? "").trim();
  if (!base || !key || !reporter()?.isSelf) return;
  const users = game.users.filter(u => u.active).map(u => ({
    name: u.name,
    gm: u.isGM,
    character: u.character ? { id: u.character.id, name: u.character.name } : null
  }));
  try {
    await fetch(`${base}/api/foundry/obecnosc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ world: game.world?.id ?? "", users }),
      keepalive: true
    });
  } catch (err) {
    console.debug(`${M} | presence`, err);
  }
}

// --- Character snapshot -----------------------------------------------------------------------------------------

const absolute = path => {
  if (!path) return "";
  try { return new URL(path, window.location.href).href; } catch { return ""; }
};
const plain = html => {
  const div = document.createElement("div");
  div.innerHTML = String(html ?? "");
  return div.textContent.replace(/\n{3,}/g, "\n\n").trim().slice(0, 20000);
};

/** Body locations as on the sheet: from the race's hit table, plus wings and horn when they have wounds or DT. */
function bodyLocations(s, { tableLocations, hitTableFor }) {
  const locs = tableLocations(hitTableFor(s.race)).filter(k => s.locations[k]);
  for (const k of ["wings", "horn"]) if (!locs.includes(k) && (s.locations[k]?.wounds || s.locations[k]?.dt)) locs.push(k);
  return locs;
}

/** A character snapshot: only what the sheet shows (no Foundry user ids). */
export function snapshot(actor) {
  const api = sheetApi ?? game.foe?.api?.v1;
  const { ATTRS, skinOf, skinPaint, taintState } = api;
  const s = actor.system;
  const items = [...actor.items];
  const r = s.resources;
  const skin = skinOf(actor);
  const paint = skinPaint(skin);
  return {
    id: actor.id,
    name: actor.name,
    img: absolute(actor.img),
    skin: paint.base,
    skinId: skin,
    skinVars: paint.vars,
    skinLabel: paint.tag,
    race: s.race, level: s.level, xp: s.xp, karma: s.karma, caps: s.caps,
    cutieMark: absolute(s.cutieMark), cutieMarkText: s.cutieMarkText,
    resources: {
      sats: pick(r.sats, ["value", "max"]),
      luck: pick(r.luck, ["value", "max"]),
      strain: { value: r.strain.value, max: s.strainMax ?? r.strain.max },
      rads: pick(r.rads, ["value", "max"])
    },
    attributes: Object.fromEntries(Object.keys(ATTRS).map(k => [k, { value: s.attributes[k].total, tn: s.attributes[k].tn }])),
    skills: Object.fromEntries(Object.entries(s.skills)
      .filter(([, sk]) => sk.known !== false)
      .map(([k, sk]) => [k, { attr: sk.attr, tag: sk.tag, rank: sk.rank, tn: sk.tn }])),
    locations: Object.fromEntries(bodyLocations(s, api)
      .map(k => [k, s.locations[k]])
      .map(([k, l]) => [k, { wounds: l.wounds, limit: l.limit, status: l.status, dt: l.dtTotal }])),
    derived: {
      carry: s.carry, weight: s.weight, speed: s.speed, sneakSpeed: s.sneakSpeed, dmgPerWound: s.dmgPerWound,
      totalWounds: s.totalWounds, radResist: s.radResistTotal, initMod: s.initMod
    },
    taint: pick(taintState(actor), ["pos", "alicorn"]),
    features: items.filter(i => i.type === "feature").map(i => ({ name: i.name, kind: i.system.kind, active: i.system.active !== false })),
    spells: items.filter(i => i.type === "spell").map(i => ({ name: i.name })),
    weapons: items.filter(i => i.type === "weapon").map(i => ({ name: i.name, qty: i.system.qty ?? 1 })),
    armor: items.filter(i => i.type === "armor").map(i => ({ name: i.name, equipped: !!i.system.equipped, dt: i.system.dt })),
    gear: items.filter(i => i.type === "gear").map(i => ({ name: i.name, qty: i.system.qty ?? 1 })),
    notes: plain(s.notes),
    updated: new Date().toISOString()
  };
}
