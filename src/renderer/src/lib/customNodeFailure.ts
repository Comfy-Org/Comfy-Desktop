type Translate = (
  key: string,
  values: Record<string, unknown>,
  options?: { locale: string }
) => string

export function reportsOnlyCustomNodeFailures(message: string, t: Translate): boolean {
  const lead = (locale?: string): string =>
    t('standalone.customNodesFailedAfterInstall', { nodes: '' }, locale ? { locale } : undefined)
  return [lead(), lead('en')].some((prefix) => prefix !== '' && message.startsWith(prefix))
}
