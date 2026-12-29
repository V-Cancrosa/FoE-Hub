import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveApi } from "../scripts/system-api.mjs";

const api = {
  ATTRS: { end: "Endurance" }, skinOf: () => "rulebook", skinPaint: id => ({ base: id, vars: {}, tag: null }),
  taintState: () => ({ pos: 0, alicorn: 0 }), hitTableFor: () => "earth", tableLocations: () => ["head"]
};

test("v1 needs no imports, a partial API falls back to the four original files", async () => {
  const calls = [];
  const load = name => { calls.push(name); return api; };
  assert.equal(await resolveApi(api, load), api);
  assert.deepEqual(calls, []);
  assert.deepEqual(await resolveApi({ ATTRS: {} }, load), api);
  assert.deepEqual(calls, ["data", "skins", "taint", "combat"]);
  await assert.rejects(resolveApi(undefined, () => ({})), /Missing foe-rpg/);
});

function pc(id) {
  return {
    id, type: "character", items: [], flags: { private: true },
    system: {
      level: 1, resources: { sats: {}, luck: {}, strain: {}, rads: {} },
      attributes: { end: { total: 5, tn: 50 } }, locations: { head: { wounds: 0, dtTotal: 2 } }, skills: {}
    }
  };
}

// A separate Node test process. Drive the real ready hook, timers and fetch offline.
async function start(t, { gm = true, old = false, missing = false } = {}) {
  const hooks = {}, timers = new Map(), posts = [], warnings = [];
  const actor = pc("a"), other = pc("b");
  const docs = new Map([["a", actor], ["b", other]]);
  const settings = { hubUrl: "https://hub.invalid", migrated: true, hubToken: "", hubPresenceKey: "" };
  const globals = {
    game: {
      settings: { settings: new Set(old ? ["foe-rpg.hubUrl"] : []), get: (_, k) => settings[k] },
      actors: { get: id => docs.get(id), filter: f => [...docs.values()].filter(f) },
      users: { activeGM: { isSelf: gm } }, user: { isGM: gm }, i18n: { localize: k => k, format: k => k },
      foe: missing ? {} : { api: { v1: api } }
    },
    document: { createElement: () => ({ textContent: "" }) },
    localStorage: { getItem: () => null },
    Hooks: { on: (k, fn) => { hooks[k] = fn; }, once: (k, fn) => { hooks[k] = fn; } },
    ui: { notifications: { warn: k => warnings.push(k) } },
    setTimeout: (fn, delay) => { timers.set(fn, delay); return fn; }, clearTimeout: fn => timers.delete(fn),
    setInterval: () => {}, fetch: async (url, opts) => {
      posts.push({ url, ...JSON.parse(opts.body) });
      return { ok: settings.result !== 403, status: settings.result ?? 200 };
    }
  };
  const saved = new Map(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  t.after(() => { for (const [k, d] of saved) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; });
  Object.assign(globalThis, globals);
  t.mock.method(console, "warn", () => {});
  await import(`../scripts/foe-hub.mjs?test=${encodeURIComponent(t.name)}`);
  await hooks.ready();
  settings.hubToken = "synthetic";
  async function flush() {
    const tasks = [...timers].filter(([fn]) => fn.name === "flush");
    assert.equal(tasks.length, 1);
    const [[fn, delay]] = tasks;
    assert.equal(delay, 3000);
    timers.delete(fn);
    await fn();
  }
  return { hooks, actor, other, posts, settings, warnings, flush, timers };
}

for (const [scenario, opts] of [["player", { gm: false }], ["built-in sync", { old: true }], ["missing API", { missing: true }]]) {
  test(`${scenario} does not install sheet hooks`, async t => {
    const { hooks, warnings, posts } = await start(t, opts);
    assert.equal(hooks.updateActor, undefined);
    assert.deepEqual(posts, []);
    if (opts.missing) {
      assert.deepEqual(warnings, ["FOEHUB.NoSheetApi"]);
      assert.ok(hooks.userConnected);
    }
  });
}

test("only the current active GM sends character updates, including embedded item changes", async t => {
  const { actor, hooks, posts, flush } = await start(t);
  hooks.updateActor(actor);
  game.users.activeGM.isSelf = false;
  await flush();
  assert.equal(posts.length, 0);
  game.users.activeGM.isSelf = true;
  hooks.updateActor({ id: "b", type: "npc" });
  hooks.updateItem({ type: "gear", parent: actor });
  hooks.updateActor(actor);
  await flush();
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].characters.map(c => c.id), ["a"]);
  assert.ok(!("flags" in posts[0].characters[0]));
  assert.equal(posts[0].characters[0].locations.head.dt, 2);
});

test("a failed batch retains IDs until the next change, then rebuilds current snapshots", async t => {
  const { actor, other, hooks, settings, warnings, posts, flush } = await start(t);
  settings.result = 403;
  hooks.updateActor(actor);
  await flush();
  assert.deepEqual(warnings, ["FOEHUB.SyncFailed"]);
  actor.system.level = 2;
  settings.result = 200;
  hooks.updateActor(other);
  await flush();
  assert.deepEqual(posts[1].characters.map(c => [c.id, c.level]), [["a", 2], ["b", 1]]);
  hooks.updateActor(other);
  await flush();
  assert.deepEqual(posts[2].characters.map(c => c.id), ["b"]);
});

test("no active GM means no send, even if the previous reporter is still a GM", async t => {
  const { actor, hooks, posts, timers, flush } = await start(t);
  hooks.updateActor(actor);
  game.users.activeGM = null;
  await flush();
  assert.equal(posts.length, 0);
  hooks.updateActor(actor);
  assert.equal([...timers.keys()].some(fn => fn.name === "flush"), false);
});

test("a slow request cannot finish after a newer sheet from the same client", async t => {
  const { actor, other, hooks, posts, flush } = await start(t);
  const post = globalThis.fetch;
  let resume;
  const gate = new Promise(resolve => { resume = resolve; });
  globalThis.fetch = async (...args) => {
    const res = await post(...args);
    if (posts.length === 1) await gate;
    return res;
  };
  hooks.updateActor(actor);
  const first = flush();
  assert.equal(posts.length, 1);
  actor.system.level = 2;
  hooks.updateActor(actor);
  hooks.updateActor(other);
  await flush();
  assert.equal(posts.length, 1);
  actor.system.level = 3;
  resume();
  await first;
  assert.equal(posts.length, 2);
  assert.deepEqual(posts.map(p => p.characters.map(c => [c.id, c.level])), [[["a", 1]], [["a", 3], ["b", 1]]]);
});

test("a GM handover while sending cancels a waiting batch", async t => {
  const { actor, hooks, posts, flush } = await start(t);
  const post = globalThis.fetch;
  let finish;
  globalThis.fetch = async (...args) => {
    const result = post(...args);
    if (posts.length === 1) await new Promise(resolve => { finish = resolve; });
    return result;
  };
  hooks.updateActor(actor);
  const first = flush();
  hooks.updateActor(actor);
  await flush();
  game.users.activeGM.isSelf = false;
  finish();
  await first;
  assert.equal(posts.length, 1);
});

test("an offline failure retains IDs without scheduling an automatic retry", async t => {
  const { actor, other, hooks, posts, timers, flush } = await start(t);
  const post = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("Offline"); };
  hooks.updateActor(actor);
  await flush();
  assert.equal([...timers.keys()].some(fn => fn.name === "flush"), false);
  globalThis.fetch = post;
  hooks.updateActor(other);
  await flush();
  assert.deepEqual(posts[0].characters.map(c => c.id), ["a", "b"]);
});
