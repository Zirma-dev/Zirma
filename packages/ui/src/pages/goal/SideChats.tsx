/** "Chats" in the side of an open goal (docs/design/desk.md §17.1, §17.3): every conversation of the goal but its main
 * thread, the one that said something last first. Folded away and out again as its notes and its links are. ＋ begins another
 * at once: there is nothing to choose. The main thread stays the one it is whatever is said in these (the user,
 * 2026-12-31: many different things are talked about, and they cannot all go in one). */
import { useState, type ReactNode } from "react";
import { t } from "../../i18n/index.ts";
import { holdItem } from "./drag.ts";
import { ActMenu } from "./Float.tsx";
import { groupRow, useFolds } from "./folds.ts";
import { besideOf, hasRoom, inUse, NEW_CHAT } from "./middle.ts";
import { ItemMark } from "./names.tsx";
import type { OpenGoal } from "./openGoal.ts";
import { SideGroup, SideRow } from "./Side.tsx";

/** One of a goal's conversations, as an item. `unread`: it answered since the user last looked at it. */
export interface GoalTalk { item: string; name: string; unread: boolean }
/** The conversations, the latest first, and what is done with one besides opening it. */
export interface ChatActs {
  list: readonly GoalTalk[];
  /** Begins another. */
  begin(): void;
  rename(item: string, name: string): void;
  archive(item: string): void;
  /** Why one could not be archived. */
  problem: ReactNode;
}

/** How many show before the older ones are asked for. */
const LATEST = 8;

export function SideChats({ opened, chats: { list, begin, rename, archive, problem }, tuck }: { opened: OpenGoal; chats: ChatActs; tuck(): void }) {
  const { goal, pool: { info }, middle } = opened;
  const used = inUse(middle), beside = besideOf(middle), blank = used === NEW_CHAT || beside === NEW_CHAT;
  const fold = useFolds()(groupRow(goal.id, "chat"), true);
  const [older, setOlder] = useState(false);
  const [menu, setMenu] = useState<{ talk: GoalTalk; by: HTMLElement } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const isOut = (item: string) => item === used || item === beside;
  // One that is out shows wherever it stands among them.
  const shown = older ? list : list.filter((one, at) => at < LATEST || isOut(one.item)), left = list.length - shown.length;
  const row = (talk: GoalTalk, more = true) => {
    const { item, name, unread } = talk;
    return (
      <SideRow key={item} depth={0} mark={<ItemMark item={item} info={info} />} name={name} current={used === item} lit={beside === item} onOpen={() => { opened.open(item); tuck(); }}
        end={unread && !isOut(item) && <span className="gl-new" role="img" aria-label={t("theme.main.new")} />}
        onDrag={more ? (event) => holdItem(event, item, name) : undefined} onMenu={more ? (by) => setMenu((was) => (was?.by === by ? null : { talk, by })) : undefined}
        naming={naming === item ? { label: t("nav.rename"), done: (said) => { setNaming(null); const to = said?.trim(); if (to && to !== name) rename(item, to); } } : undefined} />
    );
  };
  return (
    <SideGroup icon="chat" hue="zirma" name={t("page.chat")} add={t("conv.new")} onAdd={() => { begin(); tuck(); }} fold={fold} has={list.length > 0 || blank} lit={blank || list.some((one) => isOut(one.item))}>
      {blank && row({ item: NEW_CHAT, name: t("conv.new"), unread: false }, false)}
      {shown.map((one) => row(one))}
      {(left > 0 || older) && <SideRow depth={0} name={older ? t("desk.chats.fewer") : t("desk.chats.older", { n: left })} onOpen={() => setOlder(!older)} />}
      {problem && <p className="problem small" role="alert">{problem}</p>}
      {menu && (
        <ActMenu key={menu.talk.item} by={menu.by} label={menu.talk.name} onClose={() => setMenu(null)} acts={[
          ...(hasRoom(middle, menu.talk.item) ? [{ icon: "aside" as const, name: t("desk.beside"), run: () => opened.beside(menu.talk.item) }] : []),
          { icon: "write", name: t("chat.rename"), run: () => setNaming(menu.talk.item) },
          { icon: "archive", name: t("chat.archive"), run: () => archive(menu.talk.item) },
        ]} />
      )}
    </SideGroup>
  );
}
