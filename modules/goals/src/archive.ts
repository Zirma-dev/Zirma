/** Only automations enabled at the transition belong to the archive. */
import { listAutomations, partsOf, switchAutomation, type World } from "@zirma/module-kit";

const automationsOn = (world: World, goal: string): Set<string> =>
  new Set(partsOf(world, `goal:${goal}`).flatMap(({ part }) => (part.startsWith("automation:") ? [part.slice("automation:".length)] : [])));

export function stopForArchive(world: World, id: string): number {
  const on = automationsOn(world, id), running = listAutomations(world).filter((one) => on.has(one.id) && one.enabled);
  for (const { id: automation } of running) {
    switchAutomation(world, automation, false);
    world.db.prepare("INSERT OR IGNORE INTO goal_stopped (goal, automation) VALUES (?, ?)").run(id, automation);
  }
  return running.length;
}

/** The automations stopped with a folder go on, each from its next turn: those still on its goal. Says how many. */
export function startAgain(world: World, id: string): number {
  const were = new Set(world.db.prepare("SELECT automation FROM goal_stopped WHERE goal = ?").all(id).map((row) => row.automation as string)), on = automationsOn(world, id);
  const stopped = listAutomations(world).filter((one) => were.has(one.id) && on.has(one.id) && !one.enabled);
  for (const { id: automation } of stopped) switchAutomation(world, automation, true);
  world.db.prepare("DELETE FROM goal_stopped WHERE goal = ?").run(id);
  return stopped.length;
}
