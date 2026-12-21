// @vitest-environment node
import { runInNewContext } from 'vm'
import { describe, expect, it, vi } from 'vitest'

import {
  COMFY_STATE_SCRIPT,
  DEFAULT_WORKFLOW_NAME,
  isApiWorkflow,
  isBuildId,
  isComfyPage,
  MARK_PAGE_STALE_SCRIPT,
  openGraphScript,
  openPersistedWorkflowScript,
  REFRESH_MODEL_LISTS_SCRIPT,
  openWorkflowScript,
  readOpenRequest,
  sanitizePromptPrefill,
  sanitizeWorkflowLoadAttribution,
  workflowName,
  workflowNameFromTitle
} from './openRequest'
import type { OpenRequest } from './openRequest'
import { OUTPUTS_WAIT_MS } from './workflowLayout'
import type { WorkflowLayout } from './workflowLayout'

const PROMPT = {
  pos: { class_type: 'CLIPTextEncode', inputs: { text: 'a fox', clip: ['clip', 0] } },
  save: { class_type: 'SaveImage', inputs: { images: ['decode', 0] } }
}

const LAYOUT = {
  nodes: { save: { pos: [800, -40], size: [320, 400] } },
  groups: [{ title: '2. Result', box: [780, -100, 360, 480], color: '#3f789e' }]
}

function accepted(raw: unknown): OpenRequest {
  const request = readOpenRequest(raw)
  if (typeof request === 'string') throw new Error(`refused: ${request}`)
  return request
}

function page(app: unknown, overlayBusy: string | null = null): Record<string, unknown> {
  return {
    window: { app },
    document: {
      querySelector: () => (overlayBusy === null ? null : { getAttribute: () => overlayBusy })
    }
  }
}

describe('an API-format workflow', () => {
  it('is an object of nodes that each have a class_type and inputs', () => {
    expect(isApiWorkflow({ '1': { class_type: 'SaveImage', inputs: {} } })).toBe(true)
    expect(isApiWorkflow({ '1': { inputs: {} } })).toBe(false)
    expect(isApiWorkflow({ '1': { class_type: '', inputs: {} } })).toBe(false)
    expect(isApiWorkflow({ '1': { class_type: 'SaveImage', inputs: null } })).toBe(false)
    expect(isApiWorkflow({ '1': { class_type: 'SaveImage', inputs: [] } })).toBe(false)
    expect(isApiWorkflow({})).toBe(false)
    expect(isApiWorkflow([])).toBe(false)
    expect(isApiWorkflow(null)).toBe(false)
    expect(isApiWorkflow('alert(1)')).toBe(false)
  })

  it('has at most 500 nodes and fits in 1 MB', () => {
    const nodes = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, i) => [`n${i}`, { class_type: 'X', inputs: {} }])
      )
    expect(isApiWorkflow(nodes(500))).toBe(true)
    expect(isApiWorkflow(nodes(501))).toBe(false)
    expect(isApiWorkflow({ a: { class_type: 'X', inputs: { t: 'a'.repeat(1_100_000) } } })).toBe(
      false
    )
  })

  it('measures the 1 MB in UTF-8 bytes, so text in a multi-byte script cannot pass it', () => {
    const text = (chars: number) => ({ a: { class_type: 'X', inputs: { t: '图'.repeat(chars) } } })
    expect(isApiWorkflow(text(300_000))).toBe(true)
    expect(isApiWorkflow(text(400_000))).toBe(false)
  })
})

