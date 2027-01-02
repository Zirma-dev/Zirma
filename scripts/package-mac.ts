/** Builds Zirma.app (and a disk image to hand out) from this checkout, without a packaging dependency: it takes
 * the Electron.app that `npm install` already put in node_modules, renames it Zirma, and puts the app's sources and
 * only its production dependencies inside, as plain files (no asar: the home node is started from these files by
 * launchd, and node-pty and sharp load native code from them).
 *
 *   npm run package:mac            → dist/mac/Zirma.app and dist/mac/Zirma-<version>-<arch>.dmg (version: the git tag)
 *   npm run package:mac -- --no-dmg
 *   npm run package:mac -- --allow-uncommitted   (a trial build; never the one to use every day)
 *   npm run package:mac -- --release             (signed and notarized: the disk image to publish)
 *   ZIRMA_GOOGLE_CLIENTS=<folder> npm run …      (with the publisher's Google clients inside, so users need none)
 *
 * The app is production (core stage.ts), so it is built only from committed code: the commit goes into its
 * Info.plist (ZirmaCommit), and uncommitted changes to what goes inside stop the build.
 *
 * Without --release the app is signed ad hoc and not notarized: enough for this Mac, but another one refuses it until
 * the user allows it in System Settings → Privacy & Security → Open Anyway. With --release it is signed with the
 * publisher's Developer ID, and the app and the disk image are each notarized by Apple and carry its answer (stapled),
 * so they open with no network too. That needs the certificate and a stored notary sign-in in the login keychain
 * (docs/packaging.md §7); nothing of either is in this file.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { appIconPixels } from "../packages/desktop/src/icon-art.ts";
import { notaryAnswer, signingOrder } from "../packages/desktop/src/sign-app.ts";
import { loadGoogleClients } from "../packages/server/src/google.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: string; homepage?: string; description?: string; license?: string };
/** The version is the release tag on this commit (docs/WORKFLOW.md §4): v0.1.2 → 0.1.2. A commit past the last tag
 * is 0.1.2-3-gabc1234 (three commits after it); with no tag at all (a fork's first build), package.json's version.
 * macOS's own version fields take only the numbers. */
