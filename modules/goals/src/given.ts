/** What Zirma puts on a goal, or takes off it, because the user said so outright (docs/design/desk.md §17.3): one of the
 * links they saved, or a page of their notes from outside the goal's folder. It is what they do themselves with ＋ and
 * "Take off this folder" in the goal's side, on the same list (benches.ts), and is there at once; what was only found
 * for a goal is shown to them instead (look.ts).
 *
 * Each is an event of the turn that did it, so the turn says it, and the user takes it back from there. What was taken off
 * says where it stood, to be put back there. */
import { leftOut, mayTell, recordDomainEvent, type World } from "@zirma/module-kit";
import { addItems, goalItems, takeItems } from "./benches.ts";
import { goalPages } from "./domain.ts";
import { known, namedBy, type LookIn } from "./look.ts";
import { itemTold, ownRefs } from "./told.ts";
import { isOwn, sameItem, sameUrl, stoodOn, type BenchItem, type GoalSummary, type ItemPut, type ItemTaken } from "./types.ts";

export const ITEM_PUT = "goal.item_put", ITEM_TAKEN = "goal.item_taken";

const isAddress = (ref: string) => /^https?:\/\//i.test(ref);
const BARE_HOST = /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i;
/** What a reference names: a link by its address, which may be said without its scheme, else a page by its path. */
function itemNamed(said: string): BenchItem {
  const ref = namedBy(said);
  if (isAddress(ref)) return { kind: "web", url: ref };
  return ref === said.trim() && BARE_HOST.test(ref) ? { kind: "web", url: `https://${ref}` } : { kind: "page", page: ref };
}
/** Whether what is to be put on a goal, or taken off, is a link or a page: anything but a todo or an automation. */
export const isItemRef = (part: string): boolean => !/^(todo|automation):/.test(part.trim());

/** What the user has by this item, with its name; null when it is none of their links or notes. */
function theirsBy(world: World, where: LookIn, goal: GoalSummary, item: BenchItem): { item: BenchItem; name: string } | null {
  const all = known(world, where, goal);
  if (item.kind === "page") { const page = all.get(item.page); return page && !isAddress(page.ref) ? { item, name: page.name } : null; }
  if (item.kind !== "web") return null;
  const link = all.get(item.url) ?? [...all.values()].find((one) => isAddress(one.ref) && sameUrl(one.ref, item.url));
  return link ? { item: { kind: "web", url: link.ref }, name: link.name } : null;
}
const FOLDER_PAGE = "That page is in the goal's own folder, so it is the goal's by being there.";

/** Puts it on the goal, after what it has. Answers what the model reads back. */
export function putItem(world: World, where: LookIn, goal: GoalSummary, said: string): string {
  const named = itemNamed(said);
  if (isOwn(named, goal.folder)) return FOLDER_PAGE;
  const theirs = theirsBy(world, where, goal, named);
  if (!itemTold(world, theirs?.item ?? named)) return ["Not put on it.", ...leftOut(1, named.kind === "web" ? "link" : "page")].join(" ");
  if (!theirs) return named.kind === "web"
    ? "Not put on it: that address is not among the user's links. Save it with link_save, then put it on the goal by the address it was saved with."
    : "Not put on it: there is no such page in the user's notes. Name a page as page:<path>, a link by its address.";
  const { item, name } = theirs, { kept } = goalItems(world, where.notes.library(world).library, goal.id);
  if (kept.some((one) => sameItem(one, item))) return `“${goal.name}” has “${name}” already.`;
  world.tx(() => {
    addItems(world, where.notes, goal.id, { list: "kept", items: [item] });
    recordDomainEvent(world, { kind: ITEM_PUT, sameWords: true, subject: `goal:${goal.id}`, payload: { goal: goal.id, folder: goal.name, page: goalPages(world, goal.id).overview, item, name } satisfies ItemPut });
  });
  return `Put “${name}” on “${goal.name}”: it is among its ${item.kind === "web" ? "links" : "notes"} now, and the user sees that.`;
}

/** Takes it off the goal; the link or the page itself stays. Answers what the model reads back. */
export function takeItem(world: World, where: LookIn, goal: GoalSummary, said: string): string {
  const named = itemNamed(said);
  if (isOwn(named, goal.folder)) return `${FOLDER_PAGE} It is moved elsewhere or deleted in the notes, not taken off.`;
  const lists = goalItems(world, where.notes.library(world).library, goal.id);
  const kept = stoodOn(lists.kept, named), hand = stoodOn(lists.hand, named);
  if (!kept) return `“${goal.name}” has no such link or page. Name a page as page:<path>, a link by its address, as the goal lists it.`;
  const { overview } = goalPages(world, goal.id);
  const { item } = kept, told = itemTold(world, item) && (!overview || mayTell(world, ...ownRefs(overview))), name = item.name || theirsBy(world, where, goal, item)?.name || (item.kind === "web" ? item.url : item.kind === "page" ? item.page : "");
  world.tx(() => {
    takeItems(world, where.notes, goal.id, { list: "kept", items: [item] });
    recordDomainEvent(world, { kind: ITEM_TAKEN, sameWords: true, subject: `goal:${goal.id}`, payload: { goal: goal.id, folder: goal.name, page: overview, item, name, kept, ...(hand ? { hand } : {}) } satisfies ItemTaken });
  });
  return `Took “${told ? name : said.trim()}” off “${goal.name}”. The ${item.kind === "web" ? "link" : "page"} itself stays where it is.`;
}