describe('a request to open a workflow in ComfyUI', () => {
  it('takes a graph, where it ran and a readable name', () => {
    const name = 'Text to Image - 2026-11-09'
    expect(accepted({ prompt: PROMPT, where: 'local', name })).toEqual({
      prompt: PROMPT,
      where: 'local',
      name
    })
    expect(accepted({ prompt: PROMPT, where: 'cloud', name: '  Same   Face ' })).toMatchObject({
      where: 'cloud',
      name: 'Same Face'
    })
  })

  it('keeps a name written in any language', () => {
    expect(workflowName('文生图 (2026-11-09)')).toBe('文生图 (2026-11-09)')
  })

  it.each([
    ['Flux.1 [Pro]: Text to Image', 'Flux.1 (Pro) - Text to Image'],
    ['Extend an image’s borders', "Extend an image's borders"],
    ['Wan 2.2 + LoRA: Image to Video', 'Wan 2.2 & LoRA - Image to Video'],
    ['First → Last Frame', 'First - Last Frame'],
    ['图生视频：首尾帧', '图生视频 - 首尾帧'],
    ['Text to Image', 'Text to Image']
  ])('opens the catalog workflow "%s" as "%s"', (title, name) => {
    expect(workflowNameFromTitle(title, 'Catalog workflow')).toBe(name)
  })

  it('falls back to the default only when nothing of a catalog title is left', () => {
    expect(workflowNameFromTitle('→ → →', 'Catalog workflow')).toBe('Catalog workflow')
    expect(workflowNameFromTitle('x'.repeat(100), 'Catalog workflow')).toBe('x'.repeat(80))
  })

  it.each([undefined, '', 'a/b', '../x', '<script>', 'x'.repeat(81), 7])(
    'names the workflow after the default when the name is %s',
    (name) => {
      expect(workflowName(name)).toBe(DEFAULT_WORKFLOW_NAME)
    }
  )

  it.each([
    ['nothing', null],
    ['a string', 'x'],
    ['a list', []],
    ['an empty graph', { prompt: {}, where: 'local' }],
    ['a list for a graph', { prompt: [], where: 'local' }],
    ['nodes without a class_type', { prompt: { a: { inputs: {} } }, where: 'local' }],
    ['code for a graph', { prompt: 'alert(1)', where: 'local' }]
  ])('refuses %s as not a workflow', (_what, raw) => {
    expect(readOpenRequest(raw)).toBe('not-a-workflow')
  })

  it.each([undefined, 'browser', 'https://example.com/'])(
    'refuses to open anywhere but Comfy Cloud or this computer (%s)',
    (where) => {
      expect(readOpenRequest({ prompt: PROMPT, where })).toBe('unknown-place')
    }
  )

  it('takes one of the person own builds by id, for this computer only', () => {
    expect(accepted({ prompt: PROMPT, where: 'local', name: 'x', build: 'inst-1731-2' })).toEqual({
      prompt: PROMPT,
      where: 'local',
      name: 'x',
      build: 'inst-1731-2'
    })
    expect(accepted({ prompt: PROMPT, where: 'local', name: 'x' })).not.toHaveProperty('build')
  })

  it.each(['', 'a b', '../inst', 'C:\\x', 'x'.repeat(65), 7, null, {}, ['inst-1']])(
    'refuses a build that is not a plain id (%s)',
    (build) => {
      expect(isBuildId(build)).toBe(false)
      expect(readOpenRequest({ prompt: PROMPT, where: 'local', name: 'x', build })).toBe(
        'unknown-build'
      )
    }
  )

  it('refuses a build given for Comfy Cloud', () => {
    expect(readOpenRequest({ prompt: PROMPT, where: 'cloud', name: 'x', build: 'inst-1' })).toBe(
      'unknown-build'
    )
  })

  it.each(['api_key_comfy_org', 'auth_token_comfy_org', 'API_KEY_COMFY_ORG'])(
    'refuses a graph that carries the Comfy credential input %s',
    (input) => {
      const withKey = { a: { class_type: 'X', inputs: { [input]: 'secret' } } }
      expect(readOpenRequest({ prompt: withKey, where: 'cloud' })).toBe('carries-keys')
    }
  )

  it("takes the app author's layout and the run's prompt id with the graph", () => {
    expect(
      accepted({ prompt: PROMPT, where: 'local', name: 'x', layout: LAYOUT, promptId: 'run-1' })
    ).toEqual({
      prompt: PROMPT,
      where: 'local',
      name: 'x',
      layout: { ...LAYOUT, notes: [] },
      promptId: 'run-1'
    })
  })

  it('opens the graph as before when the layout or the prompt id is wrong', () => {
    const request = accepted({
      prompt: PROMPT,
      where: 'cloud',
      name: 'x',
      layout: { nodes: { save: { pos: ['far', 0] } } },
      promptId: '../history'
    })

    expect(request).toEqual({ prompt: PROMPT, where: 'cloud', name: 'x' })
  })
})

describe('the script that tells whether ComfyUI has finished starting', () => {
  const idle = { isBusy: false, activeWorkflow: { path: 'workflows/Unsaved Workflow.json' } }
  const app = {
    graph: {},
    canvas: {},
    loadApiJson: () => undefined,
    extensionManager: { spinner: false, workflow: idle }
  }
  const stateOf = (context: Record<string, unknown>): unknown =>
    runInNewContext(COMFY_STATE_SCRIPT, context)

  it('is starting until ComfyUI has its canvas and can load an API workflow', () => {
    expect(stateOf(page(undefined))).toBe('starting')
    expect(stateOf(page({ ...app, canvas: undefined }))).toBe('starting')
    expect(stateOf(page({ ...app, loadApiJson: 1 }))).toBe('starting')
  })

  it('is starting while ComfyUI blocks the page to restore the last session', () => {
    const restoring = { ...app, extensionManager: { spinner: true, workflow: idle } }

    expect(stateOf(page(restoring))).toBe('starting')
    expect(stateOf(page(app, 'true'))).toBe('starting')
  })

  it('is starting while ComfyUI is opening a workflow', () => {
    const opening = {
      ...app,
      extensionManager: { spinner: false, workflow: { ...idle, isBusy: true } }
    }

    expect(stateOf(page(opening))).toBe('starting')
  })

  it('is starting until ComfyUI has put back the tabs from the last session', () => {
    const restoringTabs = {
      ...app,
      extensionManager: { spinner: false, workflow: { ...idle, tabsRestored: false } }
    }
    const restoredTabs = {
      ...app,
      extensionManager: { spinner: false, workflow: { ...idle, tabsRestored: true } }
    }

    expect(stateOf(page(restoringTabs))).toBe('starting')
    expect(stateOf(page(restoredTabs))).toBe('ready')
  })

  it('has no workflow until ComfyUI has opened its first one', () => {
    const empty = {
      ...app,
      extensionManager: { spinner: false, workflow: { isBusy: false, activeWorkflow: null } }
    }

    expect(stateOf(page(empty))).toBe('no-workflow')
  })

  it('is ready once ComfyUI is idle with a workflow open, with or without the loading overlay', () => {
    expect(stateOf(page(app))).toBe('ready')
    expect(stateOf(page(app, 'false'))).toBe('ready')
  })

  it('is ready on a ComfyUI that does not say how its start is going', () => {
    expect(stateOf(page({ ...app, extensionManager: undefined }))).toBe('ready')
  })

  it('is never ready on a page Desktop marked as left from an earlier run', () => {
    const context = page(app)

    runInNewContext(MARK_PAGE_STALE_SCRIPT, context)

    expect(stateOf(context)).toBe('starting')
  })
})

