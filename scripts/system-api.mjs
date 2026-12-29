/** Resolve after system init. Only older packages need the original four modules. */
export function validApi(api) {
  return !!api?.ATTRS && typeof api.ATTRS === "object" && Object.keys(api.ATTRS).length > 0
    && ["skinOf", "skinPaint", "taintState", "hitTableFor", "tableLocations"].every(k => typeof api[k] === "function");
}

export async function resolveApi(api, load = name => import(`../../../systems/foe-rpg/module/${name}.mjs`)) {
  if (validApi(api)) return api;
  const [data, skins, taint, combat] = await Promise.all(["data", "skins", "taint", "combat"].map(name => load(name)));
  const legacy = {
    ATTRS: data.ATTRS, skinOf: skins.skinOf, skinPaint: skins.skinPaint,
    taintState: taint.taintState, hitTableFor: combat.hitTableFor, tableLocations: combat.tableLocations
  };
  if (!validApi(legacy)) throw new Error("Missing foe-rpg sheet API");
  return legacy;
}
