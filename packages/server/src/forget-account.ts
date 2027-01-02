/** What the home node does once Google may no longer be read through an account: it was disconnected, Zirma's AI was shut
 * out of it, or Google ended the access (docs/design/google-mcp.md §9). The core clears the conversations and the changes
 * (core account-clear.ts), each module what it keeps (module-kit `forget`); this puts them in one step, and then again
 * after whatever was still reading has stopped, with the engine's own copies of the conversations.
 */
import { setTimeout as wait } from "node:timers/promises";
import { chatsThatRead, clearChanges, clearTold, isRunUnfinished, readsCleared, requestCancel, runsTold, workAfterReading, type EnginePort, type World, type Wrote } from "@zirma/core";
import type { ZirmaModule } from "@zirma/module-kit";
import type { GoogleKept } from "@zirma/protocol";

const STOPPED_YET_MS = 200;

export interface ForgetOptions {
  /** The pages' copies and the changes made there go too, not only what the AI was told. */
  pages: boolean;
  /** The user has said what of Zirma's writing goes, and is not asked about this account again. Otherwise that stays
   * listed until they disconnect it. */
  decided: boolean;
  /** What Zirma wrote that goes (`Wrote.ref`). */
  take?: readonly string[];
}
export interface Forgetting {
  /** What was to go and did not: the user has written there since, or it could not be reached. */
  stayed: Wrote[];
  /** The rest, for when nothing can read the account any more. A node that goes away before it is done does it at its
   * next start (cli.ts): the record that the account was read goes last. */
  finish(): Promise<void>;
}
export interface AccountForgetter {
  kept(account: string): GoogleKept;
  forget(account: string, options: ForgetOptions): Forgetting;
}

export function accountForgetter({ world, modules, engine, settled, log }: {
  world: World; modules: readonly ZirmaModule[]; engine: Pick<EnginePort, "forget">;
  /** Resolves once no module is in the middle of reading. */
  settled(): Promise<unknown>; log(message: string): void;
}): AccountForgetter {
  /** What a module answers, or `none` when it cannot now (the notes' folder is on a disk that is not there): the account
   * can be disconnected all the same. */
  const ask = <T>(module: ZirmaModule, none: T, question: () => T | undefined): T => {
    try { return question() ?? none; } catch (error) {
      log(`${module.id}: what was written after reading an account could not be looked at: ${error instanceof Error ? error.message : String(error)}`);
      return none;
    }
  };
  const wrote = (account: string): Wrote[] => {
    const work = workAfterReading(world, account);
    return work.runs.length ? modules.flatMap((module) => ask(module, [], () => module.forget?.wrote?.(world, work))) : [];
  };
  const clear = (account: string, pages: boolean) => {
    clearTold(world, account);
    if (!pages) return;
    for (const module of modules) module.forget?.account?.(world, account);
    clearChanges(world, account);
  };
  return {
    kept: (account) => ({ chats: chatsThatRead(world, account).filter((chat) => !chat.cleared).length, wrote: wrote(account) }),
    forget(account, { pages, decided, take = [] }) {
      const stayed = world.tx(() => {
        const refs = new Set(take), before = take.length ? wrote(account).filter(({ ref }) => refs.has(ref)) : [];
        if (before.length) {
          const work = workAfterReading(world, account);
          for (const module of modules) ask(module, undefined, () => void module.forget?.take?.(world, work, refs));
        }
        const left = new Set(before.length ? wrote(account).map(({ ref }) => ref) : []);
        for (const run of runsTold(world, account)) if (isRunUnfinished(world, run)) requestCancel(world, run);
        clear(account, pages);
        return before.filter(({ ref }) => left.has(ref));
      });
      return {
        stayed,
        async finish() {
          await settled();
          while (world.db.isOpen && runsTold(world, account).some((run) => isRunUnfinished(world, run))) await wait(STOPPED_YET_MS, undefined, { ref: false });
          if (!world.db.isOpen) return;
          await engine.forget?.(chatsThatRead(world, account).map((chat) => chat.id));
          world.tx(() => { clear(account, pages); readsCleared(world, account, decided); });
        },
      };
    },
  };
}
