/** Run after npm run build:ui with Chrome installed: node packages/ui/e2e/settings-add-device.e2e.mjs
 * (ZIRMA_UI_DIR=<dir> to use another build; SHOTS=<dir> to keep screenshots). Settings → Devices → Add a device, on the
 * Mac: each step opens by itself once Tailscale is on here, then on the phone; the code comes with remote access turned
 * on; the first time, Tailscale's page for HTTPS; the phone that paired is named. And what an iPhone shows when it
 * scans the code: how to add Zirma to the home screen, pairing only when opened from there, with the one code. In
 * Chinese and English, wide and at a phone's width, nothing overlapping. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { listDevices, pairDevice, updateSettings } from "@zirma/core";
import { chrome, throwawayWorld, withoutNode } from "./browser.mjs";

const URL_HERE = "https://mac.example.ts.net:4443";
const ENABLE = "https://login.tailscale.com/f/serve?node=n1";
const shots = (page, name) => process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, `add-device-${name}.png`) }) : undefined;

/** Pieces of text inside `root` that cover each other, or stick out of it sideways. */
const clashes = (page, root) => page.evaluate((selector) => {
  const within = document.querySelector(selector), out = [], boxes = [];
  const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.data.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects()) if (box.width > 1) boxes.push({ text: node.data.trim(), node, box });
  }
  const edge = within.getBoundingClientRect();
  for (const { text, box } of boxes) if (box.left < edge.left - 1 || box.right > edge.right + 1) out.push(`outside: ${text}`);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (a.node !== b.node && a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 3 && b.box.top < a.box.bottom - 3) out.push(`${a.text} × ${b.text}`);
  }));
  return out;
}, root);

