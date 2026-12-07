export interface RunGateText {
  waiting: string
  waitingDetail: string
  cancel: string
  ready: string
  readyDetail: string
  failed: string
  failedDetail: string
  cancelled: string
  cancelledDetail: string
}

export interface RunGateState {
  downloading: string[]
  failed: string[]
  cancelled: string[]
  text: RunGateText
}

const RUN_GATE_JS =
  `var gate = window.__comfyDesktopRunGate;\n` +
  `if (!gate) {\n` +
  `  gate = window.__comfyDesktopRunGate = { state: null, held: null, requests: 0, installed: false, update: null };\n` +
  `  var TOAST_ID = 'comfy-desktop-run-when-ready';\n` +
  `  var comfyApp = function () {\n` +
  `    var api = window.comfyAPI;\n` +
  `    return api && api.app ? api.app.app : null;\n` +
  `  };\n` +
  `  var toasts = function (app) {\n` +
  `    return app && app.extensionManager ? app.extensionManager.toast : null;\n` +
  `  };\n` +
  `  var activeWorkflow = function (app) {\n` +
  `    var manager = app.extensionManager;\n` +
  `    return manager && manager.workflow ? manager.workflow.activeWorkflow : null;\n` +
  `  };\n` +
  `  var baseName = function (value) {\n` +
  `    var parts = value.split(/[\\\\/]/);\n` +
  `    return parts[parts.length - 1];\n` +
  `  };\n` +
  `  var filesUsed = function (output, pending) {\n` +
  `    var used = [];\n` +
  `    Object.keys(output || {}).forEach(function (id) {\n` +
  `      var inputs = output[id] && output[id].inputs;\n` +
  `      if (!inputs) return;\n` +
  `      Object.keys(inputs).forEach(function (key) {\n` +
  `        var value = inputs[key];\n` +
  `        if (typeof value !== 'string') return;\n` +
  `        var name = baseName(value);\n` +
  `        if (pending.indexOf(name) !== -1 && used.indexOf(name) === -1) used.push(name);\n` +
  `      });\n` +
  `    });\n` +
  `    return used;\n` +
  `  };\n` +
  `  var showWaiting = function (app) {\n` +
  `    var toast = toasts(app);\n` +
  `    var text = gate.state.text;\n` +
  `    toast.loading(text.waiting, {\n` +
  `      id: TOAST_ID,\n` +
  `      description: text.waitingDetail,\n` +
  `      action: {\n` +
  `        label: text.cancel,\n` +
  `        onClick: function () {\n` +
  `          gate.held = null;\n` +
  `          toast.dismiss(TOAST_ID);\n` +
  `        }\n` +
  `      }\n` +
  `    });\n` +
  `  };\n` +
  `  var settle = function (app) {\n` +
  `    var held = gate.held;\n` +
  `    if (!held) return;\n` +
  `    var state = gate.state;\n` +
  `    var waiting = held.files.some(function (name) { return state.downloading.indexOf(name) !== -1; });\n` +
  `    if (waiting) {\n` +
  `      showWaiting(app);\n` +
  `      return;\n` +
  `    }\n` +
  `    gate.held = null;\n` +
  `    var toast = toasts(app);\n` +
  `    toast.dismiss(TOAST_ID);\n` +
  `    if (held.files.some(function (name) { return state.failed.indexOf(name) !== -1; })) {\n` +
  `      toast.error(state.text.failed, { description: state.text.failedDetail });\n` +
  `      return;\n` +
  `    }\n` +
  `    if (held.files.some(function (name) { return state.cancelled.indexOf(name) !== -1; })) {\n` +
  `      toast.info(state.text.cancelled, { description: state.text.cancelledDetail });\n` +
  `      return;\n` +
  `    }\n` +
  `    if (activeWorkflow(app) !== held.workflow) {\n` +
  `      toast.info(state.text.ready, { description: state.text.readyDetail });\n` +
  `      return;\n` +
  `    }\n` +
  `    held.run();\n` +
  `  };\n` +
  `  var install = function () {\n` +
  `    var app = comfyApp();\n` +
  `    var toast = toasts(app);\n` +
  `    if (!app || typeof app.queuePrompt !== 'function' || typeof app.graphToPrompt !== 'function') return false;\n` +
  `    if (!toast || typeof toast.loading !== 'function') return false;\n` +
  `    var original = app.queuePrompt;\n` +
  `    app.queuePrompt = async function () {\n` +
  `      var self = this;\n` +
  `      var args = arguments;\n` +
  `      var request = ++gate.requests;\n` +
  `      var workflow = activeWorkflow(app);\n` +
  `      if (gate.held) {\n` +
  `        gate.held = null;\n` +
  `        toasts(app).dismiss(TOAST_ID);\n` +
  `      }\n` +
  `      var pending = gate.state ? gate.state.downloading : [];\n` +
  `      if (pending.length === 0) return original.apply(self, args);\n` +
  `      var files = [];\n` +
  `      try {\n` +
  `        files = filesUsed((await app.graphToPrompt()).output, pending);\n` +
  `      } catch (_) {}\n` +
  `      if (files.length === 0) return original.apply(self, args);\n` +
  `      if (request !== gate.requests || activeWorkflow(app) !== workflow) return false;\n` +
  `      gate.held = {\n` +
  `        files: files,\n` +
  `        workflow: workflow,\n` +
  `        run: function () {\n` +
  `          Promise.resolve(original.apply(self, args)).catch(function () {});\n` +
  `        }\n` +
  `      };\n` +
  `      settle(app);\n` +
  `      return false;\n` +
  `    };\n` +
  `    gate.installed = true;\n` +
  `    settle(app);\n` +
  `    return true;\n` +
  `  };\n` +
  `  gate.update = function (next) {\n` +
  `    gate.state = next;\n` +
  `    if (gate.installed) settle(comfyApp());\n` +
  `  };\n` +
  `  if (!install()) {\n` +
  `    var tries = 0;\n` +
  `    var poll = setInterval(function () {\n` +
  `      tries++;\n` +
  `      if (install() || tries > 600) clearInterval(poll);\n` +
  `    }, 100);\n` +
  `  }\n` +
  `}\n` +
  `gate.update(state);\n`

export function runGateScript(state: RunGateState): string {
  return `(function (state) {\n'use strict';\n${RUN_GATE_JS}})(${JSON.stringify(state)});\n`
}
