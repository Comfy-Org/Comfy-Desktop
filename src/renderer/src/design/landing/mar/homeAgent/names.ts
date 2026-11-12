/**
 * Milestone 12 · duplicate names (Alex 11-12: "With the same workflow
 * names, we should append '(#)' at the end just for mock purposes"): the
 * first keeps its name, later ones are "Name (2)", "Name (3)". Workflows
 * and apps within a chat or the library, chats within Recent.
 */
export function numbered(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name
  let n = 2
  while (taken.includes(`${name} (${n})`)) n++
  return `${name} (${n})`
}

/** Recent's other chats (recentChats.ts fills it in; it imports the chat). */
export const chatTitles: { taken: () => string[] } = { taken: () => [] }
