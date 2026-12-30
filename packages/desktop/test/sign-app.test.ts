import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { notaryAnswer, signingOrder } from "../src/sign-app.ts";

const THIN = Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0]);
const UNIVERSAL = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0]);

/** An app laid out like the packaged one, with only the first bytes of its native code. */
function packaged() {
  const app = join(mkdtempSync(join(tmpdir(), "zirma-sign-")), "Zirma.app");
  const put = (path: string, content: Buffer | string) => {
    const file = join(app, "Contents", path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  put("Info.plist", "<plist/>");
  put("MacOS/Zirma", THIN);
  for (const helper of ["Zirma Helper", "Zirma Helper (Renderer)"]) put(`Frameworks/${helper}.app/Contents/MacOS/${helper}`, THIN);
  const framework = "Frameworks/Electron Framework.framework";
  put(`${framework}/Versions/A/Electron Framework`, THIN);
  put(`${framework}/Versions/A/Libraries/libffmpeg.dylib`, THIN);
  symlinkSync("A", join(app, "Contents", framework, "Versions", "Current"));
  symlinkSync("Versions/Current/Electron Framework", join(app, "Contents", framework, "Electron Framework"));
  put("Resources/app/node_modules/node-pty/pty.node", UNIVERSAL);
  put("Resources/app/node_modules/node-pty/spawn-helper", THIN);
  put("Resources/app/node_modules/node-pty/index.js", "module.exports = {};");
  put("Resources/app/node_modules/node-pty/empty", "");
  return { app, order: signingOrder(app).map(({ path, entitlements }) => ({ path: relative(app, path) || "Zirma.app", entitlements })) };
}

test("every piece of native code is signed once, a bundle's own executable with its bundle", () => {
  const { order } = packaged();
  assert.deepEqual(order.map((target) => target.path).sort(), [
    "Contents/Frameworks/Electron Framework.framework",
    "Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib",
    "Contents/Frameworks/Zirma Helper (Renderer).app",
    "Contents/Frameworks/Zirma Helper.app",
    "Contents/Resources/app/node_modules/node-pty/pty.node",
    "Contents/Resources/app/node_modules/node-pty/spawn-helper",
    "Zirma.app",
  ]);
});

test("what is inside is signed before what holds it, and the app last", () => {
  const { order } = packaged();
  const paths = order.map((target) => target.path);
  assert.equal(paths.at(-1), "Zirma.app");
  for (const [index, path] of paths.entries()) {
    for (const later of paths.slice(index + 1)) assert.ok(!later.startsWith(`${path}/`), `${later} is inside ${path}, signed before it`);
  }
});

test("only the app and the helper that records sound may use the microphone; libraries get no entitlements", () => {
  const { order } = packaged();
  assert.deepEqual(Object.fromEntries(order.filter((target) => target.entitlements).map((target) => [target.path, target.entitlements])), {
    "Contents/Frameworks/Zirma Helper (Renderer).app": "helper",
    "Contents/Frameworks/Zirma Helper.app": "app",
    "Zirma.app": "app",
  });
});

test("the notary's answer is read from its status, not from the command having worked", () => {
  assert.deepEqual(notaryAnswer('{"id":"a-1","message":"Processing complete","status":"Accepted"}'), { id: "a-1", status: "Accepted", accepted: true });
  assert.equal(notaryAnswer('{"id":"a-2","message":"Processing complete","status":"Invalid"}').accepted, false);
  assert.throws(() => notaryAnswer('{"message":"no id"}'), /not understood/);
});
