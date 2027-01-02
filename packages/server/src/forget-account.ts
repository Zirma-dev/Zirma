/** What the home node does once Google may no longer be read through an account: it was disconnected, Zirma's AI was shut
 * out of it, or Google ended the access (docs/design/google-mcp.md §9). The core clears the conversations and the changes
 * (core account-clear.ts), each module what it keeps (module-kit `forget`); this puts them in one step, and then again
 * after whatever was still reading has stopped, with the engine's own copies of the conversations.
 *
 * It is for what was read until then. What is said in those conversations afterwards is not part of it, nor what is read
 * through an access given anew.
 */
import { setTimeout as wait } from "node:timers/promises";
import {
  chatsThatRead, clearChanges, clearTold, isRunUnfinished, outboundWaiting, proposalsMadeBy, readsCleared, requestCancel, runsSoFar, runsTold, settleWork, workAfterReading, workLeft, workTaken,
  type EnginePort, type Work, type World, type Wrote,
} from "@zirma/core";
import type { ZirmaModule } from "@zirma/module-kit";
import { ownThings } from "./forget-own.ts";
import type { GoogleKept, Stayed } from "@zirma/protocol";

const STOPPED_YET_MS = 200;

export interface ForgetOptions {
  /** The pages' copies and the changes made there go too, not only what the AI was told. */
  pages: boolean;
  /** The user has said what of Zirma's writing goes, and is not asked about this account again. Otherwise that stays
   * listed until they disconnect it. */
  decided: boolean;
  /** What Zirma wrote that goes (`Wrote.ref`), and what the user was shown and keeps. Of anything else nobody has said
   * whose it is: it stays, and is told to the same AI services as before. */
  take?: readonly string[];
  keep?: readonly string[];
}
export interface Forgetting {
  /** What was to go and did not: the user has written there since, or it could not be reached (`later`: then it goes once
   * it can be, `again`). */
  stayed: Stayed[];
  /** The rest, for when nothing can read the account any more. A node that goes away before it is done does it at its
   * next start (cli.ts): the record that the account was read goes last. */
  finish(): Promise<void>;
}
export interface AccountForgetter {
  kept(account: string): GoogleKept;
  forget(account: string, options: ForgetOptions): Forgetting;
  /** Takes what was to go and could not be reached then. */
  again(): void;
}

