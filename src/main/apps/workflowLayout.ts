import type { ComfyDesktopWorkflowLayout } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'

export type WorkflowLayout = Required<ComfyDesktopWorkflowLayout>
type Box = [number, number, number, number]

export const MAX_LAYOUT_BYTES = 200_000
const MAX_LAYOUT_NODES = 500
const MAX_GROUPS = 50
const MAX_NOTES = 50
const MAX_NODE_ID_LENGTH = 128
const MAX_TITLE_LENGTH = 200
const MAX_NOTE_LENGTH = 5000
const MAX_COORDINATE = 100_000
const MAX_EXTENT = 20_000
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const PROMPT_ID = /^[A-Za-z0-9-]{1,64}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
}

function isExtent(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_EXTENT
}

function point(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null
  const [x, y] = value as unknown[]
  return isCoordinate(x) && isCoordinate(y) ? [x, y] : null
}

function extent(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null
  const [width, height] = value as unknown[]
  return isExtent(width) && isExtent(height) ? [width, height] : null
}

function box(value: unknown): Box | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const corner = point(value.slice(0, 2))
  const area = extent(value.slice(2))
  return corner && area ? [...corner, ...area] : null
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length <= max ? value : null
}

function layoutNode(value: unknown): WorkflowLayout['nodes'][string] | null {
  if (!isRecord(value)) return null
  const pos = point(value['pos'])
  if (!pos) return null
  if (value['size'] === undefined) return { pos }
  const size = extent(value['size'])
  return size ? { pos, size } : null
}

function layoutGroup(value: unknown): WorkflowLayout['groups'][number] | null {
  if (!isRecord(value)) return null
  const title = text(value['title'], MAX_TITLE_LENGTH)
  const bounds = box(value['box'])
  const color = value['color']
  if (title === null || !bounds) return null
  if (color === undefined) return { title, box: bounds }
  return typeof color === 'string' && COLOR.test(color) ? { title, box: bounds, color } : null
}

function layoutNote(value: unknown): WorkflowLayout['notes'][number] | null {
  if (!isRecord(value)) return null
  const note = text(value['text'], MAX_NOTE_LENGTH)
  const bounds = box(value['box'])
  return note !== null && bounds ? { text: note, box: bounds } : null
}

function listOf<T>(value: unknown, max: number, read: (item: unknown) => T | null): T[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > max) return null
  const items = value.map(read)
  return items.every((item): item is T => item !== null) ? items : null
}

function layoutNodes(value: unknown): WorkflowLayout['nodes'] | null {
  if (!isRecord(value)) return null
  const entries = Object.entries(value)
  if (entries.length > MAX_LAYOUT_NODES) return null
  const nodes: WorkflowLayout['nodes'] = Object.create(null) as WorkflowLayout['nodes']
  for (const [id, raw] of entries) {
    const node = id.length <= MAX_NODE_ID_LENGTH ? layoutNode(raw) : null
    if (!node) return null
    nodes[id] = node
  }
  return nodes
}

function fitsInBytes(value: unknown): boolean {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8') <= MAX_LAYOUT_BYTES
  } catch {
    return false
  }
}

export function readWorkflowLayout(raw: unknown): WorkflowLayout | null {
  if (!isRecord(raw) || !fitsInBytes(raw)) return null
  const nodes = layoutNodes(raw['nodes'])
  const groups = listOf(raw['groups'], MAX_GROUPS, layoutGroup)
  const notes = listOf(raw['notes'], MAX_NOTES, layoutNote)
  return nodes && groups && notes ? { nodes, groups, notes } : null
}

export function readPromptId(raw: unknown): string | null {
  return typeof raw === 'string' && PROMPT_ID.test(raw) ? raw : null
}

const LOCAL_IDS =
  `function localIds(prompt){var ids=Object.keys(prompt),taken=Object.create(null),local=Object.create(null);` +
  `ids.forEach(function(id){if(id.indexOf(':')<0)taken[id]=true});` +
  `ids.forEach(function(id){if(id.indexOf(':')<0){local[id]=String(isNaN(+id)?id:+id);return}` +
  `var candidate=id.split(':').join('_');while(taken[candidate])candidate+='_';` +
  `taken[candidate]=true;local[id]=candidate});return local}`

const PLACE_NODES =
  `function placeNodes(layout,nodeOf){Object.keys(layout.nodes).forEach(function(id){` +
  `var node=nodeOf(id);if(!node)return;var spot=layout.nodes[id];` +
  `node.pos=[spot.pos[0],spot.pos[1]];if(spot.size)node.size=[spot.size[0],spot.size[1]]})}`

const ADD_GROUPS =
  `function addGroups(graph,layout,Group){if(typeof Group!=='function')return;` +
  `layout.groups.forEach(function(spec){var group=new Group(spec.title);` +
  `group.pos=[spec.box[0],spec.box[1]];group.size=[spec.box[2],spec.box[3]];` +
  `if(spec.color)group.color=spec.color;graph.add(group)})}`

