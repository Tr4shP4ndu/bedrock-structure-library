/** Pack versions are 1.0.N, where N must rise with every release so Minecraft replaces the old pack. */
export function packVersion(buildNumber = "0") {
  if (!/^\d+$/.test(buildNumber)) throw new Error(`BUILD_NUMBER must be a whole number, got "${buildNumber}"`);
  return [1, 0, Number(buildNumber)];
}
