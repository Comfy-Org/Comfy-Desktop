import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runGateScript, type RunGateState } from './comfyRunGateScript'

const TEXT = {
  waiting: 'Waiting for models to download',
  waitingDetail: '41% downloaded.',
  cancel: 'Cancel',
  ready: 'Models downloaded',
  readyDetail: 'Press Run to run the workflow.',
  failed: "Couldn't download the models",
  failedDetail: "The workflow didn't run.",
  cancelled: 'Download cancelled',
  cancelledDetail: "The workflow didn't run."
}

function gate(
  downloading: string[],
  failed: string[] = [],
  cancelled: string[] = []
): RunGateState {
  return { downloading, failed, cancelled, text: TEXT }
}

const LORA_PROMPT = {
  output: {
    '1': {
      class_type: 'LoraLoader',
      inputs: { lora_name: 'style\\lora.safetensors', strength: 1 }
    },
    '2': { class_type: 'KSampler', inputs: { seed: 5, model: ['1', 0] } }
  }
}

interface FakeComfy {
  queued: ReturnType<typeof vi.fn>
  toast: {
    loading: ReturnType<typeof vi.fn>
    dismiss: ReturnType<typeof vi.fn>
    error: ReturnType<typeof vi.fn>
    info: ReturnType<typeof vi.fn>
  }
  workflow: { activeWorkflow: object | null }
  app: {
    queuePrompt: (...args: unknown[]) => Promise<boolean>
    graphToPrompt: () => Promise<unknown>
  }
}

function comfyWindow(prompt: unknown = LORA_PROMPT): FakeComfy {
  const queued = vi.fn().mockResolvedValue(true)
  const toast = { loading: vi.fn(), dismiss: vi.fn(), error: vi.fn(), info: vi.fn() }
  const workflow = { activeWorkflow: { path: 'workflows/lora.json' } as object | null }
  const app = {
    queuePrompt: queued,
    graphToPrompt: vi.fn().mockResolvedValue(prompt),
    extensionManager: { toast, workflow }
  }
  Reflect.set(window, 'comfyAPI', { app: { app } })
  return { queued, toast, workflow, app }
}

function push(state: RunGateState): void {
  new Function(runGateScript(state))()
}

function cancelOf(comfy: FakeComfy): () => void {
  const options = comfy.toast.loading.mock.lastCall![1] as { action: { onClick: () => void } }
  return options.action.onClick
}