for (const locale of ["en", "zh"]) {
  test(`Settings (${locale}): adding a phone goes on by itself, step by step`, async (t) => {
    const browser = await chrome(t);
    const { serve } = throwawayWorld(t, "settings-add-device");
    const { home, base } = await serve({ modules: [] });
    updateSettings(home.world, { locale, firstRunAt: new Date().toISOString() });
    const words = (en, zh) => locale === "en" ? en : zh;

    for (const width of [1180, 390]) {
      const phone = width < 600;
      const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: phone, hasTouch: phone, locale: words("en-US", "zh-CN") });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.clock.install();
      // This node has no Tailscale: what it would say is played, and changes as the user gets on with it.
      const mac = { enabled: false, allowed: false, tailscale: { installed: false, running: false, dnsName: null, owner: null } };
      const codes = [];
      const said = () => {
        const serving = mac.enabled && mac.allowed;
        return { local: true, enabled: mac.enabled, webLockEnabled: false, serving, url: serving ? URL_HERE : null, port: 4443, tailscale: mac.tailscale, devices: listDevices(home.world),
          ...(mac.enabled && !mac.allowed ? { error: "Tailscale has to allow HTTPS addresses first", enableUrl: ENABLE } : {}) };
      };
      await page.route("**/api/remote", (route) => {
        if (route.request().method() === "POST") mac.enabled = route.request().postDataJSON().enabled;
        return route.fulfill({ json: said() });
      });
      await page.route("**/api/remote/pairing", (route) => {
        codes.push(`AB${codes.length}D-EFGH`);
        return route.fulfill({ json: { code: codes.at(-1), url: `${URL_HERE}/?pair=${codes.at(-1).replace("-", "")}`, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() } });
      });
      /** What Tailscale says from now on; the page's clock goes on to where it asks again. */
      const tailscale = (more) => { mac.tailscale = { ...mac.tailscale, ...more }; return page.clock.fastForward(3000); };
      const look = async (name) => {
        await shots(page, `${locale}-${width}-${name}`);
        assert.deepEqual(await clashes(page, ".add-device"), [], `${name}: text overlaps`);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: wider than the window`);
      };

      await page.goto(`${base}/#p=core.settings`);
      await page.locator("#set-tab-devices").click();
      const pane = page.locator("#set-pane-devices");
      const now = pane.locator('.add-step[data-state="now"]');
      await pane.getByRole("button", { name: words("Add a device", "添加设备"), exact: true }).click();
      await now.getByRole("link").waitFor();
      await look("1-install");

      // Installed, then signed in: nobody presses anything here.
      await tailscale({ installed: true });
      await now.getByRole("link").waitFor({ state: "detached" });
      await tailscale({ running: true, dnsName: "mac.example.ts.net", owner: "you@example.com", devices: [] });
      await now.locator(".dev-qr[aria-label*=tailscale]").waitFor();
      assert.match(await now.innerText(), /you@example\.com/);
      await look("2-phone");
      await tailscale({ devices: [{ name: "iphone-15", kind: "ios", online: false }] });
      await now.getByText("iphone-15").waitFor();
      await look("2-asleep");
      assert.equal(mac.enabled, false, "remote access was turned on before it was needed");

      // The phone is on: remote access is asked for, and Tailscale wants HTTPS allowed first.
      await tailscale({ devices: [{ name: "iphone-15", kind: "ios", online: true }] });
      assert.equal(await now.getByRole("link").getAttribute("href"), ENABLE);
      assert.equal(mac.enabled, true);
      await look("3-https");
      mac.allowed = true;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await now.locator(".dev-code", { hasText: "AB0D-EFGH" }).waitFor();
      await look("3-code");
      assert.equal(codes.length, 1, "one code only: a second would end the first");

      // Back to the phone's Tailscale by hand (a second phone), and on again with the same code.
      await pane.getByRole("button", { name: words("Tailscale on your phone", "手机连上 Tailscale") }).click();
      await now.locator(".dev-qr[aria-label*=tailscale]").waitFor();
      await now.getByRole("button", { name: words("Already connected", "已经连上了") }).click();
      await now.locator(".dev-code", { hasText: "AB0D-EFGH" }).waitFor();

      // A computer gets a link to copy and no picture to scan.
      await pane.getByRole("radio", { name: words("Computer", "电脑") }).click();
      await look("2-computer");
      await now.getByRole("button", { name: words("Already connected", "已经连上了") }).click();
      await now.locator(".dev-code").waitFor();
      assert.equal(await now.locator(".dev-qr").count(), 0);
      await look("3-computer");

      const name = `Phone ${width}`;
      pairDevice(home.world, { token: `token-${locale}-${width}`.padEnd(40, "x"), name, kind: "phone" });
      await pane.locator(".add-joined", { hasText: name }).waitFor();
      await look("4-joined");
      await pane.getByRole("button", { name: words("Done", "完成"), exact: true }).click();
      await pane.locator(".add-device").waitFor({ state: "detached" });
      await context.close();
    }
  });

  test(`An iPhone (${locale}) that scans the code adds Zirma to its home screen and pairs there, with that code`, async (t) => {
    const browser = await chrome(t);
    const userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1";
    /** A browser on the phone; `home` is the app on its home screen, which shares nothing with the browser. */
    const open = async (home, path) => {
      const context = await browser.newContext({ viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true, userAgent, locale: locale === "en" ? "en-US" : "zh-CN" });
      if (home) await context.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      const sent = [];
      await withoutNode(page, {});
      await page.route("**/api/state", (route) => route.fulfill({ status: 401, json: { error: "Pair this device first", code: "unpaired" } }));
      await page.route("**/api/pair", (route) => { sent.push(route.request().postDataJSON().code); return route.fulfill({ json: { device: {} } }); });
      await page.goto(`https://zirma.test${path}`);
      return { page, sent, context };
    };

    const safari = await open(false, "/?pair=ABCDEFGH");
    await safari.page.locator(".pair-steps").waitFor();
    await shots(safari.page, `${locale}-375-phone-home`);
    assert.deepEqual(await clashes(safari.page, ".pair"), []);
    assert.deepEqual(safari.sent, [], "the browser spent the code");
    await safari.page.locator(".pair button").click();
    await assert.doesNotReject(safari.page.waitForFunction(() => localStorage.getItem("zirma.pairedWith") === "ABCDEFGH"));
    assert.deepEqual(safari.sent, ["ABCDEFGH"], "pairing in the browser after all");

    const home = await open(true, "/?pair=ABCDEFGH");
    await home.page.waitForFunction(() => localStorage.getItem("zirma.pairedWith") === "ABCDEFGH");
    assert.deepEqual(home.sent, ["ABCDEFGH"]);
    // Once paired, the page reloads itself; its field stays disabled until the new page is there. Chrome never sends a
    // navigation asked for while that reload is taking the page's place, and goto then waits until it times out.
    await home.page.locator(".pair-code:enabled").waitFor();
    // The icon keeps the address: removed on the Mac later, the spent code is not tried against the next one.
    await home.page.goto("https://zirma.test/?pair=ABCDEFGH");
    await home.page.locator(".pair-code").waitFor();
    assert.equal(await home.page.locator(".pair-code").inputValue(), "");
    assert.deepEqual(home.sent, ["ABCDEFGH"]);
  });
}
