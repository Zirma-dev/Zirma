/** What is done to the notes is in the state once the state is as far in the log as the answer was (`cursor`). The
 * interface goes by that alone (packages/ui/src/position.ts): an answer ahead of the list would make a page just made
 * look like one that is gone. Every way a window makes, moves or brings back a page, on a real node. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { openProposal } from "@zirma/core";
import { createNotesModule } from "@zirma/module-notes";
import type { HistoryEntry, NotesSnapshot } from "@zirma/module-notes/types";
import type { StateResponse } from "@zirma/protocol";
import { createHttpServer, openHome } from "../src/index.ts";

test("a page made, moved or brought back is listed by the first state as far in the log as the answer", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "zirma-listed-"));
  const home = openHome({ dataDir, engine: { submit: async () => ({ reply: "" }) }, modules: [createNotesModule({ defaultRoot: join(dataDir, "Notes") })], verifySnapshots: false });
  const server = createHttpServer(home, { port: 0, uiDir: "/nonexistent" });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); home.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let n = 0;
  const send = async <T>(path: string, body: unknown): Promise<T & { cursor: number }> => {
    const answer = await fetch(base + path, body instanceof Uint8Array ? { method: "POST", body } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    assert.ok(answer.ok, `${path}: ${answer.status}`);
    return await answer.json() as T & { cursor: number };
  };
  const op = (name: string, input: unknown) => send<{ result: { id?: string; entry?: string } }>(`/api/ops/${name}`, { requestId: `r${++n}`, input });
  /** The pages of a state read now, held before too: the lists are kept from one state to the next. */
  const listed = async (what: string, { cursor }: { cursor: number }, there: string[], gone: string[] = []) => {
    const state = await (await fetch(`${base}/api/state`)).json() as StateResponse, pages = new Set((state.modules.note as NotesSnapshot).pages.map((page) => page.id));
    assert.ok(Number.isInteger(cursor) && state.cursor >= cursor, `${what}: the state is as far as the answer`);
    for (const page of there) assert.ok(pages.has(page), `${what}: ${page} is listed`);
    for (const page of gone) assert.ok(!pages.has(page), `${what}: ${page} is not`);
  };
  await listed("at first", { cursor: 0 }, []);

  await listed("made", await op("note.create", { title: "Plan" }), ["Plan"]);
  await listed("made under a page", await op("note.create", { parent: "Plan", title: "Week" }), ["Plan/Week"]);
  await op("note.create", { title: "Trip" });
  await listed("made under another", await op("note.create", { parent: "Trip", title: "Bags" }), ["Trip/Bags"]);
  await listed("renamed, with the page under it", await op("note.move", { id: "Plan", title: "Plan B" }), ["Plan B", "Plan B/Week"], ["Plan", "Plan/Week"]);
  await listed("moved", await op("note.move", { id: "Plan B", parent: "Trip" }), ["Trip/Plan B/Week"], ["Plan B"]);

  await listed("deleted", await op("note.delete", { id: "Trip/Bags" }), [], ["Trip/Bags"]);
  const { result: steps } = await send<{ result: HistoryEntry[] }>("/api/queries/note.history", { input: { id: "Trip/Bags" } });
  await listed("brought back", await op("note.undo", { entry: steps.find((step) => step.kind === "delete")!.id }), ["Trip/Bags"]);

  const file = await send<{ id: string }>("/api/notes/drop?name=List.txt&parent=Trip", new TextEncoder().encode("Socks"));
  await listed("a file dropped", file, [file.id]);
  const page = await send<{ id: string }>("/api/notes/drop?name=Ideas.md", new TextEncoder().encode("One.\n"));
  await listed("a page dropped", page, [page.id]);

  const proposal = openProposal(home.world, { title: "Move?", summary: "", steps: [{ op: "note.move", input: { id: "Ideas", parent: "Trip" }, preview: "Ideas" }] });
  const yes = await send<{ proposal: { state: string } }>(`/api/proposals/${proposal.id}/accept`, { requestId: "yes" });
  assert.equal(yes.proposal.state, "executed");
  await listed("a move said yes to", yes, ["Trip/Ideas"], ["Ideas"]);
});
