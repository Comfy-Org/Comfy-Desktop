const schedule = globalThis.setTimeout
globalThis.setTimeout = function captureInactivityTimer(callback, delay, ...args) {
  const timer = schedule(callback, delay, ...args)
  if (
    delay === 15 * 60_000 &&
    new Error().stack.includes('SessionManager.scheduleInactivityTimeout')
  ) {
    globalThis.fireDatadogInactivityTimer = () => {
      clearTimeout(timer)
      callback(...args)
    }
  }
  return timer
}
