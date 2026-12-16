import { beforeEach, expect, it, vi } from 'vitest'
import { init } from '../i18n'
import type { submitPerformanceTestWorkflow } from '../performanceTestWorkflows'
import { registerAppHandlers } from './registerAppHandlers'

const handlers = vi.hoisted(
  () => new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
)
vi.mock('electron', () => ({ app: { getPath: () => '/test', getVersion: () => '1.0.0' } }))
vi.mock('../telemetry', () => ({}))
vi.mock('../agentClientContext', () => ({ setHardwareProbe: vi.fn() }))
vi.mock('../../devplatform/session', () => ({}))
vi.mock('../../settings', () => ({}))
vi.mock('./shared', async () => ({
  i18n: await import('../i18n'),
  ipcMain: { handle: handlers.set.bind(handlers), on: vi.fn() },
  _operationAborts: new Map(),
  _runningSessions: new Map([['performance-test:studio', { port: 8188 }]]),
  installations: { get: () => null }
}))
vi.mock('../performanceTestExampleWorkflows', () => ({ cancelExampleModelDownload: vi.fn() }))
vi.mock('../performanceTestWorkflows', () => ({
  deletePerformanceTestWorkflow: async () => 'preserved',
  submitPerformanceTestWorkflow: async (
    ...args: Parameters<typeof submitPerformanceTestWorkflow>
  ) => {
    const accepted = args[7]!
    accepted('warmup')
    accepted('measured')
    throw new Error('HTTP 503')
  }
}))

function invoke(channel: string, ...args: unknown[]) {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(channel)
  return handler({}, ...args)
}
beforeEach(() => {
  init('en')
  registerAppHandlers()
})

it('explains why a saved workflow and its results were kept', async () => {
  init('zh')
  await expect(invoke('delete-performance-test-workflow', 'workflow.json')).resolves.toEqual({
    ok: true,
    status: 'preserved',
    message: '此工作流属于已完成的测试，已随测试结果一起保留。'
  })
})

it('localizes the image export error before opening a folder dialog', async () => {
  const run = () => invoke('export-results-image', new ArrayBuffer(0), 'performance-test')
  await expect(run()).resolves.toEqual({
    ok: false,
    message: 'The results image isn’t a valid PNG or is too large. Export it again.'
  })
  init('zh')
  await expect(run()).resolves.toEqual({
    ok: false,
    message: '结果图片不是有效的 PNG 文件或文件过大。请重新导出。'
  })
})

it('keeps the accepted run count and server detail in either language', async () => {
  const run = () =>
    invoke('run-performance-test-workflow', 'performance-test:studio', 'test.json', 3, 1)
  const expected = {
    ok: false,
    submitted: 1,
    preparationRuns: 1,
    totalSubmitted: 2,
    promptIds: ['warmup', 'measured'],
    cancelled: false
  }
  await expect(run()).resolves.toEqual({
    ...expected,
    message: 'Desktop didn’t retry the runs already accepted (2).\n\nHTTP 503'
  })
  init('zh')
  await expect(run()).resolves.toEqual({
    ...expected,
    message: '已接受的任务未重试，共 2 个。\n\nHTTP 503'
  })
})