describe('the script that loads the workflow into the ComfyUI page', () => {
  const app = { graph: {}, canvas: {}, loadApiJson: () => undefined }

  it('does not open anything in a page with no ComfyUI in it', async () => {
    const request = accepted({ prompt: PROMPT, where: 'local', name: 'x' })

    expect(await runInNewContext(openWorkflowScript(request), page(undefined))).toBe(false)
  })

  it('hands the graph and name to loadApiJson as data, never as code', async () => {
    const asJson = JSON.parse(
      JSON.stringify({
        proto: { class_type: 'CLIPTextEncode', inputs: {} },
        a: {
          class_type: 'CLIPTextEncode',
          inputs: { text: '"});globalThis.hacked=1;//</script>\u2028' }
        }
      }).replace('"proto"', '"__proto__"')
    ) as Record<string, unknown>
    const calls: unknown[][] = []
    const context = page({
      ...app,
      loadApiJson: (...args: unknown[]) => {
        calls.push(args)
      }
    })
    const request = accepted({ prompt: asJson, where: 'local', name: 'Text to Image' })

    expect(await runInNewContext(openWorkflowScript(request), context)).toBe(true)
    expect(JSON.stringify(calls)).toBe(JSON.stringify([[asJson, 'Text to Image']]))
    expect(context['hacked']).toBeUndefined()
  })

  it('opens in a tab of its own when a workflow already has that name', async () => {
    const calls: unknown[][] = []
    const context = page({
      ...app,
      loadApiJson: (...args: unknown[]) => {
        calls.push(args)
      },
      extensionManager: {
        workflow: {
          getWorkflowByPath: (path: string) => (path === 'workflows/Text to Image.json' ? {} : null)
        }
      }
    })
    const request = accepted({ prompt: PROMPT, where: 'local', name: 'Text to Image' })

    expect(await runInNewContext(openWorkflowScript(request), context)).toBe(true)
    expect(calls.map(([, name]) => name)).toEqual(['Text to Image (2)'])
  })

  it('says it did not open when ComfyUI refuses or throws on the graph', async () => {
    const request = accepted({ prompt: PROMPT, where: 'local', name: 'x' })
    const refusing = page({ ...app, loadApiJson: () => false })
    const failing = page({ ...app, loadApiJson: () => Promise.reject(new Error('bad graph')) })

    expect(await runInNewContext(openWorkflowScript(request), refusing)).toBe(false)
    expect(await runInNewContext(openWorkflowScript(request), failing)).toBe(false)
  })
})

interface FakeNode {
  id: string
  type: string
  pos: number[]
  size: number[]
  widgets: { value: unknown }[]
}

class FakeGroup {
  pos = [0, 0]
  size = [140, 80]
  color = '#3f789e'
  constructor(public title: string) {}
}

function comfyWithNodes(ids: string[], api: Record<string, unknown> = {}) {
  const nodes: FakeNode[] = ids.map((id) => ({
    id,
    type: 'X',
    pos: [0, 0],
    size: [100, 50],
    widgets: []
  }))
  const groups: FakeGroup[] = []
  const fitted: number[][] = []
  const graph = {
    _nodes: nodes,
    _groups: groups,
    getNodeById: (id: unknown) => nodes.find((node) => node.id === String(id)) ?? null,
    add: (item: FakeNode | FakeGroup) => {
      if (item instanceof FakeGroup) groups.push(item)
      else nodes.push(item)
    },
    serialize: () => ({
      nodes: nodes.map((one) => ({ id: one.id, pos: [...one.pos], size: [...one.size] })),
      groups: groups.map((one) => ({ title: one.title, bounding: [...one.pos, ...one.size] }))
    })
  }
  const workflows = { activeWorkflow: { path: 'workflows/x.json' } as object }
  const app: Record<string, unknown> = {
    graph,
    canvas: { ds: { fitToBounds: (bounds: number[]) => fitted.push(bounds) }, setDirty: vi.fn() },
    api,
    nodeOutputs: {},
    extensionManager: { workflow: workflows },
    loadApiJson: () => undefined
  }
  const timers: { run: () => void; ms: number }[] = []
  const LiteGraph = {
    NODE_TITLE_HEIGHT: 30,
    registered_node_types: { MarkdownNote: {}, Note: {} },
    createNode: (type: string): FakeNode => ({
      id: `note-${nodes.length}`,
      type,
      pos: [0, 0],
      size: [100, 50],
      widgets: [{ value: '' }]
    })
  }
  const context = {
    ...page(app),
    setTimeout: (run: () => void, ms: number) => timers.push({ run, ms }),
    window: { app, LiteGraph, LGraphGroup: FakeGroup }
  }
  const node = (id: string) => nodes.find((one) => one.id === id)
  const replaceNodes = () => {
    nodes.splice(0, nodes.length, ...nodes.map((one) => ({ ...one })))
  }
  const switchWorkflow = () => {
    replaceNodes()
    workflows.activeWorkflow = { path: 'workflows/other.json' }
    app['nodeOutputs'] = {}
  }
  const passTime = (ms: number) => {
    timers.filter((timer) => timer.ms <= ms).forEach((timer) => timer.run())
  }
  return {
    context,
    app,
    workflows,
    nodes,
    groups,
    fitted,
    node,
    replaceNodes,
    switchWorkflow,
    passTime
  }
}

