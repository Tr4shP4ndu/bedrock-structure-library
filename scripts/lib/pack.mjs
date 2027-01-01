/**
 * A pack version that is newer than any made earlier, so Minecraft replaces the old pack instead of ignoring the new one.
 * The app counts the same way, in app/WorldKit/Sources/WorldKit/PackVersion.swift. Every part has to stay under 65,536.
 */
export function packVersion(date = new Date()) {
  const seconds = Math.max(0, Math.floor(date.getTime() / 1000) - 1_767_225_600); // since January 1, 2026
  return [1, 1 + Math.floor(seconds / 86_400), Math.floor((seconds % 86_400) / 2)];
}
