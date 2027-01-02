/** What a model is told of the user's mail, and the sending of what it wrote (docs/design/google-mcp.md §2). Google lets
 * an app's AI at Gmail only through its MCP server, so mail is asked of it there each time, with the access the user
 * gave Zirma's AI; it is never taken from the mirror, which is for the pages, nor written into it. A mailbox that
 * could not be read is said to be unread, never to have nothing.
 *
 * From the mirror comes only what that server cannot know or would have to be asked mailbox by mailbox: what the user
 * has read here, and which mailbox an id is in.
 */
import {
  aiMay, AI_SWITCH, deliveryState, readAccounts, Refused, ServiceAsks, ServiceError, unreadWords,
  type Delivered, type GoogleAiSession, type ModuleServices, type Outbound, type ToolReach, type Unread, type World,
} from "@zirma/module-kit";
import { mailboxNamed, mailboxesHolding, mailSources } from "./index.ts";
import { tidyText } from "./text.ts";
import type { MailCategory, SendInput } from "./types.ts";

/** A message as Google's server for an AI sends it. */
interface AiMessage {
  id?: string; threadId?: string; sender?: string; toRecipients?: string[]; ccRecipients?: string[];
  addressDisplayNames?: Array<{ displayName?: string; emailAddress?: string }>;
  subject?: string; snippet?: string; date?: string; labelIds?: string[]; plaintextBody?: string; attachments?: Array<{ filename?: string }>;
}
/** A message as a model may be told it. */
export interface SeenMessage {
  id: string; account: string; threadId: string; from: string; fromEmail: string; to: string[]; subject: string; snippet: string; body: string;
  receivedAt: string; unread: boolean; category: MailCategory; attachments: string[];
}
export interface MailQuestion { unread?: boolean; saved?: boolean; important?: boolean; from?: string; search?: string; everything?: boolean; limit: number }

/** The server sends at most this many threads at a time. */
const MAX_THREADS = 50;
const READS = ["mailRead"];
const CATEGORIES: Readonly<Record<string, MailCategory>> = { CATEGORY_PROMOTIONS: "promotions", CATEGORY_SOCIAL: "social", CATEGORY_UPDATES: "updates", CATEGORY_FORUMS: "forums" };

function seen(message: AiMessage, account: string): SeenMessage {
  const named = (address: string) => message.addressDisplayNames?.find((one) => one.emailAddress?.toLowerCase() === address.toLowerCase())?.displayName?.trim();
  const fromEmail = (message.sender ?? "").trim(), labels = message.labelIds ?? [];
  return {
    id: message.id!, account, threadId: message.threadId ?? message.id!, from: named(fromEmail) || fromEmail, fromEmail,
    to: [...(message.toRecipients ?? []), ...(message.ccRecipients ?? [])], subject: message.subject?.trim() || "(no subject)", snippet: tidyText(message.snippet ?? "").replace(/\s+/g, " ").trim(),
    body: tidyText(message.plaintextBody ?? ""), receivedAt: message.date ?? "", unread: labels.includes("UNREAD"),
    category: CATEGORIES[labels.find((label) => label in CATEGORIES) ?? ""] ?? "primary",
    attachments: (message.attachments ?? []).flatMap((one) => (one.filename ? [one.filename] : [])),
  };
}

