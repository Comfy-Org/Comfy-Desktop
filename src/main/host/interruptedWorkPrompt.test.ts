import { describe, expect, it } from 'vitest'
import { translateMessage } from '../lib/localeTestHelper'
import { interruptedWorkPrompt, quitPrompt, QUIT_BUTTON } from './interruptedWorkPrompt'

const t = translateMessage.bind(null, 'en')
const app = { kind: 'app', id: 'a', name: 'Remove Background' } as const
const share = { kind: 'share', id: 's', name: 'Studio', continuesNextStart: false } as const
const download = { kind: 'download', id: 'd', name: 'images.zip' } as const
const template = { kind: 'template', id: 't' } as const

describe('interrupted work prompts', () => {
  it('names one app with Cancel as the safe answer', () => {
    const prompt = quitPrompt([app], t)
    expect(prompt).toMatchObject({
      message: 'Quit anyway?',
      detail: 'Remove Background is still making something. Quitting stops it.',
      buttons: ['Quit', 'Cancel'],
      defaultId: 1,
      cancelId: 1
    })
    expect(prompt.buttons?.[QUIT_BUTTON]).toBe('Quit')
  })

  it('counts multiple apps, shares and downloads', () => {
    expect(quitPrompt([app, app, share, share, download, download], t).detail).toBe(
      "2 apps are still making something. Quitting stops them.\n\n2 builds haven't finished sharing. Quitting stops them.\n\nQuitting now will cancel 2 downloads."
    )
  })

  it('separates shares that resume on restart from shares and downloads that will stop', () => {
    const continuing = { ...share, id: 'c', name: 'Video', continuesNextStart: true }
    expect(quitPrompt([continuing, share, download], t).detail).toBe(
      "Studio hasn't finished sharing. Quitting stops it.\n\nVideo hasn't finished sharing. It continues when you open Comfy again.\n\nQuitting now will cancel this download.\n\nimages.zip"
    )
    expect(quitPrompt([continuing, continuing], t).detail).toBe(
      "2 builds haven't finished sharing. They continue when you open Comfy again."
    )
  })

  it('distinguishes an interrupted download from a paused template in the same question', () => {
    expect(quitPrompt([share, app, template, download], t).detail).toBe(
      "Remove Background is still making something. Quitting stops it.\n\nStudio hasn't finished sharing. Quitting stops it.\n\n" +
        t('downloadQuit.template') +
        '\n\nQuitting now will cancel this download.\n\nimages.zip'
    )
  })

  it('keeps the template-specific choice when nothing else would stop', () => {
    expect(quitPrompt([template], t)).toMatchObject({
      buttons: ['Quit anyway', 'Keep downloading'],
      title: t('templateQuit.title'),
      message: t('templateQuit.message'),
      defaultId: 1,
      cancelId: 1
    })
  })

  it('uses close wording when only a window closes, in the app language', () => {
    expect(interruptedWorkPrompt([share, download], 'close', t)).toMatchObject({
      message:
        "Studio hasn't finished sharing. Closing stops it.\n\nClosing now will cancel this download.",
      hint: 'images.zip'
    })
    expect(
      interruptedWorkPrompt([download, download], 'close', translateMessage.bind(null, 'zh'))
        .message
    ).toBe('现在关闭窗口将取消 2 个下载任务。')
  })
})
