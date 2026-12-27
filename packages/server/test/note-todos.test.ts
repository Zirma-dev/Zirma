/** A to-do taken from a note leads back to its line (todo sources), so it follows its page however the page moves:
 * the notes tell every move to `onMoved`, wired to the todo list as the home node wires it (cli.ts). Every library is
 * a temporary folder of made-up pages. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, openWorld, withCoreContext, type World } from "@zirma/core";
import { createNotesModule, indexLibrary } from "@zirma/module-notes";
import { addFromNote, listTodos, moveNoteSources, todoModule } from "@zirma/module-todo";

test("a to-do from a note still leads to its page after the page's folder is renamed in another app", () => {
  const root = mkdtempSync(join(tmpdir(), "zirma-note-todos-test-"));
  const notes = createNotesModule({ defaultRoot: root, onMoved: (world, move) => { moveNoteSources(world, move); } });
  const world: World = openWorld(":memory:", [...CORE_MIGRATIONS, ...notes.migrations, ...todoModule.migrations]);
  const { library, id } = notes.library(world);
  mkdirSync(join(root, "Project"));
  writeFileSync(join(root, "Project", "Plan.md"), "- [ ] Write the weekly report\n");
  indexLibrary(world, library);
  const ref = (page: string) => `note:${id}:${page}#0123456789abcdef:0`;
  withCoreContext({ actor: "user" }, () => addFromNote(world, { title: "Write the weekly report", source: { kind: "note", ref: ref("Project/Plan"), label: "Plan" } }));
  renameSync(join(root, "Project"), join(root, "Work"));
  indexLibrary(world, library);
  assert.equal(listTodos(world)[0].source!.ref, ref("Work/Plan"));
});