function settled(): Promise<void> {
  return new Promise((done) => setImmediate(done))
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('the script that opens a run laid out the way the app author arranged it', () => {
  const placed: WorkflowLayout = {
    nodes: { save: { pos: [800, -40], size: [320, 400] } },
    groups: [{ title: '2. Result', box: [780, -100, 360, 480] }],
    notes: []
  }
  const view = (extra: Partial<OpenRequest>): OpenRequest => ({
    ...accepted({ prompt: PROMPT, where: 'local', name: 'x' }),
    ...extra
  })

  it('is the plain load when the request has no layout and no prompt id', () => {
    const plain = accepted({ prompt: PROMPT, where: 'local', name: 'x' })

    expect(openWorkflowScript(plain)).not.toContain('placeNodes')
  })

  it('moves the nodes the layout names and leaves the others where ComfyUI put them', async () => {
    const comfy = comfyWithNodes(['pos', 'save'])
    const layout: WorkflowLayout = {
      nodes: { save: { pos: [800, -40], size: [320, 400] } },
      groups: [],
      notes: []
    }

    expect(await runInNewContext(openWorkflowScript(view({ layout })), comfy.context)).toBe(true)
    expect(comfy.node('save')).toMatchObject({ pos: [800, -40], size: [320, 400] })
    expect(comfy.node('pos')).toMatchObject({ pos: [0, 0], size: [100, 50] })
  })

  it('finds a node whose prompt id ComfyUI wrote with _ in place of :', async () => {
    const comfy = comfyWithNodes(['12_5', '12_5_'])
    const prompt = {
      '12:5': { class_type: 'X', inputs: {} },
      '12_5': { class_type: 'X', inputs: {} }
    }
    const layout: WorkflowLayout = {
      nodes: { '12:5': { pos: [10, 20] }, '12_5': { pos: [30, 40] } },
      groups: [],
      notes: []
    }
    const request = { ...accepted({ prompt, where: 'local', name: 'x' }), layout }

    expect(await runInNewContext(openWorkflowScript(request), comfy.context)).toBe(true)
    expect(comfy.node('12_5_')?.pos).toEqual([10, 20])
    expect(comfy.node('12_5')?.pos).toEqual([30, 40])
  })

  it('finds a node whose prompt id ComfyUI read as a number, as 01 for node 1', async () => {
    const comfy = comfyWithNodes(['1', 'fox'])
    const prompt = {
      '01': { class_type: 'X', inputs: {} },
      fox: { class_type: 'X', inputs: {} }
    }
    const layout: WorkflowLayout = {
      nodes: { '01': { pos: [10, 20] }, fox: { pos: [30, 40] } },
      groups: [],
      notes: []
    }
    const request = { ...accepted({ prompt, where: 'local', name: 'x' }), layout }

    expect(await runInNewContext(openWorkflowScript(request), comfy.context)).toBe(true)
    expect(comfy.node('1')?.pos).toEqual([10, 20])
    expect(comfy.node('fox')?.pos).toEqual([30, 40])
  })

  it('adds the groups and notes, then fits the view on all of it', async () => {
    const comfy = comfyWithNodes(['pos', 'save'])
    const layout: WorkflowLayout = {
      nodes: { save: { pos: [400, 0], size: [200, 100] } },
      groups: [{ title: '2. Result', box: [380, -60, 240, 180], color: '#335' }],
      notes: [{ text: 'Your cut-out picture.', box: [-300, 200, 200, 80] }]
    }

    expect(await runInNewContext(openWorkflowScript(view({ layout })), comfy.context)).toBe(true)
    expect(comfy.groups).toEqual([
      expect.objectContaining({
        title: '2. Result',
        pos: [380, -60],
        size: [240, 180],
        color: '#335'
      })
    ])
    expect(comfy.nodes.find((node) => node.type === 'MarkdownNote')).toMatchObject({
      pos: [-300, 200],
      size: [200, 80],
      widgets: [{ value: 'Your cut-out picture.' }]
    })
    expect(comfy.fitted).toEqual([[-300, -60, 920, 340]])
  })

  it('starts the undo history from the laid-out graph, so the tab opens unchanged', async () => {
    const comfy = comfyWithNodes(['pos', 'save'])
    const reset = vi.fn()
    comfy.workflows.activeWorkflow = { path: 'workflows/x.json', changeTracker: { reset } }

    expect(await runInNewContext(openWorkflowScript(view({ layout: placed })), comfy.context)).toBe(
      true
    )
    expect(reset).toHaveBeenCalledTimes(1)
    expect(reset).toHaveBeenCalledWith({
      nodes: [
        { id: 'pos', pos: [0, 0], size: [100, 50] },
        { id: 'save', pos: [800, -40], size: [320, 400] }
      ],
      groups: [{ title: '2. Result', bounding: [780, -100, 360, 480] }]
    })
  })

  it('saves the laid-out graph as the draft ComfyUI restores on reload, and leaves the tab unchanged', async () => {
    const comfy = comfyWithNodes(['pos', 'save'])
    const graph = comfy.app['graph'] as { serialize: () => unknown }
    const drafts: Record<string, unknown> = { 'workflows/x.json': graph.serialize() }
    const workflow = {
      path: 'workflows/x.json',
      isModified: false,
      changeTracker: {
        initialState: graph.serialize(),
        activeState: graph.serialize(),
        undoQueue: [] as unknown[],
        reset(state: unknown) {
          this.activeState = state
          this.initialState = state
        },
        updateModified() {
          workflow.isModified =
            JSON.stringify(this.initialState) !== JSON.stringify(this.activeState)
          drafts[workflow.path] = graph.serialize()
        }
      }
    }
    comfy.workflows.activeWorkflow = workflow

    expect(await runInNewContext(openWorkflowScript(view({ layout: placed })), comfy.context)).toBe(
      true
    )
    expect(drafts['workflows/x.json']).toEqual({
      nodes: [
        { id: 'pos', pos: [0, 0], size: [100, 50] },
        { id: 'save', pos: [800, -40], size: [320, 400] }
      ],
      groups: [{ title: '2. Result', bounding: [780, -100, 360, 480] }]
    })
    expect(workflow.isModified).toBe(false)
    expect(workflow.changeTracker.undoQueue).toEqual([])
  })

  it('lays the graph out on a ComfyUI whose workflow has no change tracker', async () => {
    const comfy = comfyWithNodes(['save'])
    comfy.workflows.activeWorkflow = { path: 'workflows/x.json', changeTracker: null }

    expect(await runInNewContext(openWorkflowScript(view({ layout: placed })), comfy.context)).toBe(
      true
    )
    expect(comfy.node('save')).toMatchObject({ pos: [800, -40], size: [320, 400] })
    expect(comfy.fitted).toHaveLength(1)
  })

  it('shows the outputs of the run on its output nodes', async () => {
    const outputs = {
      save: { images: [{ filename: 'cut.png', subfolder: 'apps', type: 'output' }] }
    }
    const getJobDetail = vi.fn(async () => ({ outputs }))
    const comfy = comfyWithNodes(['pos', 'save'], { getJobDetail, fetchApi: vi.fn() })

    expect(
      await runInNewContext(openWorkflowScript(view({ promptId: 'run-1' })), comfy.context)
    ).toBe(true)
    await settled()
    expect(getJobDetail).toHaveBeenCalledWith('run-1')
    expect(comfy.app['nodeOutputs']).toEqual(outputs)
  })

  it('reads the outputs from the history on a ComfyUI that has no job details', async () => {
    const outputs = {
      save: { images: [{ filename: 'cut.webm', type: 'output' }], animated: [true] }
    }
    const fetchApi = vi.fn(async () => ({ ok: true, json: async () => ({ 'run-1': { outputs } }) }))
    const comfy = comfyWithNodes(['save'], { fetchApi })

    expect(
      await runInNewContext(openWorkflowScript(view({ promptId: 'run-1' })), comfy.context)
    ).toBe(true)
    await settled()
    expect(fetchApi).toHaveBeenCalledWith('/history/run-1')
    expect(comfy.app['nodeOutputs']).toEqual(outputs)
  })

  it('still says it opened when the run has no outputs to show or the layout cannot be placed', async () => {
    const comfy = comfyWithNodes(['save'], {
      getJobDetail: () => Promise.reject(new Error('gone')),
      fetchApi: async () => ({ ok: false })
    })
    comfy.context.window.LiteGraph.createNode = () => {
      throw new Error('no notes here')
    }
    const layout: WorkflowLayout = {
      nodes: {},
      groups: [],
      notes: [{ text: 'x', box: [0, 0, 10, 10] }]
    }

    expect(
      await runInNewContext(openWorkflowScript(view({ layout, promptId: 'run-1' })), comfy.context)
    ).toBe(true)
    await settled()
    expect(comfy.app['nodeOutputs']).toEqual({})
  })

  it("says it opened as soon as the graph loads, with the run's outputs still on the way", async () => {
    const comfy = comfyWithNodes(['save'], {
      getJobDetail: () => new Promise(() => undefined),
      fetchApi: vi.fn()
    })

    expect(
      await runInNewContext(openWorkflowScript(view({ promptId: 'run-1' })), comfy.context)
    ).toBe(true)
  })

  it('leaves the outputs off a workflow the person switched to before they came', async () => {
    const outputs = { save: { images: [{ filename: 'cut.png', type: 'output' }] } }
    const detail = deferred<{ outputs: typeof outputs }>()
    const comfy = comfyWithNodes(['save'], {
      getJobDetail: () => detail.promise,
      fetchApi: vi.fn()
    })

    expect(
      await runInNewContext(openWorkflowScript(view({ promptId: 'run-1' })), comfy.context)
    ).toBe(true)
    comfy.switchWorkflow()
    detail.resolve({ outputs })
    await settled()

    expect(comfy.app['nodeOutputs']).toEqual({})
  })

  it('leaves the outputs off the nodes of a workflow ComfyUI put in before making it the active one', async () => {
    const outputs = { save: { images: [{ filename: 'cut.png', type: 'output' }] } }
    const detail = deferred<{ outputs: typeof outputs }>()
    const comfy = comfyWithNodes(['save'], {
      getJobDetail: () => detail.promise,
      fetchApi: vi.fn()
    })

    expect(
      await runInNewContext(openWorkflowScript(view({ promptId: 'run-1' })), comfy.context)
    ).toBe(true)
    comfy.replaceNodes()
    detail.resolve({ outputs })
    await settled()

    expect(comfy.app['nodeOutputs']).toEqual({})
  })

  it('leaves the outputs off a workflow switched to after the five-second wait for them', async () => {
    const outputs = { save: { images: [{ filename: 'cut.png', type: 'output' }] } }
    const detail = deferred<{ outputs: typeof outputs }>()
    const comfy = comfyWithNodes(['save'], {
      getJobDetail: () => detail.promise,
      fetchApi: vi.fn()
    })

    expect(
      await runInNewContext(openWorkflowScript(view({ promptId: 'run-1' })), comfy.context)
    ).toBe(true)
    comfy.passTime(OUTPUTS_WAIT_MS)
    comfy.switchWorkflow()
    detail.resolve({ outputs })
    await settled()

    expect(comfy.app['nodeOutputs']).toEqual({})
  })

  it('leaves the outputs off once the five-second wait for them is over', async () => {
    const outputs = { save: { images: [{ filename: 'cut.png', type: 'output' }] } }
    const detail = deferred<{ outputs: typeof outputs }>()
    const comfy = comfyWithNodes(['save'], {
      getJobDetail: () => detail.promise,
      fetchApi: vi.fn()
    })

    expect(
      await runInNewContext(openWorkflowScript(view({ promptId: 'run-1' })), comfy.context)
    ).toBe(true)
    comfy.passTime(OUTPUTS_WAIT_MS)
    detail.resolve({ outputs })
    await settled()

    expect(comfy.app['nodeOutputs']).toEqual({})
  })

  it('shows outputs that come before the five-second wait is over', async () => {
    const outputs = { save: { images: [{ filename: 'cut.png', type: 'output' }] } }
    const detail = deferred<{ outputs: typeof outputs }>()
    const comfy = comfyWithNodes(['save'], {
      getJobDetail: () => detail.promise,
      fetchApi: vi.fn()
    })

    expect(
      await runInNewContext(openWorkflowScript(view({ promptId: 'run-1' })), comfy.context)
    ).toBe(true)
    comfy.passTime(OUTPUTS_WAIT_MS - 1)
    detail.resolve({ outputs })
    await settled()

    expect(comfy.app['nodeOutputs']).toEqual(outputs)
  })

  it('places nothing when ComfyUI did not take the graph', async () => {
    const comfy = comfyWithNodes(['save'])
    comfy.app['loadApiJson'] = () => false
    const layout: WorkflowLayout = { nodes: { save: { pos: [5, 5] } }, groups: [], notes: [] }

    expect(await runInNewContext(openWorkflowScript(view({ layout })), comfy.context)).toBe(false)
    expect(comfy.node('save')?.pos).toEqual([0, 0])
  })
})

describe('the ComfyUI page a workflow loads into', () => {
  it.each([
    ['http://127.0.0.1:8188/?x=1', 'http://127.0.0.1:8188', true],
    ['https://cloud.comfy.org/', 'https://cloud.comfy.org/?utm_source=a', true],
    ['data:text/html,splash', 'http://127.0.0.1:8188', false],
    ['http://127.0.0.1:8189/', 'http://127.0.0.1:8188', false],
    ['https://cloud.comfy.org.example.com/', 'https://cloud.comfy.org/', false],
    ['not a url', 'http://127.0.0.1:8188', false]
  ])('%s for a ComfyUI at %s is %s', (pageUrl, comfyUrl, expected) => {
    expect(isComfyPage(pageUrl, comfyUrl)).toBe(expected)
  })
})

describe('the script that loads a saved graph into the ComfyUI page', () => {
  const graph = { nodes: [{ id: 1, type: 'Note', widgets_values: ['"});globalThis.hacked=1;//'] }] }

  it('hands the graph and name to loadGraphData as data, never as code', async () => {
    const calls: unknown[][] = []
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      loadGraphData: (...args: unknown[]) => {
        calls.push(args)
      }
    })

    expect(await runInNewContext(openGraphScript(graph, 'fox'), context)).toBe(true)
    expect(calls).toEqual([[graph, true, true, 'fox']])
    expect(context['hacked']).toBeUndefined()
  })

  it('opens in a tab of its own when an open or saved workflow already has that name', async () => {
    const taken = new Set(['workflows/fox.json', 'workflows/fox (2).json'])
    const calls: unknown[][] = []
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      loadGraphData: (...args: unknown[]) => {
        calls.push(args)
      },
      extensionManager: {
        workflow: { getWorkflowByPath: (path: string) => (taken.has(path) ? { path } : null) }
      }
    })

    expect(await runInNewContext(openGraphScript(graph, 'fox'), context)).toBe(true)
    expect(calls).toEqual([[graph, true, true, 'fox (3)']])
  })

  it('does not refresh the model lists when it opens a graph', async () => {
    const refresh = vi.fn()
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      refreshComboInNodes: refresh,
      loadGraphData: () => undefined
    })

    expect(await runInNewContext(openGraphScript(graph, 'fox'), context)).toBe(true)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('says it did not open in a ComfyUI that cannot load a graph', async () => {
    const context = page({ graph: {}, canvas: {}, loadApiJson: () => undefined })

    expect(await runInNewContext(openGraphScript(graph, 'fox'), context)).toBe(false)
  })
})

