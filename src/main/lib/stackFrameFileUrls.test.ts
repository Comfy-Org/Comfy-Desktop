import { describe, expect, it } from 'vitest'
import { withFileUrlFrames } from './stackFrameFileUrls'

describe('withFileUrlFrames', () => {
  it('turns a Windows install path with a space into a file URL', () => {
    const stack = [
      "TypeError: Cannot read properties of undefined (reading 'isDestroyed')",
      '    at WebContents.onCrash (C:\\Users\\[REDACTED]\\AppData\\Local\\Programs\\Comfy Desktop\\resources\\app.asar\\out\\main\\index.js:33813:4)',
      '    at WebContents.emit (node:events:526:24)'
    ].join('\n')

    expect(withFileUrlFrames(stack)).toBe(
      [
        "TypeError: Cannot read properties of undefined (reading 'isDestroyed')",
        '    at WebContents.onCrash (file:///C:/Users/%5BREDACTED%5D/AppData/Local/Programs/Comfy%20Desktop/resources/app.asar/out/main/index.js:33813:4)',
        '    at WebContents.emit (node:events:526:24)'
      ].join('\n')
    )
  })

  it('turns a macOS app bundle path with a space into a file URL', () => {
    const stack =
      'Error: boom\n    at EmbeddedPopupView.isDestroyed (/Applications/Comfy Desktop.app/Contents/Resources/app.asar/out/main/index.js:15026:33)'

    expect(withFileUrlFrames(stack)).toBe(
      'Error: boom\n    at EmbeddedPopupView.isDestroyed (file:///Applications/Comfy%20Desktop.app/Contents/Resources/app.asar/out/main/index.js:15026:33)'
    )
  })

  it('turns the path of a frame without a function name into a file URL', () => {
    const stack = [
      'Error: boom',
      '    at D:\\comfy\\Comfy Desktop\\resources\\app.asar\\out\\main\\index.js:29334:3',
      '    at /tmp/.mount_comfyXYZ/resources/app.asar/out/main/index.js:12:5'
    ].join('\n')

    expect(withFileUrlFrames(stack)).toBe(
      [
        'Error: boom',
        '    at file:///D:/comfy/Comfy%20Desktop/resources/app.asar/out/main/index.js:29334:3',
        '    at file:///tmp/.mount_comfyXYZ/resources/app.asar/out/main/index.js:12:5'
      ].join('\n')
    )
  })

  it('turns the path of an anonymous async frame into a file URL', () => {
    const stack = [
      'Error: boom',
      '    at async C:\\Users\\[REDACTED]\\AppData\\Local\\Programs\\Comfy Desktop\\resources\\app.asar\\out\\main\\index.js:10:5',
      '    at async /Applications/Comfy Desktop.app/Contents/Resources/app.asar/out/main/index.js:20:7'
    ].join('\n')

    expect(withFileUrlFrames(stack)).toBe(
      [
        'Error: boom',
        '    at async file:///C:/Users/%5BREDACTED%5D/AppData/Local/Programs/Comfy%20Desktop/resources/app.asar/out/main/index.js:10:5',
        '    at async file:///Applications/Comfy%20Desktop.app/Contents/Resources/app.asar/out/main/index.js:20:7'
      ].join('\n')
    )
  })

  it('keeps parentheses and non-ASCII folder names inside the file URL', () => {
    const stack = [
      'Error: boom',
      '    at async load (C:\\Program Files (x86)\\Comfy Desktop\\resources\\app.asar\\out\\main\\index.js:1:2)',
      '    at console.<computed> [as log] (D:\\软件\\Comfy Desktop\\resources\\app.asar\\out\\main\\index.js:3:4)'
    ].join('\n')

    expect(withFileUrlFrames(stack)).toBe(
      [
        'Error: boom',
        '    at async load (file:///C:/Program%20Files%20%28x86%29/Comfy%20Desktop/resources/app.asar/out/main/index.js:1:2)',
        '    at console.<computed> [as log] (file:///D:/%E8%BD%AF%E4%BB%B6/Comfy%20Desktop/resources/app.asar/out/main/index.js:3:4)'
      ].join('\n')
    )
  })

  it('leaves Node internals, URLs, eval frames and the message line as they are', () => {
    const stack = [
      "Error: ENOENT: no such file or directory, open 'C:\\Users\\[REDACTED]\\a b.txt'",
      '    at process.processTimers (node:internal/timers:618:7)',
      '    at SimpleURLLoaderWrapper.<anonymous> (node:electron/js2c/browser_init:2:134255)',
      '    at new Promise (<anonymous>)',
      '    at async Promise.all (index 0)',
      '    at render (file:///C:/x/out/renderer/assets/panel-abc.js:1:2)',
      '    at boot (http://127.0.0.1:8188/assets/index-abc.js:10:20)',
      '    at eval (eval at run (/x/out/main/index.js:1:2), <anonymous>:1:1)'
    ].join('\n')

    expect(withFileUrlFrames(stack)).toBe(stack)
  })

  it('gives the same stack back when run a second time', () => {
    const stack =
      'Error: boom\n    at fn (C:\\Users\\[REDACTED]\\Comfy Desktop\\resources\\app.asar\\out\\main\\index.js:1:2)'

    expect(withFileUrlFrames(withFileUrlFrames(stack))).toBe(withFileUrlFrames(stack))
  })
})
