import type { TemplateSearchPromptPrefill } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { readPromptId, readWorkflowLayout, SHOW_RUN_FUNCTION } from './workflowLayout'
import type { WorkflowLayout } from './workflowLayout'

export const MAX_WORKFLOW_BYTES = 1_000_000
const MAX_NODES = 500
const BUILD_ID = /^[A-Za-z0-9_-]{1,64}$/
const MAX_WORKFLOW_NAME_LENGTH = 80
const WORKFLOW_NAME = new RegExp(`^[\\p{L}\\p{N} .,()'&_-]{1,${MAX_WORKFLOW_NAME_LENGTH}}$`, 'u')
const CREDENTIAL_INPUT = /^(api_key_comfy_org|auth_token_comfy_org)$/i
const SEARCH_ATTRIBUTION_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/
const OPEN_SOURCE_TOKEN = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,63}$/
const MAX_TEMPLATE_NAME_LENGTH = 200
const TEMPLATE_NAME_TOKEN = new RegExp(
  `^[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,${MAX_TEMPLATE_NAME_LENGTH - 1}}$`
)
const MAX_PROMPT_PREFILL_TEXT_LENGTH = 4096
const MAX_PROMPT_PREFILL_IDENTIFIER_LENGTH = 256
const MAX_PROMPT_PREFILL_WIDGET_INDEX = 256
export const DEFAULT_WORKFLOW_NAME = 'Comfy app'

export interface WorkflowLoadAttribution {
  searchId?: string
  searchSessionId?: string
  openSource?: string
  templateName?: string
  promptPrefill?: TemplateSearchPromptPrefill
}

export interface OpenRequest {
  prompt: Record<string, unknown>
  where: 'local' | 'cloud'
  name: string
  build?: string
  layout?: WorkflowLayout
  promptId?: string
  attribution?: WorkflowLoadAttribution
}

export interface EditorWorkflowRequest {
  graph: Record<string, unknown>
  where: 'local' | 'cloud'
  name: string
  build?: string
  attribution?: WorkflowLoadAttribution
}

export type WorkflowRequest = OpenRequest | EditorWorkflowRequest

export type OpenRefusal = 'not-a-workflow' | 'unknown-place' | 'unknown-build' | 'carries-keys'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNode(value: unknown): value is { class_type: string; inputs: Record<string, unknown> } {
  return (
    isRecord(value) &&
    typeof value['class_type'] === 'string' &&
    value['class_type'] !== '' &&
    isRecord(value['inputs'])
  )
}

function serializedBytes(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8')
  } catch {
    return Infinity
  }
}

export function isApiWorkflow(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  const nodes = Object.values(value)
  if (nodes.length < 1 || nodes.length > MAX_NODES) return false
  return nodes.every(isNode) && serializedBytes(value) <= MAX_WORKFLOW_BYTES
}

export function isEditorWorkflow(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || !Array.isArray(value.nodes)) return false
  const { nodes } = value
  return (
    nodes.length > 0 &&
    nodes.length <= MAX_NODES &&
    nodes.every(
      (node: unknown) => isRecord(node) && typeof node.type === 'string' && node.type !== ''
    )
  )
}

export function isBuildId(value: unknown): value is string {
  return typeof value === 'string' && BUILD_ID.test(value)
}

export function workflowName(value: unknown, fallback = DEFAULT_WORKFLOW_NAME): string {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  return WORKFLOW_NAME.test(name) ? name : fallback
}