describe('the script that opens a saved workflow from the editor’s own workflow list', () => {
  const state = { nodes: [], links: [] }

  function savedWorkflow(path: string) {
    const workflow = {
      path,
      isLoaded: false,
      activeState: null as unknown,
      initialState: null as unknown,
      load: vi.fn(async () => {
        workflow.isLoaded = true
        workflow.initialState = state
      })
    }
    return workflow
  }

  function editor(workflows: Record<string, unknown>) {
    const calls: unknown[][] = []
    const store = {
      activeWorkflow: null as { path: string } | null,
      getWorkflowByPath: (path: string) => workflows[path] ?? null,
      syncWorkflows: vi.fn(async () => {})
    }
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      loadGraphData: (...args: unknown[]) => {
        calls.push(args)
      },
      extensionManager: { workflow: store }
    })
    return { calls, store, context }
  }

  it('loads the stored workflow itself, so Save updates that file instead of asking for a new name', async () => {
    const portrait = savedWorkflow('workflows/portrait.json')
    const { calls, context } = editor({ 'workflows/portrait.json': portrait })

    expect(await runInNewContext(openPersistedWorkflowScript('portrait.json'), context)).toBe(true)

    expect(portrait.load).toHaveBeenCalledOnce()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.slice(0, 3)).toEqual([state, true, true])
    expect(calls[0]![3]).toBe(portrait)
  })

  it('refreshes the editor’s workflow list when the file was saved after the page loaded', async () => {
    const workflows: Record<string, unknown> = {}
    const { calls, store, context } = editor(workflows)
    store.syncWorkflows.mockImplementation(async () => {
      workflows['workflows/video/new.json'] = savedWorkflow('workflows/video/new.json')
    })

    expect(await runInNewContext(openPersistedWorkflowScript('video/new.json'), context)).toBe(true)
    expect(store.syncWorkflows).toHaveBeenCalledOnce()
    expect(calls).toHaveLength(1)
  })

  it('only brings forward a workflow that is already the open tab', async () => {
    const portrait = savedWorkflow('workflows/portrait.json')
    const { calls, store, context } = editor({ 'workflows/portrait.json': portrait })
    store.activeWorkflow = { path: 'workflows/portrait.json' }

    expect(await runInNewContext(openPersistedWorkflowScript('portrait.json'), context)).toBe(true)
    expect(calls).toEqual([])
  })

  it('says it did not open a file the editor does not know, or an editor with no workflow list', async () => {
    const { calls, context } = editor({})
    const older = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      loadGraphData: vi.fn()
    })

    expect(await runInNewContext(openPersistedWorkflowScript('gone.json'), context)).toBe(false)
    expect(await runInNewContext(openPersistedWorkflowScript('gone.json'), older)).toBe(false)
    expect(calls).toEqual([])
  })

  it('hands the saved path to the editor as data, never as code', async () => {
    const tricky = `a"),globalThis.hacked=1,("b.json`
    const looked: string[] = []
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      loadGraphData: () => undefined,
      extensionManager: {
        workflow: {
          getWorkflowByPath: (path: string) => {
            looked.push(path)
            return null
          }
        }
      }
    })

    expect(await runInNewContext(openPersistedWorkflowScript(tricky), context)).toBe(false)
    expect(looked[0]).toBe(`workflows/${tricky}`)
    expect(context['hacked']).toBeUndefined()
  })
})

