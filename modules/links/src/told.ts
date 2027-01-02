/** What of the links a model is told (docs/design/google-mcp.md §3). A link Zirma saved, or a category it named, knowing
 * something of a guarded account is not there for an AI service that may not be told of that account (core `mayTell`);
 * what is filed under such a category still is, with the category unnamed. */
import { inSight, mayTell, type World } from "@zirma/module-kit";
import { formatClip, listClips, listTopics } from "./domain.ts";
import { topicChain, topicPath, topicTree } from "./tree.ts";
import type { Clip, Topic } from "./types.ts";

export const linkRefs = (item: { id: string }): string[] => [`link:${item.id}`];
export const topicRefs = (topic: { id: string }): string[] => [`link-topic:${topic.id}`];

const UNNAMED = "(a category not named to you)";

/** The categories as a model is told them. `of`: only the ones one link is filed under are named to it, for an answer
 * that says no others. */
export function topicsTold(world: World, of?: { topicId?: string }): Topic[] {
  const topics = listTopics(world), named = of ? topicChain(topicTree(topics), of.topicId) : topics;
  const seen = new Set(inSight(world, topics, topicRefs).map((topic) => topic.id));
  mayTell(world, ...named.filter((topic) => seen.has(topic.id)).flatMap(topicRefs));
  return topics.map((topic) => (seen.has(topic.id) ? topic : { ...topic, name: UNNAMED }));
}

/** The saved links with the path of each one's category, for a module that tells a model of them (goals): with the
 * categories it may be told of named, and as `from` the refs of those it names, to be asked for where it is told. */
export function clipsWithPaths(world: World): Array<Clip & { topic: string; from: string[] }> {
  const topics = listTopics(world), seen = new Set(inSight(world, topics, topicRefs).map((topic) => topic.id));
  const tree = topicTree(topics.map((topic) => (seen.has(topic.id) ? topic : { ...topic, name: UNNAMED })));
  return listClips(world).map((clip) => ({ ...clip, topic: topicPath(tree, clip.topicId), from: topicChain(tree, clip.topicId).filter((topic) => seen.has(topic.id)).flatMap(topicRefs) }));
}

/** The path of the category something is filed under, for a model. */
export const pathTold = (world: World, item: { topicId?: string }): string => topicPath(topicTree(topicsTold(world, item)), item.topicId, undefined, "/");

/** One clip on a line for a model. One it asked to save that was kept before, and it may not be told of, is its address. */
export const clipTold = (world: World, clip: Clip): string => (mayTell(world, ...linkRefs(clip)) ? formatClip(clip, topicsTold(world, clip)) : clip.url);
