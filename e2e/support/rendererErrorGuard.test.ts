import { EventEmitter } from 'node:events'
import type { BrowserContext, WebError } from '@playwright/test'
import { describe, expect, it } from 'vitest'
import { guardRendererErrors, type RendererErrorGuard } from './rendererErrorGuard'

const PANEL_URL = 'file:///app/out/renderer/panel.html?installationId=abc'
const LINK_ERROR_MESSAGE =
  "The requested module '/@fs/embed/build/index.js' does not provide an export named 'createWidget'"

function guardAfterUncaughtError(pageUrl: string, error: Error): RendererErrorGuard {
  const context = new EventEmitter()
  const guard = guardRendererErrors(context as unknown as BrowserContext)
  const webError = { page: () => ({ url: () => pageUrl }), error: () => error }
  context.emit('weberror', webError as unknown as WebError)
  return guard
}

function moduleLinkError(): Error {
  const error = new SyntaxError(LINK_ERROR_MESSAGE)
  error.stack = ''
  return error
}

describe('guardRendererErrors', () => {
  it('names an uncaught error that has a blank stack, like a module that fails to link', () => {
    expect(guardAfterUncaughtError(PANEL_URL, moduleLinkError()).unexpected()).toEqual([
      `uncaught error in file:///app/out/renderer/panel.html: SyntaxError: ${LINK_ERROR_MESSAGE}`
    ])
  })

  it('ignores an uncaught error on a page the app does not serve', () => {
    expect(
      guardAfterUncaughtError('http://127.0.0.1:8188/', moduleLinkError()).unexpected()
    ).toEqual([])
  })
})
