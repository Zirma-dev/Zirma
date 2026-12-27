import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORE_MIGRATIONS, openWorld } from "@zirma/core";
import { invokeOp } from "@zirma/module-kit";
import { classify, linksModule, listClips, MIGRATIONS, nameFromUrl, parseLinkPaste, recordPage, recordPageFailure, saveClip, updateClip } from "../src/index.ts";

const bili = "https://www.bilibili.com/video/BV1KoW16NEBf";
const xhs = "http://xhslink.com/o/8LS7KAWdiJU";
const title = "[Agent memory] Anthropic shows Claude's memory design: reviewing records with Dreaming, fixing notes";
const ok = <T extends object>(result: T | { error: string }): T => { assert.ok(!("error" in result)); return result as T; };

test("a pasted share distinguishes its platform-supplied title from personal notes", () => {
  assert.deepEqual(parseLinkPaste(`[${title}-bilibili] ${bili}`), { url: bili, title });
  assert.deepEqual(parseLinkPaste(`My [project] files 【${title}-哔哩哔哩】 ${bili} read on Friday`), { url: bili, title, note: "My [project] files read on Friday" });
  assert.deepEqual(parseLinkPaste(`【A walk-哔哩哔哩】 ${bili}。`), { url: bili, title: "A walk" });
  assert.deepEqual(parseLinkPaste(`37 【A walk - by the sea - Mia | 小红书 - 你的生活兴趣社区】 😆 XaC032u9 😆 ${xhs}，复制本条信息，打开【小红书】App查看精彩内容！ go tomorrow`),
    { url: xhs, title: "A walk - by the sea", note: "go tomorrow" });
  assert.deepEqual(parseLinkPaste(`【A walk - 小红书】 ${xhs}`), { url: xhs, title: "A walk" });
  for (const url of [bili, xhs]) {
    assert.deepEqual(parseLinkPaste(url), { url });
    assert.deepEqual(parseLinkPaste(`【My own note】 ${url}`), { url, note: "【My own note】" });
  }
  const caption = "Reading this note I thought of a project about art practice. ".repeat(10).trim();
  assert.deepEqual(parseLinkPaste(caption + " " + xhs), { url: xhs, note: caption });
  assert.equal(parseLinkPaste(`Go over [${title}-bilibili] https://example.org/a`)?.title, undefined);
  assert.equal(nameFromUrl(bili), "bilibili.com");
  assert.equal(nameFromUrl(xhs), "xhslink.com");
  assert.equal(classify("https://www.rednote.com/explore/abc").platform, "xiaohongshu");
});

test("the same saved clip prefers a given title, then a public page title, then a recognized share", (t) => {
  const w = openWorld(":memory:", [...CORE_MIGRATIONS, ...MIGRATIONS]);
  t.after(() => w.close());
  const { clip } = ok(saveClip(w, { url: bili, note: "Read next week", topic: "Book club" }));
  const legacy = ok(saveClip(w, { url: "https://b23.tv/legacy", note: `[${title}-bilibili] My reason` })).clip;
  assert.deepEqual([legacy.title, legacy.titleSource, legacy.note], [title, "share", "My reason"]);
  const named = ok(saveClip(w, { url: "https://b23.tv/named", title: "Mine", note: `[${title}-bilibili] My reason` })).clip;
  assert.deepEqual([named.title, named.titleSource, named.note], ["Mine", "given", "My reason"]);
  invokeOp(w, [linksModule], { op: "link.save", requestId: "share1", input: { url: bili, sharedTitle: title } });
  const read = () => listClips(w).find(c => c.id === clip.id)!;
  assert.deepEqual([read().id, read().title, read().titleSource, read().note], [clip.id, title, "share", "Read next week"]);
  recordPageFailure(w, clip.id, "status", false);
  assert.equal(read().title, title);
  recordPage(w, clip.id, { url: bili, title: "The page's own title" });
  assert.deepEqual([read().title, read().titleSource], ["The page's own title", "page"]);
  ok(saveClip(w, { url: bili, sharedTitle: "The forwarded title" }));
  assert.equal(read().title, "The page's own title");
  ok(updateClip(w, clip.id, { title: "My chosen title", state: "seen" }));
  recordPage(w, clip.id, { url: bili, title: "Updated by the site" });
  assert.deepEqual([read().title, read().titleSource, read().note, read().state], ["My chosen title", "given", "Read next week", "seen"]);
});

test("upgrading existing shares preserves the watch list, genuine notes, manual titles and usable covers", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "alfred-link-title-upgrade-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "world.sqlite");
  const old = openWorld(path, [...CORE_MIGRATIONS, ...MIGRATIONS.filter(m => m.id !== "link:5")]);
  const insert = old.db.prepare(`INSERT INTO link_items(id, kind, url, title, title_source, platform, type, site, note, state, saved_at, fetch)
    VALUES (?, 'clip', ?, ?, ?, ?, ?, 'site', ?, 'seen', '2026-01-01', 'done')`);
  insert.run("bili", bili, "bilibili.com · BV1KoW16NEBf", "url", "bilibili", "video", `[${title}-bilibili] Read at the weekend`);
  insert.run("red", xhs, "xhslink.com · 8LS7KAWdiJU", "url", "xiaohongshu", "post", null);
  insert.run("given", "https://b23.tv/named", "A title of my own", "given", "bilibili", "video", "Why it was saved");
  insert.run("page", "https://b23.tv/page", "The page's title", "page", "bilibili", "video", "[A name found in the share-bilibili]");
  insert.run("web", "https://example.org/article", "example.org · article", "url", "web", "article", "A plain note");
  const saveCover = old.db.prepare("INSERT INTO link_covers(clip_id, bytes, checked_at) VALUES (?, ?, 1234)");
  saveCover.run("bili", null);
  saveCover.run("given", Buffer.of(33));
  old.close();

  const current = openWorld(path, [...CORE_MIGRATIONS, ...MIGRATIONS]);
  t.after(() => current.close());
  const by = (id: string) => listClips(current).find(c => c.id === id)!;
  const repaired = by("bili");
  assert.deepEqual([repaired.title, repaired.titleSource, repaired.note, repaired.state, repaired.url, repaired.fetch, repaired.savedAt],
    [title, "share", "Read at the weekend", "seen", bili, "pending", "2026-01-01"]);
  assert.deepEqual([by("red").title, by("red").note, by("red").url, by("red").fetch], ["xhslink.com", undefined, xhs, "pending"]);
  assert.deepEqual([by("given").title, by("given").note, by("given").fetch], ["A title of my own", "Why it was saved", "done"]);
  assert.deepEqual([by("page").title, by("page").note, by("page").fetch], ["The page's title", undefined, "done"]);
  assert.deepEqual([by("web").title, by("web").note, by("web").fetch], ["example.org · article", "A plain note", "done"]);
  assert.equal(current.db.prepare("SELECT checked_at FROM link_covers WHERE clip_id='bili'").get()?.checked_at, 0);
  assert.deepEqual([...current.db.prepare("SELECT bytes FROM link_covers WHERE clip_id='given'").get()!.bytes as Uint8Array], [33]);
});