/** Words for Gmail's search, with nothing in them it would take for an operator. */
const words = (text: string) => text.replace(/[(){}":]/g, " ").replace(/(^|\s)[-+]+/g, "$1").replace(/\s+/g, " ").trim();
const inInbox = (question: MailQuestion) => !question.saved && !question.important;
export function gmailQuery(question: MailQuestion): string {
  const from = words(question.from ?? "");
  return [
    ...(inInbox(question) ? ["in:inbox", ...(question.everything ? [] : ["category:primary"])] : []),
    ...(question.saved ? ["is:starred"] : []), ...(question.important ? ["is:important"] : []), ...(question.unread ? ["is:unread"] : []),
    ...(from ? [`from:(${from})`] : []), words(question.search ?? ""),
  ].filter(Boolean).join(" ");
}

/** What was asked for, of one mailbox. The server answers with whole threads, in which not every message is one that
 * was asked for. */
async function search(world: World, session: GoogleAiSession, account: string, question: MailQuestion): Promise<SeenMessage[]> {
  const answer = await session.call("search_threads", { query: gmailQuery(question), pageSize: Math.min(question.limit, MAX_THREADS) });
  const readHere = new Set(world.db.prepare("SELECT id FROM mail_messages WHERE account = ? AND read_in_alfred = 1").all(account).map((row) => row.id as string));
  const from = words(question.from ?? "").toLowerCase().split(" ").filter(Boolean);
  const wanted = (message: AiMessage) => {
    const labels = message.labelIds ?? [];
    return (!inInbox(question) || labels.includes("INBOX")) && (!question.saved || labels.includes("STARRED")) && (!question.important || labels.includes("IMPORTANT")) && (!question.unread || labels.includes("UNREAD"));
  };
  return ((answer.threads as Array<{ messages?: AiMessage[] }> | undefined) ?? [])
    .flatMap((thread) => (thread.messages ?? []).filter((message) => message.id && wanted(message)).map((message) => seen(message, account)))
    .map((message) => (readHere.has(message.id) ? { ...message, unread: false } : message))
    .filter((message) => (!question.unread || message.unread) && from.every((word) => `${message.from} ${message.fromEmail}`.toLowerCase().includes(word)));
}

/** The user's mail as it is now, newest first, and the mailboxes that were not read. */
export async function searchMail(world: World, reach: ToolReach, accounts: readonly string[], question: MailQuestion): Promise<{ messages: SeenMessage[]; unread: Unread[] }> {
  const { read, unread } = await readAccounts(reach, "gmail", accounts, READS, (session, account) => search(world, session, account, question));
  return { messages: read.flat().sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, question.limit), unread };
}

/** The message a run means by its id, as Gmail has it now, in the mailbox it names if it names one. An id that two
 * mailboxes hold is not guessed at: the run is told to say which (`how`: the parameter that says it). Refused when
 * there is none, or its mailbox was not read. */
export async function messageNow(world: World, reach: ToolReach, id: string, mailbox?: string, how = "mailbox"): Promise<SeenMessage> {
  const readable = mailSources(world).filter((source) => source.canRead);
  const holding = mailbox?.trim() ? [mailboxNamed(world, mailbox).account] : mailboxesHolding(world, id);
  if (holding.length > 1) {
    const named = readable.filter((source) => holding.includes(source.account)).map((source) => `${source.name} <${source.account}>`).join(", ");
    throw new Refused("invalid", `Message ${id} is in more than one mailbox (${named}): say which with ${how}.`);
  }
  // One the page does not show is looked for everywhere.
  const { read, unread } = await readAccounts(reach, "gmail", holding.length ? holding : readable.map((source) => source.account), READS, async (session, account) => {
    try {
      const message = await session.call("get_message", { messageId: id, messageFormat: "PLAIN_TEXT" }) as AiMessage;
      if (message.id !== id) throw new ServiceError("unavailable", "Google returned an incomplete response");
      return seen(message, account);
    } catch (error) {
      if (error instanceof ServiceError && (error.status === 400 || error.status === 404)) return null;
      throw error;
    }
  });
  const [found] = read.filter((one) => one !== null);
  if (found) return found;
  throw new Refused("missing", unread.length ? unread.map((one) => unreadWords(one, "mail")).join(" ") : `No message ${id}. Use mail_list.`);
}

export const NO_SEND_BY_AI = `The user has not let you send from this account. Tell them they can turn on ${AI_SWITCH} for it in Settings → Accounts; meanwhile you can show the draft in the conversation.`;

/** Whether an email is the AI's: the user accepted it in a proposal. What they write and send on the Mail page is theirs. */
export const byAi = (outbound: Outbound): boolean => outbound.proposalId !== null;

/** Sends one email Zirma's AI wrote and the user accepted. Like any email it is not safe to send again: what is not
 * plainly a refusal is left for the queue to call unknown. */
export async function sendByAi(outbound: Outbound, services: ModuleServices, notLetIn: string, signal?: AbortSignal): Promise<Delivered> {
  const input = outbound.payload as SendInput;
  if (!services.googleAi || !aiMay(services, input.account, "mailSend")) return { state: "failed", error: notLetIn };
  let sending = false;
  try {
    return await services.googleAi.open(input.account, "gmail", async (session) => {
      sending = true;
      const made = await session.call("send_message", {
        to: input.to, ...(input.cc.length ? { cc: input.cc } : {}), subject: input.subject, body: input.body, includeSignature: false,
        ...(input.replyTo ? { replyThreadId: input.replyTo.threadId } : {}),
      }, outbound);
      if (typeof made.id !== "string" || !made.id.trim()) return { state: "unclear", error: "No Gmail message ID. Check Sent before sending again." };
      return { state: "done", result: { id: made.id, threadId: made.threadId } };
    }, signal);
  } catch (error) {
    if (error instanceof ServiceAsks || !(error instanceof ServiceError)) throw error;
    if (!sending || (error.status !== undefined && deliveryState(error.status, false) === "failed")) return { state: "failed", error: error.message.slice(0, 300) };
    throw error;
  }
}
