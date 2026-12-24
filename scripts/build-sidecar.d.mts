import type { Plugin } from 'vite'

export function ensureTemplateSearchSidecar(options?: { force?: boolean }): {
  built: boolean
  outPath: string
}

export function templateSearchSidecar(): Plugin