const ADD_NOTES =
  `function addNotes(graph,layout,LiteGraph){if(!LiteGraph||typeof LiteGraph.createNode!=='function')return;` +
  `var type=LiteGraph.registered_node_types&&LiteGraph.registered_node_types.MarkdownNote?'MarkdownNote':'Note';` +
  `layout.notes.forEach(function(spec){var note=LiteGraph.createNode(type);if(!note)return;` +
  `var field=(note.widgets||[])[0];if(field)field.value=spec.text;` +
  `note.pos=[spec.box[0],spec.box[1]];note.size=[spec.box[2],spec.box[3]];graph.add(note)})}`

const FIT_VIEW =
  `function fitView(app,LiteGraph){var graph=app.graph,ds=app.canvas&&app.canvas.ds;` +
  `if(!ds||typeof ds.fitToBounds!=='function')return;` +
  `var title=(LiteGraph&&LiteGraph.NODE_TITLE_HEIGHT)||30,left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;` +
  `function grow(x,y,w,h){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x+w);bottom=Math.max(bottom,y+h)}` +
  `(graph._nodes||graph.nodes||[]).forEach(function(n){grow(n.pos[0],n.pos[1]-title,n.size[0],n.size[1]+title)});` +
  `(graph._groups||graph.groups||[]).forEach(function(g){grow(g.pos[0],g.pos[1],g.size[0],g.size[1])});` +
  `if(left===Infinity)return;ds.fitToBounds([left,top,right-left,bottom-top]);` +
  `if(typeof app.canvas.setDirty==='function')app.canvas.setDirty(true,true)}`

const SHOW_OUTPUTS =
  `function runOutputs(api,promptId){` +
  `var detail=typeof api.getJobDetail==='function'?Promise.resolve(api.getJobDetail(promptId)):Promise.resolve(null);` +
  `return detail.catch(function(){return null}).then(function(d){if(d&&d.outputs)return d.outputs;` +
  `return Promise.resolve(api.fetchApi('/history/'+encodeURIComponent(promptId)))` +
  `.then(function(r){return r&&r.ok?r.json():null}).then(function(h){return h&&h[promptId]&&h[promptId].outputs})})}` +
  `function showOutputs(app,promptId,local,ms){var api=app.api,graph=app.graph,live=true,owned={};` +
  `if(!graph||!api||typeof api.fetchApi!=='function')return;` +
  `Object.keys(local).forEach(function(id){owned[local[id]]=graph.getNodeById(local[id])});` +
  `function stillOurs(id){var node=owned[id],current=app.graph;` +
  `return !!node&&!!current&&current.getNodeById(id)===node}` +
  `setTimeout(function(){live=false},ms);` +
  `runOutputs(api,promptId).then(function(outputs){` +
  `if(!outputs||!live)return;var shown={},any=false;` +
  `Object.keys(app.nodeOutputs||{}).forEach(function(id){shown[id]=app.nodeOutputs[id]});` +
  `Object.keys(outputs).forEach(function(id){if(local[id]===undefined||!stillOurs(local[id]))return;` +
  `shown[local[id]]=outputs[id];any=true});` +
  `if(!any)return;app.nodeOutputs=shown;` +
  `if(app.canvas&&typeof app.canvas.setDirty==='function')app.canvas.setDirty(true,true)})` +
  `.catch(function(){})}`

const RESET_HISTORY =
  `function resetHistory(app){var workflows=app.extensionManager&&app.extensionManager.workflow;` +
  `var tracker=workflows&&workflows.activeWorkflow&&workflows.activeWorkflow.changeTracker;` +
  `if(!tracker||typeof tracker.reset!=='function'||typeof app.graph.serialize!=='function')return;` +
  `tracker.reset(app.graph.serialize());` +
  `if(typeof tracker.updateModified==='function')tracker.updateModified()}`

export const OUTPUTS_WAIT_MS = 5000

export const SHOW_RUN_FUNCTION =
  `(function(){${LOCAL_IDS}${PLACE_NODES}${ADD_GROUPS}${ADD_NOTES}${FIT_VIEW}${RESET_HISTORY}${SHOW_OUTPUTS}` +
  `return function(app,prompt,view){var local=localIds(prompt),graph=app.graph;` +
  `var LiteGraph=window.LiteGraph,Group=window.LGraphGroup||(LiteGraph&&LiteGraph.LGraphGroup);` +
  `var nodeOf=function(id){return local[id]===undefined?null:graph.getNodeById(local[id])};` +
  `if(view.promptId){try{showOutputs(app,view.promptId,local,${OUTPUTS_WAIT_MS})}catch(e){}}` +
  `if(view.layout){try{placeNodes(view.layout,nodeOf);addGroups(graph,view.layout,Group);` +
  `addNotes(graph,view.layout,LiteGraph);fitView(app,LiteGraph)}catch(e){}` +
  `try{resetHistory(app)}catch(e){}}}})()`