export function accountForgetter({ world, modules, engine, settled, connected, log }: {
  world: World; modules: readonly ZirmaModule[]; engine: Pick<EnginePort, "forget">;
  /** Resolves once no module is in the middle of reading. */
  settled(): Promise<unknown>;
  /** The account can be used now. After it was disconnected, that means it was connected again. */
  connected?(account: string): boolean;
  log(message: string): void;
}): AccountForgetter {
  /** What a module answers; null when it cannot now (the notes' folder is on a disk that is not there), which is not the
   * same as having nothing. The account can be disconnected all the same. */
  const ask = <T>(module: Pick<ZirmaModule, "id">, question: () => T): T | null => {
    try { return question(); } catch (error) {
      log(`${module.id}: what was written after reading an account could not be looked at: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  const keepers = [ownThings(modules), ...modules].filter((module) => module.forget?.wrote || module.forget?.take);
  /** What each module says Zirma wrote in this work. */
  const look = (work: Work) => keepers.map((module) => ({ module, wrote: work.runs.length ? ask(module, () => module.forget!.wrote?.(world, work) ?? []) : [] }));
  /** These things by every ref their words are kept by. */
  const allRefs = (seen: ReturnType<typeof look>, refs: ReadonlySet<string>) => seen.flatMap(({ wrote }) => (wrote ?? []).flatMap(({ ref, also = [] }) => (refs.has(ref) ? [ref, ...also] : [])));
  /** Takes these back. `stayed`: the user has written there since; `missed`: it could not be reached, so nobody knows. */
  const takeBack = (works: () => Work, take: readonly string[]): { stayed: Wrote[]; missed: string[] } => {
    const work = works(), refs = new Set(take), before = look(work), missed = new Set<string>();
    const also = new Set(allRefs(before, refs).filter((ref) => !refs.has(ref)));
    const asked = before.map(({ module, wrote }) => ({ module, its: wrote?.filter(({ ref }) => refs.has(ref)) ?? null }));
    const known = new Set(asked.flatMap(({ its }) => its?.map(({ ref }) => ref) ?? []));
    // Nobody claims it, and somebody could not answer: it may be theirs.
    if (asked.some(({ its }) => !its)) for (const ref of refs) if (!known.has(ref)) missed.add(ref);
    const tried = asked.map(({ module, its }) => ({ module, its, done: !known.size || ask(module, () => { module.forget?.take?.(world, work, refs, also); return true; }) !== null }));
    // What the log no longer says was done has been taken back.
    const after = new Map(look(works()).map(({ module, wrote }) => [module, wrote && new Set(wrote.map(({ ref }) => ref))]));
    const stayed: Wrote[] = [];
    for (const { module, its, done } of tried) {
      const left = after.get(module);
      for (const one of its ?? []) if (!done || !left) missed.add(one.ref); else if (left.has(one.ref)) stayed.push({ ref: one.ref, title: one.title });
    }
    return { stayed, missed: [...missed] };
  };
  const clear = (account: string, pages: boolean, upTo: number) => {
    clearTold(world, account, upTo);
    if (!pages) return;
    for (const module of modules) module.forget?.account?.(world, account);
    clearChanges(world, account);
  };
  return {
    kept(account) {
      const seen = look(workAfterReading(world, account));
      const unseen = seen.flatMap(({ module, wrote }) => (wrote ? [] : [module.id])), waiting = outboundWaiting(world, account, proposalsMadeBy(world, runsTold(world, account)).map(({ id }) => id));
      return {
        chats: chatsThatRead(world, account).length, wrote: seen.flatMap(({ wrote }) => (wrote ?? []).map(({ ref, title, said }) => ({ ref, title, ...(said ? { said } : {}) }))),
        ...(unseen.length ? { unseen } : {}), ...(waiting.ai || waiting.all ? { waiting } : {}),
      };
    },
    forget(account, { pages, decided, take = [], keep = [] }) {
      const upTo = runsSoFar(world), unfinished = () => runsTold(world, account, upTo).filter((run) => isRunUnfinished(world, run));
      const stayed = world.tx(() => {
        const works = () => workAfterReading(world, account), shown = decided ? allRefs(look(works()), new Set([...take, ...keep])) : [];
        const back = take.length ? takeBack(works, take) : { stayed: [], missed: [] };
        for (const run of unfinished()) requestCancel(world, run);
        clear(account, pages, upTo);
        // At once: a node that goes away before the rest is done does not know any more what was said.
        if (decided) settleWork(world, account, { shown, left: back.missed });
        return [...back.stayed, ...back.missed.map((ref) => ({ ref, title: ref.slice(ref.indexOf(":") + 1), later: true as const }))];
      });
      return {
        stayed,
        async finish() {
          await settled();
          do {
            while (world.db.isOpen && unfinished().length) await wait(STOPPED_YET_MS, undefined, { ref: false });
            if (!world.db.isOpen) return;
            await engine.forget?.(chatsThatRead(world, account, upTo));
            // One may have begun on the engine's copy meanwhile.
          } while (world.db.isOpen && unfinished().length);
          if (!world.db.isOpen) return;
          world.tx(() => {
            // Connected again in the meantime: its pages' copies and changes are the new access's.
            clear(account, pages && !connected?.(account), upTo);
            readsCleared(world, account, upTo);
            // With what was still being done meanwhile, of which the user was shown nothing.
            if (decided) settleWork(world, account, { shown: [] });
          });
        },
      };
    },
    again() {
      for (const [account, refs] of workLeft(world)) {
        world.tx(() => {
          const works = () => workAfterReading(world, account, true), all = look(works()), missed = new Set(takeBack(works, refs).missed);
          const taken = refs.filter((ref) => !missed.has(ref));
          workTaken(world, account, taken, allRefs(all, new Set(taken)));
        });
      }
    },
  };
}
