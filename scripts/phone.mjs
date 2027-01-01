// Puts the app, with the newest add-on inside, on the iPhone that is connected to this Mac.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ROOT } from "./lib/project.mjs";

const APP = "io.github.tr4shp4ndu.buildlibrary";
const run = (command, ...args) => execFileSync(command, args, { cwd: ROOT, stdio: "inherit" });

function findPhone() {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "phone-")), "devices.json");
  execFileSync("xcrun", ["devicectl", "list", "devices", "--json-output", file], { stdio: "ignore" });
  const phones = JSON.parse(readFileSync(file, "utf8")).result.devices.filter((d) => d.hardwareProperties?.platform === "iOS" && d.hardwareProperties.reality !== "simulated");
  return phones.find((d) => d.connectionProperties?.tunnelState === "connected") ?? phones.find((d) => d.connectionProperties?.tunnelState !== "unavailable");
}

const phone = findPhone();
if (!phone) {
  console.error("No iPhone found. Connect it with a cable, unlock it, and try again.");
  process.exit(1);
}
run("node", "app/engine/build.mjs");
// DEVTOOLS adds what is only for testing, such as everything in one pack.
run("xcodebuild", "-quiet", "-project", "app/BuildLibrary.xcodeproj", "-scheme", "BuildLibrary", "-configuration", "Release", "-destination", `id=${phone.hardwareProperties.udid}`, "-derivedDataPath", "app/.build/phone", "-allowProvisioningUpdates", "SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) DEVTOOLS", "build");
run("xcrun", "devicectl", "device", "install", "app", "--device", phone.identifier, "app/.build/phone/Build/Products/Release-iphoneos/BuildLibrary.app");
try {
  run("xcrun", "devicectl", "device", "process", "launch", "--device", phone.identifier, APP);
} catch {
  console.log("The app is installed. Unlock the iPhone to open it.");
}
