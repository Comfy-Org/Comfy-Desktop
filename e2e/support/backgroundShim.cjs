const Module = require('node:module')
const electron = require('electron')

const { app, BrowserWindow: RealBrowserWindow } = electron

if (process.platform === 'darwin') app.setActivationPolicy('accessory')

if (process.env.E2E_INVISIBLE_WINDOWS === '1') {
  const showInactive = RealBrowserWindow.prototype.showInactive
  RealBrowserWindow.prototype.showInactive = function invisibleShowInactive() {
    this.setOpacity(0)
    this.setIgnoreMouseEvents(true)
    showInactive.call(this)
  }
}

RealBrowserWindow.prototype.show = function show() {
  this.showInactive()
}
RealBrowserWindow.prototype.focus = function focus() {}
RealBrowserWindow.prototype.moveTop = function moveTop() {}
RealBrowserWindow.prototype.setAlwaysOnTop = function setAlwaysOnTop() {}
app.focus = () => {}
app.on('web-contents-created', (_event, contents) => {
  contents.focus = () => {}
})

const BackgroundBrowserWindow = class BrowserWindow extends RealBrowserWindow {
  constructor(options = {}) {
    super({ ...options, show: false })
    if (options.show !== false) this.showInactive()
  }
}

const electronProxy = new Proxy(electron, {
  get(target, property, receiver) {
    if (property === 'BrowserWindow') return BackgroundBrowserWindow
    return Reflect.get(target, property, receiver)
  }
})
const originalLoad = Module._load
Module._load = function load(request, ...rest) {
  if (request === 'electron') return electronProxy
  return originalLoad.call(this, request, ...rest)
}
