/** What goes from the links once an account is disconnected (module-kit `forget`, docs/design/google-mcp.md §9): of what
 * Zirma saved, named or noted after reading it, whatever the user does not keep. What it made goes, with what was recorded
 * of it; what it gave other words says again what it said. What the user has given words since is theirs, and stays. */
import { addressRef, forgetEvents, recordDomainEvent, saidBefore, writtenSince, type CoreEvent, type Work, type World, type Written } from "@zirma/module-kit";
import { clipTitle, listTopics, removeLink, removeTopic } from "./domain.ts";

/** One thing this work made or reworded: the changes of each of its words, oldest first, by column. */
interface Entry extends Written { made: boolean; now: Record<string, string | undefined>; changes: Record<string, [unknown, unknown][]>; upTo?: number }
type Changes = Record<string, [unknown, unknown] | undefined>;

const MADE = new Set(["link.saved", "link.pinned", "link.topic_added"]);
/** What an event says was changed of a thing's words, by column. */
function wordsOf({ kind, payload }: CoreEvent): Changes {
  if (kind === "link.changed") { const { title, note } = payload.changes as Changes; return { title, note }; }
  if (kind === "link.renamed") return { title: [payload.was, payload.title] };
  if (kind === "link.topic_changed") return payload.was === payload.name ? {} : { name: [payload.was, payload.name] };
  return {};
}
const worded = (event: CoreEvent) => Object.values(wordsOf(event)).some(Boolean);

function entriesIn(world: World, work: Work): Entry[] {
  const item = world.db.prepare("SELECT kind, title, title_source, shared_title, url, note FROM link_items WHERE id = ?"), topics = new Map(listTopics(world).map((topic) => [topic.id, topic.name]));
  // A site that was there and is pinned again, or only filed, has no new words, and no `made`.
  const touched = new Set(work.events.flatMap((event) => (event.subject && (MADE.has(event.kind) && event.payload.again !== true || worded(event)) ? [event.subject] : [])));
  return [...touched].flatMap((ref): Entry[] => {
    const its = work.events.filter((event) => event.subject === ref), id = ref.slice(ref.indexOf(":") + 1);
    const made = its.some((event) => MADE.has(event.kind) && event.payload.again !== true);
    const changes: Entry["changes"] = {};
    for (const event of its) for (const [column, change] of Object.entries(wordsOf(event))) if (change) (changes[column] ??= []).push(change);
    if (ref.startsWith("link-topic:")) {
      const name = topics.get(id);
      return name === undefined ? [] : [{ ref, title: name, made, now: { name }, changes, upTo: Infinity }];
    }
    const found = item.get(id);
    return found ? [{ ref, title: clipTitle(found).title, also: [addressRef(found.url as string)], made, now: { title: found.title as string, note: (found.note as string | null) ?? undefined }, changes }] : [];
  });
}

export const wroteLinks = (world: World, work: Work): Written[] => entriesIn(world, work).map(({ ref, title, also }) => ({ ref, title, ...(also ? { also } : {}) }));

export function takeLinks(world: World, work: Work, refs: ReadonlySet<string>): void {
  world.tx((db) => {
    let count = 0;
    for (const { ref, made, now, changes, upTo } of entriesIn(world, work)) {
      if (!refs.has(ref)) continue;
      const id = ref.slice(ref.indexOf(":") + 1), topic = ref.startsWith("link-topic:");
      if (made) {
        if (writtenSince(world, work, ref, worded)) continue;
        if (topic) removeTopic(world, id); else removeLink(world, id);
        forgetEvents(world, { subjects: [ref] });
      } else {
        const was = Object.entries(changes).map(([column, one]) => [column, saidBefore(one, now[column], upTo)] as const);
        if (was.some(([, said]) => said === null)) continue;
        for (const [column, said] of was) {
          db.prepare(`UPDATE ${topic ? "link_topics" : "link_items"} SET ${column} = ? WHERE id = ?`).run(said || null, id);
        }
        forgetEvents(world, { seqs: work.events.filter((event) => event.subject === ref).map((event) => event.seq) });
      }
      count += 1;
    }
    if (count) recordDomainEvent(world, { kind: "link.forgotten", subject: "link:forgotten", payload: { count } });
  });
}
