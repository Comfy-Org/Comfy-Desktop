import { describe, expect, it } from 'vitest'

import {
  appsQuitQuestion,
  nativeQuitPrompt,
  QUIT_BUTTON,
  quitQuestion,
  templateDownloadQuitQuestion
} from './appsQuitPrompt'

const COPY: Record<string, string> = {
  'quitWhileMaking.message': 'Quit Comfy?',
  'quitWhileMaking.detailUnnamed': 'An app is still making something. Quitting stops it.',
  'quitWhileMaking.stopAndQuit': 'Stop and quit',
  'quitWhileMaking.dontQuit': "Don't quit",
  'appsQuit.detailOne': '{app} is still making something. Quitting stops it.',
  'appsQuit.detailMany': '{count} apps are still making something. Quitting stops them.',
  'templateQuit.title': 'Template models are still downloading',
  'templateQuit.message': 'Quitting now will pause the download.',
  'templateQuit.quit': 'Quit anyway',
  'templateQuit.cancel': 'Keep downloading'
}

function t(key: string, params: Record<string, string | number> = {}): string {
  return (COPY[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]))
}

describe('appsQuitQuestion', () => {
  it('asks nothing while no app is making something', () => {
    expect(appsQuitQuestion({ running: 0, onlyTitle: null, downloading: true }, t)).toBeNull()
  })

  it('names the one app and what each button does', () => {
    expect(
      appsQuitQuestion({ running: 1, onlyTitle: 'Remove Background', downloading: false }, t)
    ).toEqual({
      title: 'Quit Comfy?',
      message: 'Remove Background is still making something. Quitting stops it.',
      confirmLabel: 'Stop and quit',
      cancelLabel: "Don't quit"
    })
  })

  it('says one app, not 1 apps, when the one running app has no title', () => {
    expect(appsQuitQuestion({ running: 1, onlyTitle: null, downloading: false }, t)?.message).toBe(
      'An app is still making something. Quitting stops it.'
    )
  })

  it('counts two or more apps', () => {
    expect(appsQuitQuestion({ running: 2, onlyTitle: null, downloading: false }, t)?.message).toBe(
      '2 apps are still making something. Quitting stops them.'
    )
  })

  it('asks one question that also names the template download', () => {
    expect(
      appsQuitQuestion({ running: 1, onlyTitle: 'Remove Background', downloading: true }, t)
    ).toMatchObject({
      message: 'Remove Background is still making something. Quitting stops it.',
      note: 'Quitting now will pause the download.'
    })
  })
})

describe('templateDownloadQuitQuestion', () => {
  it('leads with the short heading and explains below it', () => {
    expect(templateDownloadQuitQuestion(t)).toEqual({
      title: 'Template models are still downloading',
      message: 'Quitting now will pause the download.',
      confirmLabel: 'Quit anyway',
      cancelLabel: 'Keep downloading'
    })
  })
})

describe('quitQuestion', () => {
  it('asks about the apps, with the download as a note, while an app is making something', () => {
    const state = { running: 1, onlyTitle: 'Remove Background', downloading: true }

    expect(quitQuestion(state, t)).toEqual(appsQuitQuestion(state, t))
  })

  it('asks about the download while only a template download runs', () => {
    expect(quitQuestion({ running: 0, onlyTitle: null, downloading: true }, t)).toEqual(
      templateDownloadQuitQuestion(t)
    )
  })

  it('asks nothing while nothing runs', () => {
    expect(quitQuestion({ running: 0, onlyTitle: null, downloading: false }, t)).toBeNull()
  })
})

describe('nativeQuitPrompt', () => {
  it("shows the heading as the main text, with Don't quit as the safe answer", () => {
    const prompt = nativeQuitPrompt(
      appsQuitQuestion({ running: 1, onlyTitle: 'Remove Background', downloading: false }, t)!
    )

    expect(prompt).toMatchObject({
      type: 'warning',
      message: 'Quit Comfy?',
      detail: 'Remove Background is still making something. Quitting stops it.',
      buttons: ['Stop and quit', "Don't quit"],
      noLink: true,
      defaultId: 1,
      cancelId: 1
    })
    expect(prompt.title).toBeUndefined()
    expect(prompt.buttons?.[QUIT_BUTTON]).toBe('Stop and quit')
  })

  it('puts the download note in a paragraph of its own', () => {
    expect(
      nativeQuitPrompt(
        appsQuitQuestion({ running: 1, onlyTitle: 'Remove Background', downloading: true }, t)!
      ).detail
    ).toBe(
      'Remove Background is still making something. Quitting stops it.\n\nQuitting now will pause the download.'
    )
  })

  it('keeps the template download prompt as it was', () => {
    expect(nativeQuitPrompt(templateDownloadQuitQuestion(t))).toMatchObject({
      message: 'Template models are still downloading',
      detail: 'Quitting now will pause the download.',
      buttons: ['Quit anyway', 'Keep downloading'],
      defaultId: 1,
      cancelId: 1
    })
  })
})
