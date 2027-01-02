/** Links Zirma saved after reading an account that is disconnected (src/domain.ts takeLinks). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_MIGRATIONS, listEvents, openWorld, type Work } from "@zirma/core";
import { linksModule, listClips, saveClip } from "../src/index.ts";

test("a link saved then is listed by its name, and goes with what the log says of it unless it is kept", () => {
  const w = openWorld(":memory:", [...CORE_MIGRATIONS, ...linksModule.migrations]);
  saveClip(w, { url: "https://example.com/secret", title: "SECRET invitation" });
  saveClip(w, { url: "https://example.com/kept", title: "A map" });
  const work: Work = { runs: [], proposals: [], events: listEvents(w, { limit: 50 }).events };
  const { wrote, take } = linksModule.forget!;
  const [secret, map] = ["SECRET invitation", "A map"].map((title) => wrote!(w, work).find((one) => one.title === title)!);
  take!(w, work, new Set([secret.ref]));
  assert.deepEqual([listClips(w).map((clip) => clip.title), wrote!(w, work)], [["A map"], [map]]);
  assert.doesNotMatch(JSON.stringify(listEvents(w, { limit: 50 }).events), /secret/i);
});
