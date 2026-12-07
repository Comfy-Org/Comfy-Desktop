const RESIZE_OBSERVER_LOOP =
  /^(?:Uncaught )?"?ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)/

export function isBenignBrowserErrorMessage(message: unknown): boolean {
  return typeof message === 'string' && RESIZE_OBSERVER_LOOP.test(message)
}
