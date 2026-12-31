/** The code is in English (AGENTS.md): comments, tests, made-up data, and any name Zirma gives a file or a row. Chinese
 * belongs in docs/ and prototype/, which are not read here, and in the files listed below, each group with why. A file
 * that starts to hold Chinese for another reason is put into English; one that no longer holds any leaves the list. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const HAN = /[\u3400-\u9fff]/;
const TEXT = /\.(ts|tsx|js|mjs|css|html|json|py|sh|txt)$/;
const files = (text: string) => text.trim().split(/\s+/);

/** Words the Chinese interface shows, and what a run says or writes when the user's language is Chinese. */
const WORDS = files(`
  modules/calendar/src/words.ts modules/goals/src/next.ts modules/goals/src/purpose.ts modules/goals/src/thread.ts
  modules/goals/src/tidy.ts
  modules/links/src/filing.ts modules/links/src/index.ts modules/mail/src/archive.ts modules/mail/src/favorites.ts
  modules/mail/src/labels.ts modules/mail/src/write.ts modules/notes/src/batch.ts modules/notes/src/guide.ts
  modules/notes/src/layer.ts modules/notes/src/material.ts modules/notes/src/merge.ts modules/notes/src/ops.ts
  modules/notes/src/routes.ts modules/notes/src/starters.ts modules/notes/src/types.ts packages/core/src/areas.ts
  packages/core/src/automation-templates.ts packages/desktop/src/update-app.ts packages/engine-pi/src/mcp-catalog.ts
  packages/server/src/commands.ts packages/server/src/google.ts packages/server/src/routes/devices.ts
  packages/server/src/routes/web.ts packages/server/src/web/connectors.ts packages/server/src/web/providers/bocha.ts
  packages/server/src/web/providers/brave.ts packages/server/src/web/providers/exa.ts
  packages/server/src/web/providers/firecrawl.ts packages/server/src/web/providers/jina.ts
  packages/server/src/web/providers/models.ts packages/server/src/web/providers/perplexity.ts
  packages/server/src/web/providers/searxng.ts packages/server/src/web/providers/serper.ts
  packages/server/src/web/providers/tavily.ts packages/server/src/web/tools.ts packages/ui/src/pages/link/model.tsx
  packages/ui/src/views/settings/VoiceSettings.tsx packages/words/src/en.ts packages/words/src/zh.ts
`);
/** Code that reads Chinese a person, a model or a site wrote, or lays it out. Its comments may give examples. */
const READS = files(`
  modules/calendar/src/write.ts modules/goals/src/look.ts modules/goals/src/names.ts modules/links/src/bookmarks.ts
  modules/links/src/fetch.ts modules/links/src/url.ts modules/mail/src/index.ts modules/notes/src/compile.ts
  modules/notes/src/connect.ts modules/notes/src/kept-format.ts modules/notes/src/library.ts
  modules/notes/src/markdown/compose.ts modules/notes/src/markdown/highlight.ts modules/notes/src/markdown/parse.ts
  modules/notes/src/markdown/serialize.ts modules/notes/src/markdown/widget.ts modules/notes/src/search.ts
  modules/notes/src/tidy.ts modules/notes/src/tools.ts modules/todo/src/domain.ts modules/todo/src/index.ts
  modules/todo/src/types.ts packages/core/src/conversations.ts packages/core/src/said.ts
  packages/module-kit/src/index.ts packages/server/src/pdf.ts packages/server/src/profiles.ts
  packages/server/src/recall.ts packages/server/src/speak.ts packages/server/src/turn-prompt.ts
  packages/server/voice/speak.py packages/ui/src/pages/mail/trim.ts packages/ui/src/pages/note/blocks.tsx
  packages/ui/src/pages/note/order.ts packages/ui/src/pages/note/study.ts packages/ui/src/shell/read.ts
  packages/ui/src/shell/say.ts packages/ui/src/shell/today.ts packages/words/src/dict.ts
  packages/words/src/markdown.ts packages/words/src/sections.ts scripts/robin-links-to-bookmarks.ts
`);
/** Tests of the two above. */
const TESTS = files(`
  modules/calendar/test/write.test.ts modules/goals/test/goals.test.ts modules/goals/test/old-names.test.ts
  modules/goals/test/start.test.ts modules/goals/test/tidy.test.ts modules/links/test/fetch.test.ts
  modules/links/test/links.test.ts modules/links/test/share-titles.test.ts modules/links/test/tree.test.ts
  modules/mail/test/mail.test.ts modules/mail/test/write.test.ts modules/notes/test/connect.test.ts
  modules/notes/test/draft.test.ts modules/notes/test/explain.test.ts modules/notes/test/layer.test.ts
  modules/notes/test/library.test.ts modules/notes/test/markdown.test.ts modules/notes/test/material.test.ts
  modules/notes/test/memory.test.ts modules/notes/test/merge.test.ts modules/notes/test/offer.test.ts
  modules/notes/test/tidy.test.ts modules/notes/test/widget.test.ts modules/todo/test/areas.test.ts
  modules/todo/test/todo.test.ts packages/core/test/automations.test.ts packages/core/test/recall.test.ts
  packages/core/test/said.test.ts packages/server/test/fixtures/turn-prompts.json packages/server/test/google.test.ts
  packages/server/test/pdf.test.ts packages/server/test/push.test.ts packages/server/test/reminders.test.ts
  packages/server/test/snapshots.test.ts packages/server/test/speak-cloud.test.ts packages/server/test/speak.test.ts
  packages/server/test/titles.test.ts packages/server/test/turn-prompt.test.ts packages/server/test/web.test.ts
  packages/server/test/worktree.test.ts packages/ui/e2e/notes-bold-quotes.e2e.mjs
  packages/ui/test/automation-receipts.test.ts packages/ui/test/calendar-name.test.ts packages/ui/test/failure.test.ts
  packages/ui/test/find.test.ts packages/ui/test/links.test.ts packages/ui/test/mail-text.test.ts
  packages/ui/test/matching.test.ts packages/ui/test/memory-receipts.test.ts packages/ui/test/note-chats.test.ts
  packages/ui/test/notes-ask.test.ts packages/ui/test/notes-order.test.ts packages/ui/test/notes-study.test.ts
  packages/ui/test/read.test.ts packages/ui/test/say.test.ts packages/ui/test/spoken.test.ts
  packages/ui/test/talk-time.test.ts packages/ui/test/today.test.ts packages/ui/test/todo-said.test.ts
  packages/ui/test/turn-facts.test.ts packages/words/test/i18n.test.ts packages/words/test/markdown.test.ts
  packages/words/test/sections.test.ts
`);
/** Whole folders: the browser tests look at the interface in both languages (their comments are in English all the
 * same); the other two put Chinese, as a user would say it, to a real model or a real speech engine. */