export function workflowNameFromTitle(title: string, fallback: string): string {
  const name = title
    .replace(/[[{]/g, '(')
    .replace(/[\]}]/g, ')')
    .replace(/[‘’‛`´]/g, "'")
    .replace(/\s*\+\s*/g, ' & ')
    .replace(/\s*[:：|]\s*/g, ' - ')
    .replace(/[/\\→–—‐‑]/g, '-')
    .replace(/[^\p{L}\p{N} .,()'&_-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_WORKFLOW_NAME_LENGTH)
    .replace(/[\s.-]+$/, '')
  return workflowName(name, fallback)
}

function carriesCredentials(prompt: Record<string, unknown>): boolean {
  return Object.values(prompt).some(
    (node) => isNode(node) && Object.keys(node.inputs).some((input) => CREDENTIAL_INPUT.test(input))
  )
}

export function readOpenRequest(raw: unknown): OpenRequest | OpenRefusal {
  if (!isRecord(raw)) return 'not-a-workflow'
  const { prompt, where, name, build } = raw
  if (where !== 'local' && where !== 'cloud') return 'unknown-place'
  if (build !== undefined && (where !== 'local' || !isBuildId(build))) return 'unknown-build'
  if (!isApiWorkflow(prompt)) return 'not-a-workflow'
  if (carriesCredentials(prompt)) return 'carries-keys'
  const layout = readWorkflowLayout(raw['layout'])
  const promptId = readPromptId(raw['promptId'])
  return {
    prompt,
    where,
    name: workflowName(name),
    ...(build === undefined ? {} : { build }),
    ...(layout === null ? {} : { layout }),
    ...(promptId === null ? {} : { promptId })
  }
}

const STALE_PAGE_MARK = '__comfyDesktopStalePage'

export type ComfyPageState = 'starting' | 'no-workflow' | 'ready'

const FIND_COMFY_APP =
  `var app=window.app||(window.comfyAPI&&window.comfyAPI.app&&window.comfyAPI.app.app);` +
  `var usable=!!app&&!!app.graph&&!!app.canvas&&typeof app.loadApiJson==='function';`

export const MARK_PAGE_STALE_SCRIPT = `window.${STALE_PAGE_MARK}=true`

export const COMFY_STATE_SCRIPT =
  `(function(){${FIND_COMFY_APP}` +
  `if(!usable||window.${STALE_PAGE_MARK})return 'starting';` +
  `var overlay=document.querySelector('[data-testid="app-loading-overlay"]');` +
  `if(overlay&&overlay.getAttribute('aria-busy')==='true')return 'starting';` +
  `var workspace=app.extensionManager;` +
  `if(!workspace)return 'ready';` +
  `if(workspace.spinner===true)return 'starting';` +
  `var workflows=workspace.workflow;` +
  `if(!workflows)return 'ready';` +
  `if(workflows.isBusy===true||workflows.tabsRestored===false)return 'starting';` +
  `return workflows.activeWorkflow?'ready':'no-workflow'})()`

const NAME_NO_WORKFLOW_USES =
  `var workflows=app.extensionManager&&app.extensionManager.workflow;` +
  `var inUse=function(candidate){return !!workflows&&typeof workflows.getWorkflowByPath==='function'` +
  `&&!!workflows.getWorkflowByPath('workflows/'+candidate+'.json')};` +
  `var base=name;for(var copy=2;copy<1000&&inUse(name);copy++)name=base+' ('+copy+')';`

function nonEmptyBoundedString(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > maxLength) return null
  return trimmed
}

function nonNegativeSafeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function nonNegativeBoundedInt(value: unknown, max: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
    ? value
    : null
}

function sanitizeSubgraphPromptTarget(
  raw: unknown
): NonNullable<TemplateSearchPromptPrefill['target']['subgraphTarget']> | undefined {
  if (!isRecord(raw)) return undefined
  const subNodeId = nonNegativeSafeInt(raw.nodeId)
  const subWidgetName = nonEmptyBoundedString(raw.widgetName, MAX_PROMPT_PREFILL_IDENTIFIER_LENGTH)
  const subWidgetIndex = nonNegativeBoundedInt(raw.widgetIndex, MAX_PROMPT_PREFILL_WIDGET_INDEX)
  if (subNodeId === null || !subWidgetName || subWidgetIndex === null) return undefined
  let subgraphId: string | undefined
  if (raw.subgraphId !== undefined && raw.subgraphId !== null) {
    const parsed = nonEmptyBoundedString(raw.subgraphId, MAX_PROMPT_PREFILL_IDENTIFIER_LENGTH)
    if (!parsed) return undefined
    subgraphId = parsed
  }
  let nodeType: string | undefined
  if (raw.nodeType !== undefined && raw.nodeType !== null) {
    const parsed = nonEmptyBoundedString(raw.nodeType, MAX_PROMPT_PREFILL_IDENTIFIER_LENGTH)
    if (!parsed) return undefined
    nodeType = parsed
  }
  return {
    ...(subgraphId ? { subgraphId } : {}),
    nodeId: subNodeId,
    ...(nodeType ? { nodeType } : {}),
    widgetName: subWidgetName,
    widgetIndex: subWidgetIndex
  }
}

export function sanitizePromptPrefill(raw: unknown): TemplateSearchPromptPrefill | undefined {
  if (!isRecord(raw)) return undefined
  const text = nonEmptyBoundedString(raw.text, MAX_PROMPT_PREFILL_TEXT_LENGTH)
  if (!text) return undefined
  if (!isRecord(raw.target)) return undefined
  const nodeId = nonNegativeSafeInt(raw.target.nodeId)
  const nodeType = nonEmptyBoundedString(raw.target.nodeType, MAX_PROMPT_PREFILL_IDENTIFIER_LENGTH)
  const widgetName = nonEmptyBoundedString(
    raw.target.widgetName,
    MAX_PROMPT_PREFILL_IDENTIFIER_LENGTH
  )
  const widgetIndex = nonNegativeBoundedInt(raw.target.widgetIndex, MAX_PROMPT_PREFILL_WIDGET_INDEX)
  if (nodeId === null || !nodeType || !widgetName || widgetIndex === null) return undefined

  let subgraphTarget:
    NonNullable<TemplateSearchPromptPrefill['target']['subgraphTarget']> | undefined
  if (raw.target.subgraphTarget !== undefined && raw.target.subgraphTarget !== null) {
    subgraphTarget = sanitizeSubgraphPromptTarget(raw.target.subgraphTarget)
    if (!subgraphTarget) return undefined
  }

  return {
    text,
    target: {
      nodeId,
      nodeType,
      widgetName,
      widgetIndex,
      ...(subgraphTarget ? { subgraphTarget } : {})
    }
  }
}

export function sanitizeWorkflowLoadAttribution(
  raw: WorkflowLoadAttribution | null | undefined
): WorkflowLoadAttribution | null {
  if (!raw || typeof raw !== 'object') return null
  const searchId =
    typeof raw.searchId === 'string' && SEARCH_ATTRIBUTION_ID.test(raw.searchId)
      ? raw.searchId
      : undefined
  const searchSessionId =
    searchId &&
    typeof raw.searchSessionId === 'string' &&
    SEARCH_ATTRIBUTION_ID.test(raw.searchSessionId)
      ? raw.searchSessionId
      : undefined
  const openSource =
    typeof raw.openSource === 'string' && OPEN_SOURCE_TOKEN.test(raw.openSource)
      ? raw.openSource
      : undefined
  const templateName =
    typeof raw.templateName === 'string' && TEMPLATE_NAME_TOKEN.test(raw.templateName)
      ? raw.templateName
      : undefined
  const promptPrefill = sanitizePromptPrefill(raw.promptPrefill)
  if (!searchId && !openSource && !templateName && !promptPrefill) return null
  return {
    ...(searchId && { searchId }),
    ...(searchSessionId && { searchSessionId }),
    ...(openSource && { openSource }),
    ...(templateName && { templateName }),
    ...(promptPrefill && { promptPrefill })
  }
}

const STAMP_LAUNCHED_WORKFLOW =
  `try{var wfStore=app.extensionManager&&app.extensionManager.workflow;` +
  `var expectedPath='workflows/'+name+'.json';` +
  `var matchesTarget=function(wf){return !!wf&&typeof wf==='object'&&(wf.path===expectedPath||wf.key===expectedPath||wf.filename===name)};` +
  `var target=r&&typeof r==='object'&&!Array.isArray(r)&&(matchesTarget(r)||'path' in r||'filename' in r||'key' in r||'changeTracker' in r)?r:null;` +
  `if(!target&&wfStore&&typeof wfStore.getWorkflowByPath==='function'){var byPath=wfStore.getWorkflowByPath(expectedPath);if(byPath&&typeof byPath==='object')target=byPath;}` +
  `if(!target&&wfStore&&matchesTarget(wfStore.activeWorkflow))target=wfStore.activeWorkflow;` +
  `if(target&&meta){` +
  `if(meta.searchId){target.searchId=meta.searchId;if(meta.searchSessionId)target.searchSessionId=meta.searchSessionId;else delete target.searchSessionId;}` +
  `else{delete target.searchId;delete target.searchSessionId;}` +
  `if(meta.templateName&&!target.templateName)target.templateName=meta.templateName;` +
  `}}catch(e){}`

function loadScript(
  call: string,
  data: Record<string, unknown>,
  name: string,
  view: Record<string, unknown> = {},
  attribution?: WorkflowLoadAttribution | null
): string {
  const meta = sanitizeWorkflowLoadAttribution(attribution)
  if (!meta) {
    return (
      `(function(dataText,name,viewText){` +
      FIND_COMFY_APP +
      `if(!usable)return false;` +
      NAME_NO_WORKFLOW_USES +
      `var data=JSON.parse(dataText);var view=JSON.parse(viewText);` +
      `return Promise.resolve(${call})` +
      `.then(function(r){return r!==false},function(){return false});` +
      `})(${JSON.stringify(JSON.stringify(data))},${JSON.stringify(name)},${JSON.stringify(JSON.stringify(view))})`
    )
  }
  return (
    `(function(dataText,name,viewText,metaText){` +
    FIND_COMFY_APP +
    `if(!usable)return false;` +
    NAME_NO_WORKFLOW_USES +
    `var data=JSON.parse(dataText);var view=JSON.parse(viewText);var meta=JSON.parse(metaText);` +
    `return Promise.resolve(${call})` +
    `.then(function(r){if(r===false)return false;${STAMP_LAUNCHED_WORKFLOW}return true},function(){return false});` +
    `})(${JSON.stringify(JSON.stringify(data))},${JSON.stringify(name)},${JSON.stringify(JSON.stringify(view))},${JSON.stringify(JSON.stringify(meta))})`
  )
}

const LOAD_PROMPT = 'app.loadApiJson(data,name)'
const LOAD_PROMPT_WITH_META = '(meta?app.loadApiJson(data,name,meta):app.loadApiJson(data,name))'

const LOAD_PROMPT_THEN_SHOW_RUN =
  `Promise.resolve(${LOAD_PROMPT}).then(function(r){if(r===false)return false;` +
  `try{${SHOW_RUN_FUNCTION}(app,data,view)}catch(e){}return r})`

const LOAD_PROMPT_WITH_META_THEN_SHOW_RUN =
  `Promise.resolve(${LOAD_PROMPT_WITH_META}).then(function(r){if(r===false)return false;` +
  `try{${SHOW_RUN_FUNCTION}(app,data,view)}catch(e){}return r})`

export function openWorkflowScript(request: OpenRequest): string {
  const { layout, promptId, attribution } = request
  const meta = sanitizeWorkflowLoadAttribution(attribution)
  if (layout === undefined && promptId === undefined) {
    return loadScript(
      meta ? LOAD_PROMPT_WITH_META : LOAD_PROMPT,
      request.prompt,
      request.name,
      {},
      meta
    )
  }
  return loadScript(
    meta ? LOAD_PROMPT_WITH_META_THEN_SHOW_RUN : LOAD_PROMPT_THEN_SHOW_RUN,
    request.prompt,
    request.name,
    {
      layout: layout ?? null,
      promptId: promptId ?? null
    },
    meta
  )
}

const LOAD_GRAPH = `typeof app.loadGraphData==='function'?app.loadGraphData(data,true,true,name):false`
const LOAD_GRAPH_WITH_META = `typeof app.loadGraphData==='function'?app.loadGraphData(data,true,true,name,meta):false`

export const REFRESH_MODEL_LISTS_SCRIPT =
  `(function(){${FIND_COMFY_APP}` +
  `if(!usable||typeof app.refreshComboInNodes!=='function')return false;` +
  `return Promise.resolve(app.refreshComboInNodes())` +
  `.then(function(){if(typeof app.refreshMissingModels==='function')` +
  `return app.refreshMissingModels({silent:true,reloadDefs:false})})` +
  `.then(function(){return true},function(){return false})})()`

export function openGraphScript(
  graph: Record<string, unknown>,
  name: string,
  attribution?: WorkflowLoadAttribution | null
): string {
  const meta = sanitizeWorkflowLoadAttribution(attribution)
  return loadScript(meta ? LOAD_GRAPH_WITH_META : LOAD_GRAPH, graph, name, {}, meta)
}

const OPEN_PERSISTED_WORKFLOW =
  `var workflows=app.extensionManager&&app.extensionManager.workflow;` +
  `if(!workflows||typeof workflows.getWorkflowByPath!=='function'` +
  `||typeof app.loadGraphData!=='function')return false;` +
  `var find=function(){return workflows.getWorkflowByPath(path)};` +
  `var listed=find()?null:typeof workflows.syncWorkflows==='function'?workflows.syncWorkflows():null;` +
  `return Promise.resolve(listed).then(function(){` +
  `var workflow=find();if(!workflow)return false;` +
  `var active=workflows.activeWorkflow;` +
  `if(active&&active.path===workflow.path)return true;` +
  `return Promise.resolve(workflow.isLoaded?null:workflow.load()).then(function(){` +
  `var state=workflow.activeState||workflow.initialState;` +
  `return state?app.loadGraphData(state,true,true,workflow):false})})`

export function openPersistedWorkflowScript(savedPath: string): string {
  return (
    `(function(path){` +
    FIND_COMFY_APP +
    `if(!usable)return false;` +
    `return Promise.resolve().then(function(){${OPEN_PERSISTED_WORKFLOW}})` +
    `.then(function(r){return r!==false},function(){return false});` +
    `})(${JSON.stringify(`workflows/${savedPath}`)})`
  )
}

export function isComfyPage(pageUrl: string, comfyUrl: string): boolean {
  try {
    const page = new URL(pageUrl)
    return /^https?:$/.test(page.protocol) && page.origin === new URL(comfyUrl).origin
  } catch {
    return false
  }
}