describe('runGateScript', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    Reflect.deleteProperty(window, 'comfyAPI')
    Reflect.deleteProperty(window, '__comfyDesktopRunGate')
  })

  it('holds a run that uses a model still downloading and shows how far it has got', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))

    expect(await comfy.app.queuePrompt(0, 1)).toBe(false)

    expect(comfy.queued).not.toHaveBeenCalled()
    expect(comfy.toast.loading).toHaveBeenCalledWith(
      TEXT.waiting,
      expect.objectContaining({ description: TEXT.waitingDetail })
    )
  })

  it('lets a run through when it uses none of the downloading models', async () => {
    const comfy = comfyWindow()
    push(gate(['other.safetensors']))

    expect(await comfy.app.queuePrompt(0, 1)).toBe(true)

    expect(comfy.queued).toHaveBeenCalledWith(0, 1)
    expect(comfy.toast.loading).not.toHaveBeenCalled()
  })

  it('runs the held workflow once, with the same arguments, when its models are in place', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))
    await comfy.app.queuePrompt(0, 1)
    await comfy.app.queuePrompt(0, 1)

    push(gate([]))

    expect(comfy.queued).toHaveBeenCalledExactlyOnceWith(0, 1)
    expect(comfy.toast.dismiss).toHaveBeenCalled()
  })

  it('keeps waiting while one of the models it uses is still downloading', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))
    await comfy.app.queuePrompt(0, 1)

    push(gate(['lora.safetensors']))

    expect(comfy.queued).not.toHaveBeenCalled()
    expect(comfy.toast.loading).toHaveBeenCalledTimes(2)
  })

  it('does not run when another workflow tab is open by the time the models are ready', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))
    await comfy.app.queuePrompt(0, 1)
    comfy.workflow.activeWorkflow = { path: 'workflows/other.json' }

    push(gate([]))

    expect(comfy.queued).not.toHaveBeenCalled()
    expect(comfy.toast.info).toHaveBeenCalledWith(TEXT.ready, { description: TEXT.readyDetail })
  })

  it('says the models did not download and runs nothing when the download stops', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))
    await comfy.app.queuePrompt(0, 1)

    push(gate([], ['lora.safetensors']))

    expect(comfy.queued).not.toHaveBeenCalled()
    expect(comfy.toast.error).toHaveBeenCalledWith(TEXT.failed, { description: TEXT.failedDetail })
  })

  it('says the download was cancelled and runs nothing when the person cancels it', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))
    await comfy.app.queuePrompt(0, 1)

    push(gate([], [], ['lora.safetensors']))

    expect(comfy.queued).not.toHaveBeenCalled()
    expect(comfy.toast.error).not.toHaveBeenCalled()
    expect(comfy.toast.info).toHaveBeenCalledWith(TEXT.cancelled, {
      description: TEXT.cancelledDetail
    })
  })

  it('drops the held run on Cancel, so the finished download runs nothing', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))
    await comfy.app.queuePrompt(0, 1)

    cancelOf(comfy)()
    push(gate([]))

    expect(comfy.queued).not.toHaveBeenCalled()
    expect(comfy.toast.dismiss).toHaveBeenCalled()
  })

  it('wraps Run only once however often Desktop sends the state', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))
    const wrapped = comfy.app.queuePrompt
    push(gate(['lora.safetensors']))

    expect(comfy.app.queuePrompt).toBe(wrapped)
  })

  it('drops the waiting run when Run is pressed again for a graph that no longer uses the model', async () => {
    const comfy = comfyWindow()
    push(gate(['lora.safetensors']))
    await comfy.app.queuePrompt(0, 1)
    comfy.app.graphToPrompt = vi.fn().mockResolvedValue({ output: {} })

    expect(await comfy.app.queuePrompt(0, 1)).toBe(true)
    push(gate([]))

    expect(comfy.queued, 'only the newer run goes ahead').toHaveBeenCalledOnce()
  })

  it('holds nothing when the tab changes while the graph is being read', async () => {
    const comfy = comfyWindow()
    let readGraph: (prompt: unknown) => void = () => {}
    comfy.app.graphToPrompt = () => new Promise((resolve) => (readGraph = resolve))
    push(gate(['lora.safetensors']))

    const run = comfy.app.queuePrompt(0, 1)
    comfy.workflow.activeWorkflow = { path: 'workflows/other.json' }
    readGraph(LORA_PROMPT)

    expect(await run).toBe(false)
    push(gate([]))
    expect(comfy.queued).not.toHaveBeenCalled()
    expect(comfy.toast.loading).not.toHaveBeenCalled()
  })

  it('lets two quick runs through when neither uses a downloading model', async () => {
    const comfy = comfyWindow({ output: {} })
    const reads: Array<(prompt: unknown) => void> = []
    comfy.app.graphToPrompt = () => new Promise((resolve) => reads.push(resolve))
    push(gate(['lora.safetensors']))

    const first = comfy.app.queuePrompt(0, 1)
    const second = comfy.app.queuePrompt(0, 1)
    for (const read of reads) read({ output: {} })

    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(comfy.queued).toHaveBeenCalledTimes(2)
  })

  it('runs at once when the download finished while the graph was being read', async () => {
    const comfy = comfyWindow()
    let readGraph: (prompt: unknown) => void = () => {}
    comfy.app.graphToPrompt = () => new Promise((resolve) => (readGraph = resolve))
    push(gate(['lora.safetensors']))

    const run = comfy.app.queuePrompt(0, 1)
    push(gate([]))
    readGraph(LORA_PROMPT)
    await run

    expect(comfy.queued).toHaveBeenCalledExactlyOnceWith(0, 1)
  })

  it('lets the run through when the graph cannot be read', async () => {
    const comfy = comfyWindow()
    comfy.app.graphToPrompt = vi.fn().mockRejectedValue(new Error('graph busy'))
    push(gate(['lora.safetensors']))

    expect(await comfy.app.queuePrompt(0, 1)).toBe(true)
    expect(comfy.queued).toHaveBeenCalledOnce()
  })

  it('waits for ComfyUI to start before taking over Run', async () => {
    push(gate(['lora.safetensors']))
    const comfy = comfyWindow()

    expect(comfy.app.queuePrompt).toBe(comfy.queued)
    vi.advanceTimersByTime(100)

    expect(comfy.app.queuePrompt).not.toBe(comfy.queued)
    expect(await comfy.app.queuePrompt(0, 1)).toBe(false)
  })

  it('leaves Run alone in a ComfyUI without notices', () => {
    const comfy = comfyWindow()
    Reflect.set(comfy.app, 'extensionManager', {})
    push(gate(['lora.safetensors']))

    expect(comfy.app.queuePrompt).toBe(comfy.queued)
  })
})
