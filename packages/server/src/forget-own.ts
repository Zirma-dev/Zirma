/** What goes of the core's own things once an account is disconnected (docs/design/google-mcp.md §9), as each module does
 * with its own (module-kit `forget`): the automations, areas and preferences Zirma made, or gave other words, after
 * reading it. What was there before says again what it said; one the user has given words since is theirs, and stays. */
import {
  AreaError, automationName, deleteAutomation, eventsAbout, forgetEvents, latestEventSeq, listAreas, listAutomations, listPreferences, removePreference, saidBefore, updateArea, updateAutomation, updatePreference, userLocale, writtenSince,
  type CoreEvent, type Work, type World, type Written,
} from "@zirma/core";
import { removeArea, type ZirmaModule } from "@zirma/module-kit";

type Said = Record<string, string>;
interface Kind {
  /** What is there, with its words. */
  list(world: World): Array<{ id: string; title: string; now: Said }>;
  made: string;
  /** What an event says was changed of its words. */
  changes(event: CoreEvent): Record<string, [unknown, unknown] | undefined>;
  remove(world: World, id: string): void;
  say(world: World, id: string, was: Said): void;
}

const kindsOf = (modules: readonly ZirmaModule[]): Record<string, Kind> => ({
  automation: {
    list: (world) => listAutomations(world).map((one) => ({ id: one.id, title: automationName(one, userLocale(world)), now: { name: one.name ?? "", goal: one.goal ?? "" } })),
    made: "automation.created",
    changes: ({ kind, payload }) => { const { name, goal } = kind === "automation.updated" ? payload.changes as Record<string, [unknown, unknown] | undefined> : {} as never; return { name, goal }; },
    remove: deleteAutomation,
    // A sample that had no name of its own has none again.
    say: (world, id, { name, goal }) => { updateAutomation(world, id, { name: name || null, goal: goal || null }); },
  },
  area: {
    list: (world) => listAreas(world).map(({ id, name }) => ({ id, title: name, now: { name } })),
    made: "area.created",
    changes: ({ kind, payload }) => { const { name } = kind === "area.updated" ? payload.changes as { name?: string } : {}; return { name: name === undefined ? undefined : [(payload.was as Said).name, name] }; },
    remove: (world, id) => { removeArea(world, modules, id); },
    say: (world, id, was) => { updateArea(world, id, was); },
  },
  preference: {
    list: (world) => listPreferences(world).map(({ id, text }) => ({ id, title: text, now: { text } })),
    made: "preference.added",
    changes: ({ kind, payload }) => ({ text: kind === "preference.updated" ? [payload.was, payload.text] : undefined }),
    remove: (world, id) => { removePreference(world, id); },
    say: (world, id, { text }) => { updatePreference(world, id, text); },
  },
});

/** The core's own things, as a module that only forgets. */
export function ownThings(modules: readonly ZirmaModule[]): Pick<ZirmaModule, "id" | "forget"> {
  const kinds = kindsOf(modules);
  const entries = (world: World, work: Work) => Object.entries(kinds).flatMap(([name, kind]) => {
    const worded = (event: CoreEvent) => Object.values(kind.changes(event)).some(Boolean);
    const its = Map.groupBy(work.events.filter((event) => event.subject?.startsWith(`${name}:`) && (event.kind === kind.made || worded(event))), (event) => event.subject!);
    return its.size ? kind.list(world).flatMap((one) => { const ref = `${name}:${one.id}`, events = its.get(ref); return events ? [{ ...one, ref, kind, events, worded }] : []; }) : [];
  });
  return {
    id: "core",
    forget: {
      wrote: (world, work): Written[] => entries(world, work).map(({ ref, title }) => ({ ref, title })),
      take(world, work, refs) {
        world.tx(() => {
          for (const { ref, id, kind, events, now, worded } of entries(world, work)) {
            if (!refs.has(ref)) continue;
            const since = latestEventSeq(world);
            if (events.some((event) => event.kind === kind.made)) {
              if (writtenSince(world, work, ref, worded)) continue;
              kind.remove(world, id);
              forgetEvents(world, { subjects: [ref] });
              continue;
            }
            const was = Object.keys(now).map((field) => [field, saidBefore(events.flatMap((event) => kind.changes(event)[field] ? [kind.changes(event)[field]!] : []), now[field], Infinity)] as const);
            if (was.some(([, said]) => said === null)) continue;
            try { kind.say(world, id, Object.fromEntries(was) as Said); } catch (error) {
              // Another area has its name of before by now.
              if (error instanceof AreaError) continue;
              throw error;
            }
            forgetEvents(world, { seqs: [...events, ...eventsAbout(world, { after: since, subjects: [ref] })].map((event) => event.seq) });
          }
        });
      },
    },
  };
}
