import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/** Pack versions are 1.0.N, where N must rise with every release so Minecraft replaces the old pack. */
export function packVersion(buildNumber = "0") {
  if (!/^\d+$/.test(buildNumber)) throw new Error(`BUILD_NUMBER must be a whole number, got "${buildNumber}"`);
  return [1, 0, Number(buildNumber)];
}

/** Replaces HoloPrint's random IDs with fixed ones and sets our version. */
export function stampPack(bytes, { headerUuid, moduleUuid }, version) {
  const files = unzipSync(bytes);
  if (!files["manifest.json"]) throw new Error("generated pack has no manifest.json");
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  if (manifest.modules.some((m) => m.type !== "resources")) {
    throw new Error("the Guide pack must contain resources only, or it would disable achievements");
  }
  if (manifest.modules.length !== 1) throw new Error("expected exactly one module in the generated pack");
  Object.assign(manifest.header, { uuid: headerUuid, version });
  Object.assign(manifest.modules[0], { uuid: moduleUuid, version });
  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(files);
}
