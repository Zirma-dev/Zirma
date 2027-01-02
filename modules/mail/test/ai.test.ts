/** What a run is told of the mail (docs/design/google-mcp.md §2): asked of Google's server for an AI as it is now, and a
 * mailbox that was not read said to be unread. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { CORE_MIGRATIONS, openWorld, type World } from "@zirma/core";
import { invokeOp, ServiceError, type GoogleService } from "@zirma/module-kit";
import { gmailQuery } from "../src/ai.ts";
import { mailModule, syncMail } from "../src/index.ts";
import { aiOver, asked } from "./google-ai.ts";

function message(id: string, from: string, subject: string, labels: string[], hour: number) {
  return { id, threadId: `t-${id}`, labelIds: labels, snippet: `about ${subject}`, internalDate: String(Date.UTC(2026, 10, 19, hour)),
    payload: { mimeType: "text/plain", headers: [{ name: "From", value: from }, { name: "To", value: "me@example.com" }, { name: "Subject", value: subject }], body: { data: Buffer.from(`Text of ${subject}`).toString("base64url") } } };
}
const BOX = [message("m1", "Leo <leo@studio.example>", "Contract", ["INBOX", "UNREAD"], 3), message("m2", "Ana <ana@example.com>", "Dinner", ["INBOX"], 2)];
function gmail(box = BOX, emails = ["me@example.com"]): GoogleService {
  return {
    accounts: () => emails.map((email) => ({ email, capabilities: ["mailRead", "mailSend"] })),
    async session() {
      return {
        async send() { throw new Error("nothing is sent in this test"); },
        async get(url) {
          const { pathname, searchParams } = new URL(url);
          if (pathname.endsWith("/messages")) return { messages: box.filter((one) => !/is:unread/.test(searchParams.get("q") ?? "") || one.labelIds.includes("UNREAD")).filter(() => !/is:(starred|important)/.test(searchParams.get("q") ?? "")).map(({ id }) => ({ id })) };
          return box.find((one) => one.id === pathname.split("/messages/")[1]) ?? {};
        },
      };
    },
  };
}
async function world(t: TestContext, google = gmail()): Promise<World> {
  const w = openWorld(":memory:", [...CORE_MIGRATIONS, ...mailModule.migrations]);
  t.after(() => w.close());
  await syncMail(w, { google });
  return w;
}

test("what is asked of Gmail's search: the primary inbox unless more is wanted, and no operators from the words", () => {
  assert.equal(gmailQuery({ limit: 20 }), "in:inbox category:primary");
  assert.equal(gmailQuery({ limit: 20, everything: true, unread: true }), "in:inbox is:unread");
  assert.equal(gmailQuery({ limit: 20, saved: true, search: "lease" }), "is:starred lease");
  assert.equal(gmailQuery({ limit: 20, important: true, from: "Leo Chen" }), "is:important from:(Leo Chen)");
  assert.equal(gmailQuery({ limit: 20, from: "x) OR (in:anywhere", search: "-is:unread {a \"b" }), "in:inbox category:primary from:(x OR in anywhere) is unread a b");
});

test("the mail is told as Gmail has it now, whatever the page last read; what was read in Zirma is not unread", async (t) => {
  const w = await world(t), now = [message("m3", "Dean <dean@school.example>", "Thesis", ["INBOX", "UNREAD"], 5), ...BOX];
  const googleAi = aiOver(gmail(now));
  invokeOp(w, [mailModule], { op: "mail.mark_read", requestId: "r1", input: { account: "me@example.com", id: "m1" } });
  const { text } = await asked(w, googleAi, "mail_list", {});
  assert.deepEqual(text.split("\n").map((line) => line.replace(/^\[(\w+)\] .* · (\w+)( \(unread\))? — .*$/, "$1 $2$3")), ["m3 Thesis (unread)", "m1 Contract", "m2 Dinner"]);
  assert.doesNotMatch((await asked(w, googleAi, "mail_list", { unread: true })).text, /Contract/);
  // One the page does not have yet is read all the same.
  assert.match((await asked(w, googleAi, "mail_read", { id: "m3" })).text, /^From: Dean <dean@school\.example>\n(.*\n)*\nText of Thesis$/);
});

test("a mailbox the AI is not let in to, or that cannot be read, is said to be unread, and nothing of it is told", async (t) => {
  const two = gmail(BOX, ["me@example.com", "work@example.com"]), w = await world(t, two);
  const off = aiOver(two, { capabilities: [] });
  const said = (await asked(w, off, "mail_list", { mailbox: "me@example.com" })).text;
  assert.match(said, /\nNot read: me@example\.com\. The user has not let you see this account's mail; they can turn on “Let Zirma see and change it” for it in Settings → Accounts\.$/);
  assert.deepEqual(off.calls, [], "not even asked");
  for (const googleAi of [off, null]) assert.match((await asked(w, googleAi, "mail_read", { id: "m1", mailbox: "me@example.com" })).text, /^Not read: me@example\.com\./);

  const down = aiOver(two, { down: new ServiceError("unavailable", "Google answered 503", 503) });
  const list = await asked(w, down, "mail_list", {});
  assert.match(list.text, /Not read: me@example\.com \(Google answered 503\)\./);
  assert.ok(!/Contract|No mail matches/.test(said + list.text));
  assert.equal(list.sources, null, "a mailbox that was not read is not recorded as read");
});
