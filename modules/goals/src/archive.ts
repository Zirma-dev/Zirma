/** Only automations enabled at the transition belong to the archive, and each only until the user switches it themself. */
import { eventsAbout, latestEventSeq, listAutomations, partsOf, switchAutomation, type World } from "@zirma/module-kit";

const automationsOn = (world: World, goal: string): Set<string> =>
  new Set(partsOf(world, `goal:${goal}`).flatMap(({ part }) => (part.startsWith("automation:") ? [part.slice("automation:".length)] : [])));

export function stopForArchive(world: World, id: string): number {
  const on = automationsOn(world, id), running = listAutomations(world).filter((one) => on.has(one.id) && one.enabled);
  for (const { id: automation } of running) {
    switchAutomation(world, automation, false);
    world.db.prepare("INSERT OR REPLACE INTO goal_stopped (goal, automation, seq) VALUES (?, ?, ?)").run(id, automation, latestEventSeq(world));
  }
  return running.length;
}

/** Whether an automation was switched since a point in the log. One stopped before that point was kept (null) is not known
 * to have been. */
function switchedSince(world: World, automation: string, seq: number | null): boolean {
  for (let after = seq; after !== null;) {
    const events = eventsAbout(world, { after, subjects: [`automation:${automation}`], limit: 500 });
    if (events.some((event) => event.kind === "automation.toggled")) return true;
    after = events.length === 500 ? events.at(-1)!.seq : null;
  }
  return false;
}

/** The automations stopped with a folder go on, each from its next turn: those still on its goal, that nobody has
 * switched since. Says how many. */
export function startAgain(world: World, id: string): number {
  const rows = world.db.prepare("SELECT automation, seq FROM goal_stopped WHERE goal = ?").all(id) as Array<{ automation: string; seq: number | null }>;
  const were = new Set(rows.filter((row) => !switchedSince(world, row.automation, row.seq)).map((row) => row.automation)), on = automationsOn(world, id);
  const stopped = listAutomations(world).filter((one) => were.has(one.id) && on.has(one.id) && !one.enabled);
  for (const { id: automation } of stopped) switchAutomation(world, automation, true);
  world.db.prepare("DELETE FROM goal_stopped WHERE goal = ?").run(id);
  return stopped.length;
}