describe('refreshing the model lists of an open ComfyUI page', () => {
  it('asks the page to list its models again', async () => {
    const refresh = vi.fn(async () => undefined)
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      refreshComboInNodes: refresh
    })

    expect(await runInNewContext(REFRESH_MODEL_LISTS_SCRIPT, context)).toBe(true)
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('checks the open workflow for missing models again once the lists are fresh', async () => {
    const calls: string[] = []
    const rescan = vi.fn(async () => {
      calls.push('rescan')
    })
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      refreshComboInNodes: async () => {
        calls.push('lists')
      },
      refreshMissingModels: rescan
    })

    expect(await runInNewContext(REFRESH_MODEL_LISTS_SCRIPT, context)).toBe(true)
    expect(calls).toEqual(['lists', 'rescan'])
    expect(rescan).toHaveBeenCalledWith({ silent: true, reloadDefs: false })
  })

  it('says it did not refresh when the missing-model check fails', async () => {
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      refreshComboInNodes: async () => undefined,
      refreshMissingModels: () => Promise.reject(new Error('offline'))
    })

    expect(await runInNewContext(REFRESH_MODEL_LISTS_SCRIPT, context)).toBe(false)
  })

  it('says it did not refresh when the page fails, cannot refresh, or is not ComfyUI yet', async () => {
    const failing = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      refreshComboInNodes: () => Promise.reject(new Error('offline'))
    })
    const older = page({ graph: {}, canvas: {}, loadApiJson: () => undefined })
    const starting = page(undefined)

    expect(await runInNewContext(REFRESH_MODEL_LISTS_SCRIPT, failing)).toBe(false)
    expect(await runInNewContext(REFRESH_MODEL_LISTS_SCRIPT, older)).toBe(false)
    expect(await runInNewContext(REFRESH_MODEL_LISTS_SCRIPT, starting)).toBe(false)
  })
})

