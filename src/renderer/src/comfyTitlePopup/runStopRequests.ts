import { ref } from 'vue'
import type { TitleBarRun } from '@renderer/types/ipc'

export const STOP_ANSWER_MS = 5000

type StopDeadline = number | null

const stopping = ref(new Map<string, StopDeadline>())
const stopFailed = ref(new Set<string>())
const answerTimers = new Map<string, ReturnType<typeof setTimeout>>()
let reportedRuns: readonly TitleBarRun[] | null = null

export const runKey = (run: TitleBarRun): string => `${run.lifeId}:${run.id}`

export const isGoing = (run: TitleBarRun): boolean =>
  run.state === 'running' || run.state === 'queued'

function goingRun(runs: readonly TitleBarRun[], key: string): TitleBarRun | undefined {
  return runs.find((run) => runKey(run) === key && isGoing(run))
}

function clearAnswerTimer(key: string): void {
  const timer = answerTimers.get(key)
  if (timer) clearTimeout(timer)
  answerTimers.delete(key)
}

function setStopping(key: string, deadline: StopDeadline): void {
  if (deadline === null) clearAnswerTimer(key)
  stopping.value = new Map(stopping.value).set(key, deadline)
}

function endStopping(key: string): void {
  clearAnswerTimer(key)
  const next = new Map(stopping.value)
  next.delete(key)
  stopping.value = next
}

function markStopFailed(key: string): void {
  endStopping(key)
  stopFailed.value = new Set(stopFailed.value).add(key)
}

function settle(runs: readonly TitleBarRun[]): void {
  for (const [key, deadline] of stopping.value) {
    const run = goingRun(runs, key)
    if (!run) endStopping(key)
    else if (!run.canStop) {
      if (deadline !== null) setStopping(key, null)
    } else if (deadline === null || Date.now() >= deadline) markStopFailed(key)
  }
  stopFailed.value = new Set([...stopFailed.value].filter((key) => goingRun(runs, key)?.canStop))
}

function answerDue(key: string): void {
  answerTimers.delete(key)
  if (typeof stopping.value.get(key) !== 'number') return
  setStopping(key, 0)
  if (reportedRuns) settle(reportedRuns)
}

export function followReportedRuns(runs: readonly TitleBarRun[]): void {
  reportedRuns = runs
  settle(runs)
}

export function stopFollowingReportedRuns(): void {
  reportedRuns = null
}

export function requestStop(run: TitleBarRun): boolean {
  const key = runKey(run)
  if (stopping.value.has(key)) return false
  const failed = new Set(stopFailed.value)
  failed.delete(key)
  stopFailed.value = failed
  setStopping(key, Date.now() + STOP_ANSWER_MS)
  answerTimers.set(
    key,
    setTimeout(() => answerDue(key), STOP_ANSWER_MS)
  )
  return true
}

export const isStopping = (run: TitleBarRun): boolean => stopping.value.has(runKey(run))

export const didNotStop = (run: TitleBarRun): boolean => stopFailed.value.has(runKey(run))

export function forgetStopRequests(): void {
  for (const key of answerTimers.keys()) clearAnswerTimer(key)
  stopping.value = new Map()
  stopFailed.value = new Set()
  reportedRuns = null
}
