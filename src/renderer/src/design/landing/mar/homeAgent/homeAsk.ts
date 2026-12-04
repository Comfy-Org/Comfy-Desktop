import { agentStart } from '../create/looks/v07Agent'
import { agentOpens } from '../create/agentOpens'
import { openCreateAsking, startWithAgentAsk } from '../create/createScreen'
import { homeAgent, startHomeAgent } from './homeAgent'

/**
 * A prompt sent from Home on the Homepage Agent milestone (DES-1328).
 * Hand-off route › M4 does what Mar's M4 Home does: ComfyUI opens with the
 * prompt handed to its agent. Our routes start the chat on Home instead.
 */
export function askFromHome(prompt: string): void {
  if (!homeAgent.m4Handoff) return startHomeAgent(prompt)
  if (agentOpens.id === 'comfy') startWithAgentAsk(agentStart(prompt))
  else openCreateAsking(prompt)
}