const FOLDERS = ["packages/ui/e2e/", "scripts/eval/", "scripts/voice-bench/"];

const walk = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
  if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist") return [];
  const path = join(folder, entry.name);
  return entry.isDirectory() ? walk(path) : TEXT.test(entry.name) ? [relative(ROOT, path).split("\\").join("/")] : [];
});
const chinese = ["packages", "modules", "scripts"].flatMap((folder) => walk(join(ROOT, folder)))
  .map((path) => ({ path, lines: readFileSync(join(ROOT, path), "utf8").split("\n").filter((line) => HAN.test(line)) }))
  .filter(({ lines }) => lines.length > 0);

test("Chinese is only in the files that need it", () => {
  const allowed = new Set([...WORDS, ...READS, ...TESTS]);
  const found = chinese.filter(({ path }) => !allowed.has(path) && !FOLDERS.some((folder) => path.startsWith(folder))).map(({ path, lines }) => `${path}: ${lines[0].trim().slice(0, 80)}`);
  assert.deepEqual(found, [], "Put these into English, or list the file above with the group it belongs to.");
});

test("the list has no file that is gone or is in English by now", () => {
  const has = new Set(chinese.map(({ path }) => path));
  assert.deepEqual([...WORDS, ...READS, ...TESTS].filter((path) => !has.has(path)), []);
});

test("comments are in English, but where they explain how Chinese is read", () => {
  const reads = new Set([...READS, ...TESTS]);
  const found = chinese.filter(({ path }) => !reads.has(path) && !path.startsWith("scripts/")).flatMap(({ path, lines }) => lines.filter((line) => /^\s*(?:\/\/|\/\*|\*|#)/.test(line)).map((line) => `${path}: ${line.trim().slice(0, 80)}`));
  assert.deepEqual(found, []);
});