describe('promptPrefill sanitization and delivery in meta', () => {
  const VALID_PREFILL = {
    text: '  cyberpunk neon alley at dusk  ',
    target: {
      nodeId: 6,
      nodeType: 'CLIPTextEncode',
      widgetName: 'text',
      widgetIndex: 0,
      subgraphTarget: {
        subgraphId: 'sg-1234',
        nodeId: 12,
        nodeType: 'CLIPTextEncode',
        widgetName: 'prompt',
        widgetIndex: 1
      }
    }
  }

  it('forwards sanitized promptPrefill in meta to loadGraphData and loadApiJson', async () => {
    const graphCalls: unknown[][] = []
    const apiCalls: unknown[][] = []
    const context = page({
      graph: {},
      canvas: {},
      loadGraphData: (...args: unknown[]) => {
        graphCalls.push(args)
      },
      loadApiJson: (...args: unknown[]) => {
        apiCalls.push(args)
      }
    })

    const graph = { nodes: [{ id: 6, type: 'CLIPTextEncode' }] }
    expect(
      await runInNewContext(
        openGraphScript(graph, 'Flux Portrait', { promptPrefill: VALID_PREFILL }),
        context
      )
    ).toBe(true)
    expect(graphCalls).toHaveLength(1)
    expect(graphCalls[0]?.[4]).toEqual({
      promptPrefill: {
        text: 'cyberpunk neon alley at dusk',
        target: {
          nodeId: 6,
          nodeType: 'CLIPTextEncode',
          widgetName: 'text',
          widgetIndex: 0,
          subgraphTarget: {
            subgraphId: 'sg-1234',
            nodeId: 12,
            nodeType: 'CLIPTextEncode',
            widgetName: 'prompt',
            widgetIndex: 1
          }
        }
      }
    })

    const request = accepted({ prompt: PROMPT, where: 'local', name: 'Flux API' })
    expect(
      await runInNewContext(
        openWorkflowScript({ ...request, attribution: { promptPrefill: VALID_PREFILL } }),
        context
      )
    ).toBe(true)
    expect(apiCalls).toHaveLength(1)
    expect(apiCalls[0]?.[2]).toEqual({
      promptPrefill: {
        text: 'cyberpunk neon alley at dusk',
        target: {
          nodeId: 6,
          nodeType: 'CLIPTextEncode',
          widgetName: 'text',
          widgetIndex: 0,
          subgraphTarget: {
            subgraphId: 'sg-1234',
            nodeId: 12,
            nodeType: 'CLIPTextEncode',
            widgetName: 'prompt',
            widgetIndex: 1
          }
        }
      }
    })
  })

  it('drops empty, oversize, or malformed promptPrefill payloads', () => {
    expect(sanitizePromptPrefill(null)).toBeUndefined()
    expect(sanitizePromptPrefill({ text: '   ', target: VALID_PREFILL.target })).toBeUndefined()
    expect(
      sanitizePromptPrefill({ text: 'a'.repeat(4097), target: VALID_PREFILL.target })
    ).toBeUndefined()
    expect(
      sanitizePromptPrefill({
        text: 'ok',
        target: { ...VALID_PREFILL.target, nodeId: -1 }
      })
    ).toBeUndefined()
    expect(
      sanitizePromptPrefill({
        text: 'ok',
        target: { ...VALID_PREFILL.target, subgraphTarget: { nodeId: 'bad' } }
      })
    ).toBeUndefined()
    expect(
      sanitizePromptPrefill({
        text: 'ok',
        target: {
          ...VALID_PREFILL.target,
          subgraphTarget: { ...VALID_PREFILL.target.subgraphTarget, subgraphId: '   ' }
        }
      })
    ).toBeUndefined()
    expect(
      sanitizePromptPrefill({
        text: 'ok',
        target: {
          ...VALID_PREFILL.target,
          subgraphTarget: { ...VALID_PREFILL.target.subgraphTarget, nodeType: 42 }
        }
      })
    ).toBeUndefined()
    expect(
      sanitizeWorkflowLoadAttribution({
        promptPrefill: { text: '', target: VALID_PREFILL.target }
      })
    ).toBeNull()
    expect(
      sanitizePromptPrefill({
        text: 'ok',
        target: { ...VALID_PREFILL.target, widgetIndex: 256 }
      })?.target.widgetIndex
    ).toBe(256)
    expect(
      sanitizePromptPrefill({
        text: 'ok',
        target: { ...VALID_PREFILL.target, widgetIndex: 257 }
      })
    ).toBeUndefined()
    expect(
      sanitizePromptPrefill({
        text: 'ok',
        target: {
          ...VALID_PREFILL.target,
          subgraphTarget: { ...VALID_PREFILL.target.subgraphTarget, widgetIndex: 257 }
        }
      })
    ).toBeUndefined()
    const template200 = 't'.repeat(200)
    expect(sanitizeWorkflowLoadAttribution({ templateName: template200 })?.templateName).toBe(
      template200
    )
    expect(sanitizeWorkflowLoadAttribution({ templateName: 't'.repeat(201) })).toBeNull()
  })
})

