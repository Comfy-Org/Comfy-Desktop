const LEGACY_SHELL_PREFIX = 'comfy.desktop.'

export function shellUiEventName(name: string): string {
  return name.startsWith(LEGACY_SHELL_PREFIX)
    ? `comfy.platform.${name.slice(LEGACY_SHELL_PREFIX.length)}`
    : name
}