const described = (() => {
  try {
    return execFileSync("git", ["describe", "--tags", "--match", "v[0-9]*"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch { return ""; }
})();
const version = described ? described.replace(/^v/, "") : pkg.version ?? "0.0.0";
const bundleVersion = /^\d+\.\d+\.\d+/.exec(version)?.[0] ?? "0.0.0";
const name = "Zirma";
// A bundle id from who publishes it, so a fork gets its own: github.com/<owner>/… → io.github.<owner>.zirma.
const where = /github\.com\/([^/]+)\//.exec(pkg.homepage ?? "");
const bundleId = (where ? `io.github.${where[1]}.zirma` : "org.zirma.desktop").toLowerCase().replace(/[^a-z0-9.-]/g, "-");
const arch = process.arch;
const out = join(root, "dist", "mac");
const appPath = join(out, `${name}.app`);
const contents = join(appPath, "Contents");
const appDir = join(contents, "Resources", "app");
const run = (command: string, args: string[], options: { cwd?: string } = {}) =>
  execFileSync(command, args, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", maxBuffer: 64 << 20, ...options });
const plist = (file: string, ...commands: string[]) => { for (const command of commands) run("/usr/libexec/PlistBuddy", ["-c", command, file]); };
/** Sets a string in an Info.plist, adding the key when the bundle left it out. */
const put = (file: string, key: string, value: string) => {
  const quoted = `"${value.replace(/"/g, '\\"')}"`;
  try { plist(file, `Set :${key} ${quoted}`); } catch { plist(file, `Add :${key} string ${quoted}`); }
};
const step = (text: string) => console.log(`▸ ${text}`);
const release = process.argv.includes("--release");
/** What the certificate is found by: the start of its name fits whoever publishes. Someone with several names one. */
const identity = process.env.ZIRMA_SIGN_IDENTITY || "Developer ID Application";
/** The name the notary sign-in was stored under (`xcrun notarytool store-credentials zirma-notary`). */
const notaryProfile = process.env.ZIRMA_NOTARY_PROFILE || "zirma-notary";
/** Signs one thing with the certificate, under a timestamp from Apple. The key is in the keychain, and macOS asks the
 * user before codesign may use it: once if they choose Always Allow, for every single piece if they choose Allow. */
const sign = (path: string, ...options: string[]) => {
  try {
    run("/usr/bin/codesign", ["--force", "--sign", identity, "--timestamp", ...options, path]);
  } catch (error) {
    if (!/errSecInternalComponent|errSecUserCanceled|user canceled/i.test(String(error))) throw error;
    console.error("macOS did not let codesign use the certificate's key. Run this again, and when macOS asks, enter your login password and click Always Allow (docs/packaging.md §7).");
    process.exit(1);
  }
};

if (process.platform !== "darwin") throw new Error("Zirma.app is built on a Mac.");

// Production runs what was committed, not whatever the working tree holds today.
const SHIPPED = ["packages", "modules", "package.json", "package-lock.json", "LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.md"];
const uncommitted = run("git", ["status", "--porcelain", "--", ...SHIPPED], { cwd: root }).split("\n").filter(Boolean);
if (uncommitted.length && !process.argv.includes("--allow-uncommitted")) {
  console.error(`Uncommitted changes would go into the app:\n${uncommitted.slice(0, 12).join("\n")}${uncommitted.length > 12 ? `\n… and ${uncommitted.length - 12} more` : ""}`);
  console.error("Commit them (or stash them) first. For a trial build only: npm run package:mac -- --allow-uncommitted");
  process.exit(1);
}
if (uncommitted.length && release) {
  console.error("A release is built only from committed code: --release and --allow-uncommitted do not go together.");
  process.exit(1);
}
const commit = run("git", ["rev-parse", "--short", "HEAD"], { cwd: root }).trim() + (uncommitted.length ? "-uncommitted" : "");

if (release) {
  // Before the build, not after it: both are found missing in a second.
  step("Checking the certificate and the notary sign-in");
  const found = run("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"]).split("\n").filter((line) => line.includes(identity));
  if (found.length !== 1) {
    console.error(`${found.length ? "More than one certificate matches" : "No valid certificate matches"} "${identity}" in the keychain${found.length ? "; name one with ZIRMA_SIGN_IDENTITY" : ""} (docs/packaging.md §7).`);
    process.exit(1);
  }
  run("/usr/bin/xcrun", ["notarytool", "history", "--keychain-profile", notaryProfile]);
  // One small file first, so macOS asks for the key now and not half way through the build.
  step("Trying the certificate (if macOS asks, enter your login password and click Always Allow)");
  const trial = mkdtempSync(join(tmpdir(), "zirma-sign-"));
  writeFileSync(join(trial, "trial"), "trial\n");
  sign(join(trial, "trial"));
  rmSync(trial, { recursive: true, force: true });
}

step("Building the interface");
run("npm", ["run", "build:ui"], { cwd: root });

step("Copying Electron");
rmSync(appPath, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
run("/usr/bin/ditto", [join(root, "node_modules", "electron", "dist", "Electron.app"), appPath]);
rmSync(join(contents, "Resources", "default_app.asar"), { force: true });
rmSync(join(contents, "Resources", "electron.icns"), { force: true });

step("Renaming it Zirma");
// Electron finds its helpers by the main executable's name ("<name> Helper (Renderer).app"), so all are renamed together.
run("/bin/mv", [join(contents, "MacOS", "Electron"), join(contents, "MacOS", name)]);
const frameworks = join(contents, "Frameworks");
for (const helper of readdirSync(frameworks).filter((entry) => /^Electron Helper.*\.app$/.test(entry))) {
  const renamed = helper.replace(/^Electron/, name);
  const kind = /\((.+)\)/.exec(helper)?.[1]?.toLowerCase();
  run("/bin/mv", [join(frameworks, helper), join(frameworks, renamed)]);
  const exe = helper.replace(/\.app$/, ""), newExe = renamed.replace(/\.app$/, "");
  run("/bin/mv", [join(frameworks, renamed, "Contents", "MacOS", exe), join(frameworks, renamed, "Contents", "MacOS", newExe)]);
  const helperInfo = join(frameworks, renamed, "Contents", "Info.plist");
  put(helperInfo, "CFBundleExecutable", newExe);
  put(helperInfo, "CFBundleName", newExe);
  put(helperInfo, "CFBundleIdentifier", `${bundleId}.helper${kind ? `.${kind}` : ""}`);
}
const info = join(contents, "Info.plist");
for (const [key, value] of Object.entries({
  CFBundleExecutable: name, CFBundleName: name, CFBundleDisplayName: name, CFBundleIdentifier: bundleId,
  CFBundleShortVersionString: bundleVersion, CFBundleVersion: bundleVersion, CFBundleIconFile: `${name}.icns`, ZirmaCommit: commit,
  LSApplicationCategoryType: "public.app-category.productivity",
  // What macOS shows when Zirma first asks: the microphone is for dictation.
  NSMicrophoneUsageDescription: "Zirma listens only while you use a microphone button, to turn what you say into text.",
  // And when a command run in its terminal, or by the assistant, scripts another app.
  NSAppleEventsUsageDescription: "A command running in Zirma wants to control another app.",
})) put(info, key, value);
for (const key of ["ElectronAsarIntegrity", "NSCameraUsageDescription", "NSBluetoothPeripheralUsageDescription", "NSBluetoothAlwaysUsageDescription", "NSAudioCaptureUsageDescription"]) {
  try { plist(info, `Delete :${key}`); } catch { /* already gone */ }
}

step("Drawing the icon");
const iconset = join(out, `${name}.iconset`);
rmSync(iconset, { recursive: true, force: true });
mkdirSync(iconset);
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const pixels = size * scale;
    await sharp(Buffer.from(appIconPixels(pixels)), { raw: { width: pixels, height: pixels, channels: 4 } })
      .png().toFile(join(iconset, `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`));
  }
}
run("/usr/bin/iconutil", ["-c", "icns", iconset, "-o", join(contents, "Resources", `${name}.icns`)]);
rmSync(iconset, { recursive: true, force: true });

step("Copying Zirma's sources");
mkdirSync(appDir, { recursive: true });
writeFileSync(join(appDir, "package.json"), JSON.stringify({
  name: "zirma", productName: name, version, description: pkg.description, license: pkg.license, homepage: pkg.homepage,
  type: "module", main: "packages/desktop/src/main.ts", commit,
}, null, 2) + "\n");
for (const file of ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.md"]) cpSync(join(root, file), join(appDir, file));
// The licences of what the app carries and whose own package leaves them out: libvips and the libraries built into it
// (LGPL 3, which adds to the GPL 3; the list is in the package's README), and Electron with Chromium.
const licences = join(appDir, "licenses");
cpSync(join(root, "packages", "desktop", "licenses"), licences, { recursive: true });
const electron = join(root, "node_modules", "electron", "dist");
cpSync(join(electron, "LICENSE"), join(licences, "Electron.txt"));
cpSync(join(electron, "LICENSES.chromium.html"), join(licences, "Chromium.html"));
/** What each workspace package needs at run time: its manifest and sources, never its tests. */
const RUNTIME: Record<string, string[]> = { "packages/ui": ["dist", "src"], "packages/server": ["src", "voice"] };
const workspaces = ["packages", "modules"].flatMap((group) => readdirSync(join(root, group)).map((entry) => `${group}/${entry}`))
  .filter((dir) => existsSync(join(root, dir, "package.json")));
for (const dir of workspaces) {
  mkdirSync(join(appDir, dir), { recursive: true });
  cpSync(join(root, dir, "package.json"), join(appDir, dir, "package.json"));
  for (const part of RUNTIME[dir] ?? ["src"]) {
    if (existsSync(join(root, dir, part))) cpSync(join(root, dir, part), join(appDir, dir, part), { recursive: true, verbatimSymlinks: true });
  }
}

// The Google clients the app connects with (docs/design/google-mcp.md §4), from a folder outside the repository: an app
// built without them asks each user for a client of their own, as a fork does. Google counts the secret of a desktop
// client as no secret, but which project it is belongs to whoever publishes, so the files are never committed.
const googleClients = process.env.ZIRMA_GOOGLE_CLIENTS;
if (googleClients) {
  step("Adding the Google clients");
  const clients = loadGoogleClients([], googleClients);
  if (!clients?.ai || clients.ai.id === clients.pages.id) {
    console.error(`${googleClients} needs two clients: google-oauth-client.json for the pages and google-ai-client.json for the AI.`);
    process.exit(1);
  }
  mkdirSync(join(appDir, "google-clients"));
  for (const file of ["google-oauth-client.json", "google-ai-client.json"]) {
    cpSync(join(googleClients, file), join(appDir, "google-clients", file));
    // Whoever publishes keeps them to themselves; in the app every user of the Mac it is installed on reads them.
    chmodSync(join(appDir, "google-clients", file), 0o644);
  }
}

step("Copying production dependencies");
// npm's own answer to "what does this need to run" (dev dependencies, Electron itself among them, left out).
// One exception: PDF.js's canvas for Node. It is installed for the interface's build-time `pdfjs-dist` (the pages of a
// PDF are drawn in the browser), and because it also fits an optional peer of `unpdf`, npm counts it as production's.
// Nothing in the app loads it (the home node reads a PDF's text and draws none), so its 28 MB stay out.
const BUILD_ONLY = /^node_modules\/@napi-rs\/canvas(-|$)/;
const needed = run("npm", ["ls", "--omit=dev", "--all", "--parseable"], { cwd: root }).split("\n")
  .map((line) => line.trim()).filter((line) => line.startsWith(join(root, "node_modules") + "/"))
  .map((line) => relative(root, line)).filter((path) => !BUILD_ONLY.test(path));
// Only the top of each package: a package's own nested node_modules come with it.
const tops = new Set(needed.map((path) => {
  const parts = path.split("/");
  return parts.slice(0, parts[1]!.startsWith("@") ? 3 : 2).join("/");
}));
let copied = 0;
for (const top of [...tops].sort()) {
  const source = join(root, top), target = join(appDir, top);
  mkdirSync(dirname(target), { recursive: true });
  const link = lstatSync(source, { throwIfNoEntry: false });
  if (!link) continue;
  // A workspace package is a link to its folder in the workspace; it stays one, pointing at the copy inside the app.
  if (link.isSymbolicLink()) {
    const workspace = workspaces.find((dir) => join(root, dir) === realpathSync(source));
    if (!workspace) throw new Error(`${top} links outside the workspace`);
    symlinkSync(relative(dirname(target), join(appDir, workspace)), target);
  } else {
    run("/usr/bin/ditto", [source, target]);
    copied++;
  }
}
console.log(`  ${copied} packages`);

/** Sends a zip or a disk image to Apple and waits for its answer; a refusal stops the build with Apple's reasons. */
const notarize = (file: string) => {
  const profile = ["--keychain-profile", notaryProfile];
  const answer = notaryAnswer(run("/usr/bin/xcrun", ["notarytool", "submit", file, ...profile, "--wait", "--output-format", "json"]));
  if (!answer.accepted) throw new Error(`Apple did not accept ${basename(file)} (${answer.status}):\n${run("/usr/bin/xcrun", ["notarytool", "log", answer.id, ...profile])}`);
};
const staple = (path: string) => run("/usr/bin/xcrun", ["stapler", "staple", path]);

if (release) {
  const targets = signingOrder(appPath);
  step(`Signing with the Developer ID (${targets.length} pieces)`);
  for (const { path, entitlements } of targets) {
    sign(path, "--options", "runtime", ...(entitlements ? ["--entitlements", join(root, "packages", "desktop", "signing", `${entitlements}.plist`)] : []));
  }
} else {
  step("Signing (ad hoc)");
  run("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", appPath]);
}
run("/usr/bin/codesign", ["--verify", "--deep", "--strict", appPath]);

if (release) {
  step("Having the app notarized (usually a few minutes)");
  const zip = join(out, `${name}.zip`);
  rmSync(zip, { force: true });
  run("/usr/bin/ditto", ["-c", "-k", "--keepParent", appPath, zip]);
  notarize(zip);
  rmSync(zip);
  staple(appPath);
  // The question another Mac asks when the app is first opened.
  run("/usr/sbin/spctl", ["--assess", "--type", "execute", appPath]);
}

const size = run("/usr/bin/du", ["-sh", appPath]).split("\t")[0];
console.log(`✓ ${relative(root, appPath)} (${size}, ${version}, ${arch}, ${bundleId})`);

if (!process.argv.includes("--no-dmg")) {
  step("Making the disk image");
  const stage = join(out, "dmg");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage);
  run("/usr/bin/ditto", [appPath, join(stage, `${name}.app`)]);
  symlinkSync("/Applications", join(stage, "Applications"));
  const dmg = join(out, `${name}-${version}-${arch}.dmg`);
  rmSync(dmg, { force: true });
  run("/usr/bin/hdiutil", ["create", "-volname", name, "-srcfolder", stage, "-format", "UDZO", "-ov", dmg]);
  rmSync(stage, { recursive: true, force: true });
  if (release) {
    step("Signing the disk image and having it notarized");
    sign(dmg);
    notarize(dmg);
    staple(dmg);
    run("/usr/sbin/spctl", ["--assess", "--type", "open", "--context", "context:primary-signature", dmg]);
  }
  console.log(`✓ ${relative(root, dmg)} (${run("/usr/bin/du", ["-sh", dmg]).split("\t")[0]})`);
}
