import { describe, expect, it } from 'vitest'

import { appsQuitPrompt, QUIT_BUTTON, templateDownloadQuitPrompt } from './appsQuitPrompt'

const COPY: Record<string, string> = {
  'quitWhileMaking.message': 'Quit Comfy?',
  'quitWhileMaking.detailUnnamed': 'An app is still making something. Quitting stops it.',
  'quitWhileMaking.stopAndQuit': 'Stop and quit',
  'quitWhileMaking.dontQuit': "Don't quit",
  'appsQuit.message': 'Quit anyway?',
  'appsQuit.detailOne': '{app} is still making something. Quitting stops it.',
  'appsQuit.detailMany': '{count} apps are still making something. Quitting stops them.',
  'appsQuit.quit': 'Quit',
  'appsQuit.cancel': 'Cancel',
  'shareQuit.detailOne': "{name} hasn't finished sharing. Quitting stops it.",
  'shareQuit.detailMany': "{count} builds haven't finished sharing. Quitting stops them.",
  'shareQuit.continuesOne':
    "{name} hasn't finished sharing. It continues when you open Comfy again.",
  'shareQuit.continuesMany':
    "{count} builds haven't finished sharing. They continue when you open Comfy again.",
  'templateQuit.title': 'Template models are still downloading',
  'templateQuit.message': 'Quitting now will pause the download.',
  'templateQuit.quit': 'Quit anyway',
  'templateQuit.cancel': 'Keep downloading'
}

function t(key: string, params: Record<string, string | number> = {}): string {
  return (COPY[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
}

const stopping = (name: string) => ({ name, continuesNextStart: false })
const continuing = (name: string) => ({ name, continuesNextStart: true })

describe('appsQuitPrompt', () => {
  it('asks nothing while no app is making something', () => {
    expect(
      appsQuitPrompt({ running: 0, onlyTitle: null, downloading: true, shares: [] }, t)
    ).toBeNull()
  })

  it('names the one app and what each button does, with the safe answer as the default', () => {
    const prompt = appsQuitPrompt(
      { running: 1, onlyTitle: 'Remove Background', downloading: false, shares: [] },
      t
    )

    expect(prompt).toMatchObject({
      message: 'Quit Comfy?',
      detail: 'Remove Background is still making something. Quitting stops it.',
      buttons: ['Stop and quit', "Don't quit"],
      noLink: true,
      defaultId: 1,
      cancelId: 1
    })
    expect(prompt?.buttons[QUIT_BUTTON]).toBe('Stop and quit')
  })

  it('says one app, not 1 apps, when the one running app has no title', () => {
    expect(
      appsQuitPrompt({ running: 1, onlyTitle: null, downloading: false, shares: [] }, t)?.detail
    ).toBe('An app is still making something. Quitting stops it.')
  })

  it('counts two or more apps', () => {
    expect(
      appsQuitPrompt({ running: 2, onlyTitle: null, downloading: false, shares: [] }, t)?.detail
    ).toBe('2 apps are still making something. Quitting stops them.')
  })

  it('asks one question that also names the template download', () => {
    expect(
      appsQuitPrompt(
        { running: 1, onlyTitle: 'Remove Background', downloading: true, shares: [] },
        t
      )?.detail
    ).toBe(
      'Remove Background is still making something. Quitting stops it.\n\nQuitting now will pause the download.'
    )
  })

  it.each([
    [[stopping('Studio')], "Studio hasn't finished sharing. Quitting stops it."],
    [
      [stopping('Studio'), stopping('Video')],
      "2 builds haven't finished sharing. Quitting stops them."
    ],
    [
      [continuing('Studio')],
      "Studio hasn't finished sharing. It continues when you open Comfy again."
    ],
    [
      [continuing('Studio'), continuing('Video')],
      "2 builds haven't finished sharing. They continue when you open Comfy again."
    ],
    [
      [continuing('Studio'), stopping('Video')],
      "Video hasn't finished sharing. Quitting stops it.\n\nStudio hasn't finished sharing. It continues when you open Comfy again."
    ]
  ])('asks about unfinished shares while no app runs: %j', (shares, detail) => {
    expect(
      appsQuitPrompt({ running: 0, onlyTitle: null, downloading: false, shares }, t)
    ).toMatchObject({
      message: 'Quit anyway?',
      detail,
      buttons: ['Quit', 'Cancel'],
      noLink: true,
      defaultId: 1,
      cancelId: 1
    })
  })

  it('asks one question about apps, shares and the template download', () => {
    expect(
      appsQuitPrompt(
        { running: 2, onlyTitle: null, downloading: true, shares: [stopping('Studio')] },
        t
      )?.detail
    ).toBe(
      "2 apps are still making something. Quitting stops them.\n\nStudio hasn't finished sharing. Quitting stops it.\n\nQuitting now will pause the download."
    )
  })
})

describe('templateDownloadQuitPrompt', () => {
  it('shows the short heading as the main text and the explanation below it', () => {
    const prompt = templateDownloadQuitPrompt(t)

    expect(prompt).toMatchObject({
      message: 'Template models are still downloading',
      detail: 'Quitting now will pause the download.',
      buttons: ['Quit anyway', 'Keep downloading'],
      noLink: true,
      defaultId: 1,
      cancelId: 1
    })
    expect(prompt.title).toBeUndefined()
    expect(prompt.buttons[QUIT_BUTTON]).toBe('Quit anyway')
  })
})