describe('workflow-bound search attribution stamping (F28)', () => {
  const graph = { nodes: [{ id: 1, type: 'SaveImage' }] }

  it('does not stamp an unrelated activeWorkflow when the user switches tabs mid-load', async () => {
    const loadGate = deferred<boolean>()
    const unrelatedTab: Record<string, unknown> = {
      path: 'workflows/Other Tab.json',
      searchId: 'srch_existing',
      searchSessionId: 'sess_existing'
    }
    const workflows = {
      activeWorkflow: { path: 'workflows/Initial.json' } as Record<string, unknown>,
      getWorkflowByPath: () => null
    }
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      loadGraphData: () => loadGate.promise,
      extensionManager: { workflow: workflows }
    })

    const run = runInNewContext(
      openGraphScript(graph, 'Wan 2.2', {
        searchId: 'srch_new',
        searchSessionId: 'sess_new',
        templateName: 'video_wan2_2_14b_t2v'
      }),
      context
    ) as Promise<boolean>

    workflows.activeWorkflow = unrelatedTab
    loadGate.resolve(true)
    expect(await run).toBe(true)

    expect(unrelatedTab).toEqual({
      path: 'workflows/Other Tab.json',
      searchId: 'srch_existing',
      searchSessionId: 'sess_existing'
    })
  })

  it('stamps the launched workflow by path or return value even if activeWorkflow switched mid-load', async () => {
    const loadGate = deferred<boolean>()
    const launchedTab: Record<string, unknown> = { path: 'workflows/Wan 2.2.json' }
    const otherTab: Record<string, unknown> = { path: 'workflows/Other Tab.json' }
    const registered = new Map<string, Record<string, unknown>>()
    const workflows = {
      activeWorkflow: otherTab,
      getWorkflowByPath: (workflowPath: string) => registered.get(workflowPath) ?? null
    }
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      loadGraphData: () => {
        registered.set('workflows/Wan 2.2.json', launchedTab)
        return loadGate.promise
      },
      extensionManager: { workflow: workflows }
    })

    const run = runInNewContext(
      openGraphScript(graph, 'Wan 2.2', {
        searchId: 'srch_new',
        searchSessionId: 'sess_new',
        templateName: 'video_wan2_2_14b_t2v'
      }),
      context
    ) as Promise<boolean>

    loadGate.resolve(true)
    expect(await run).toBe(true)

    expect(launchedTab).toEqual({
      path: 'workflows/Wan 2.2.json',
      searchId: 'srch_new',
      searchSessionId: 'sess_new',
      templateName: 'video_wan2_2_14b_t2v'
    })
    expect(otherTab).toEqual({ path: 'workflows/Other Tab.json' })
  })

  it('clears stale searchSessionId and searchId on a matching workflow when absent from meta', async () => {
    const matchingTab: Record<string, unknown> = {
      path: 'workflows/Flux Portrait.json',
      searchId: 'srch_stale',
      searchSessionId: 'sess_stale'
    }
    const context = page({
      graph: {},
      canvas: {},
      loadApiJson: () => undefined,
      loadGraphData: () => matchingTab,
      extensionManager: {
        workflow: {
          activeWorkflow: matchingTab,
          getWorkflowByPath: () => null
        }
      }
    })

    expect(
      await runInNewContext(
        openGraphScript(graph, 'Flux Portrait', { searchId: 'srch_fresh' }),
        context
      )
    ).toBe(true)
    expect(matchingTab).toEqual({
      path: 'workflows/Flux Portrait.json',
      searchId: 'srch_fresh'
    })

    expect(
      await runInNewContext(
        openGraphScript(graph, 'Flux Portrait', { templateName: 'image_flux2' }),
        context
      )
    ).toBe(true)
    expect(matchingTab).toEqual({
      path: 'workflows/Flux Portrait.json',
      templateName: 'image_flux2'
    })
  })
})
