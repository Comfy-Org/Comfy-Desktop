import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

export const SHELL_RENDERER_ENTRIES = ['panel', 'comfyTitlePopup', 'comfySystemModal'] as const
export type ShellRendererEntry = (typeof SHELL_RENDERER_ENTRIES)[number]

export async function resolveLocalShellBuild(
  checkout: string,
  desktopVersion: string
): Promise<string | null> {
  try {
    const manifest: unknown = JSON.parse(
      await readFile(path.join(checkout, 'package.json'), 'utf8')
    )
    if (
      !manifest ||
      typeof manifest !== 'object' ||
      !('name' in manifest) ||
      manifest.name !== 'comfyui-desktop-2' ||
      !('version' in manifest) ||
      manifest.version !== desktopVersion
    ) {
      return null
    }

    const renderer = path.join(checkout, 'out', 'renderer')
    const entries = await Promise.all(
      SHELL_RENDERER_ENTRIES.map((entry) => stat(path.join(renderer, `${entry}.html`)))
    )
    return entries.every((entry) => entry.isFile()) ? renderer : null
  } catch {
    return null
  }
}
