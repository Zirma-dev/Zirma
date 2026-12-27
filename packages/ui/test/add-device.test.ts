import assert from "node:assert/strict";
import { test } from "node:test";
import type { TailnetDevice, TailscaleStatus } from "@zirma/protocol";
import { stepAt, theirs } from "../src/views/settings/addDevice.ts";

const status = (over: Partial<TailscaleStatus> = {}): TailscaleStatus => ({ installed: true, running: true, dnsName: "mac.example.ts.net", owner: "you@example.com", devices: [], ...over });
const device = (name: string, kind: TailnetDevice["kind"], online: boolean): TailnetDevice => ({ name, kind, online });

test("adding a device starts at the first thing still to do", () => {
  assert.equal(stepAt(status({ installed: false, running: false }), "ios", null), 1);
  assert.equal(stepAt(status({ running: false }), "ios", null), 1);
  assert.equal(stepAt(status(), "ios", null), 2);
  assert.equal(stepAt(status({ devices: [device("iphone", "ios", false)] }), "ios", null), 2);
  assert.equal(stepAt(status({ devices: [device("iphone", "ios", true)] }), "ios", null), 3);
  // Another kind of device being on says nothing about this one, nor does an older home node that lists none.
  assert.equal(stepAt(status({ devices: [device("iphone", "ios", true)] }), "android", null), 2);
  assert.equal(stepAt(status({ devices: undefined }), "ios", null), 2);
});

test("the user may go back for a second phone or on past what is not seen, but not without Tailscale here", () => {
  const on = status({ devices: [device("iphone", "ios", true)] });
  assert.equal(stepAt(on, "ios", 2), 2);
  assert.equal(stepAt(status(), "ios", 3), 3);
  assert.equal(stepAt(status({ running: false }), "ios", 3), 1);
});

test("of several devices of a kind, one that is on is the one meant", () => {
  const devices = [device("old", "ios", false), device("new", "ios", true)];
  assert.equal(theirs(status({ devices }), "ios")?.name, "new");
  assert.equal(theirs(status({ devices: devices.slice(0, 1) }), "ios")?.name, "old");
  assert.equal(theirs(status({ devices }), "computer"), null);
});
