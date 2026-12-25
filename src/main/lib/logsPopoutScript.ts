import { t } from './i18n'
import { jsonForScript } from './webPage'

const POPOUT_MAIN_JS = `
(function (INSTALL_ID, copy, maxChars) {
  'use strict';
  if (window.__comfyDesktopLogsPopoutMounted) return;
  window.__comfyDesktopLogsPopoutMounted = true;
  var bridge = window.__comfyDesktop2 && window.__comfyDesktop2.Logs;
  if (!INSTALL_ID || !bridge) return;

  var root = document.body;
  root.classList.remove('h-full', 'bg-[var(--logs-popout-bg)]');
  root.classList.add('box-border', 'h-screen', 'overflow-hidden', 'flex', 'flex-col', 'bg-[#171717]');

  var toolbar = document.createElement('div');
  toolbar.className = 'flex flex-none items-center justify-end gap-2 border-b border-b-[#2a2a2a] bg-[#0f0f0f] px-3 py-1.5 text-[12px] text-[#a3a3a3] [font-family:-apple-system,BlinkMacSystemFont,Segoe_UI,sans-serif]';
  var stickyChip = document.createElement('span');
  stickyChip.textContent = copy.autoScrollOn;
  stickyChip.className = 'opacity-70';
  var clearBtn = document.createElement('button');
  clearBtn.textContent = copy.clear;
  clearBtn.className = 'cursor-pointer rounded-md border border-solid border-[#2a2a2a] bg-[#171717] px-2.5 py-0.5 text-[12px] text-[#e5e5e5]';
  toolbar.appendChild(stickyChip);
  toolbar.appendChild(clearBtn);
  root.appendChild(toolbar);

  var view = document.createElement('pre');
  view.className = 'm-0 flex-auto overflow-auto bg-[#171717] px-3 py-2 text-[12px] leading-[1.45] whitespace-pre-wrap text-[#e5e5e5] [word-break:break-word] [font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,Liberation_Mono,Courier_New,monospace]';
  root.appendChild(view);

  var lines = document.createElement('span');
  lines.className = 'block';
  var output = document.createTextNode('');
  lines.appendChild(output);
  view.appendChild(lines);
  var state = { sticky: true, disposed: false, restoring: true, pending: '', frame: null, scrollRemainder: 0 };

  function isAtBottom() {
    return view.scrollHeight - view.clientHeight - view.scrollTop < 8;
  }

  function flush() {
    state.frame = null;
    var excess = output.length + state.pending.length - maxChars;
    if (excess > 0) {
      var top = state.sticky ? 0 : view.scrollTop + state.scrollRemainder;
      var height = state.sticky ? 0 : lines.getBoundingClientRect().height;
      output.deleteData(0, excess);
      if (!state.sticky) {
        var removed = height - lines.getBoundingClientRect().height;
        var target = Math.max(0, top - removed);
        view.scrollTop = target;
        state.scrollRemainder = target - view.scrollTop;
      }
    }
    output.appendData(state.pending);
    state.pending = '';
    if (state.sticky) view.scrollTop = view.scrollHeight;
  }

  function append(text) {
    state.pending = (state.pending + text).slice(-maxChars);
    if (!state.restoring && state.pending && state.frame === null) {
      state.frame = requestAnimationFrame(flush);
    }
  }

  function discardPending() {
    if (state.frame !== null) cancelAnimationFrame(state.frame);
    state.frame = null;
    state.pending = '';
    state.restoring = false;
  }

  view.addEventListener('scroll', function () {
    var atBottom = isAtBottom();
    if (atBottom !== state.sticky) {
      state.sticky = atBottom;
      state.scrollRemainder = 0;
      stickyChip.textContent = state.sticky ? copy.autoScrollOn : copy.autoScrollPaused;
    }
  });

  clearBtn.addEventListener('click', function () {
    discardPending();
    output.data = '';
    state.sticky = true;
    state.scrollRemainder = 0;
    stickyChip.textContent = copy.autoScrollOn;
  });

  var offOutput = bridge.onOutput(function (msg) {
    if (state.disposed) return;
    if (!msg || msg.installationId !== INSTALL_ID) return;
    if (msg.text) append(msg.text);
  });

  window.addEventListener('beforeunload', function () {
    state.disposed = true;
    discardPending();
    try { offOutput && offOutput(); } catch (e) {}
    try { bridge.unsubscribe(INSTALL_ID); } catch (e) {}
  });

  function restored(restore) {
    if (!state.restoring) return;
    state.restoring = false;
    var live = state.pending;
    state.pending = restore && restore.buffer ? restore.buffer.join('') : '';
    append(live);
  }
  bridge.subscribe(INSTALL_ID).then(restored, function () { restored(); });
})
`

export function buildPopoutScript(installationId: string, maxChars: number): string {
  const copy = {
    autoScrollOn: t('logsWindow.autoScrollOn'),
    autoScrollPaused: t('logsWindow.autoScrollPaused'),
    clear: t('common.clear')
  }
  return `${POPOUT_MAIN_JS}(${jsonForScript(installationId)}, ${jsonForScript(copy)}, ${maxChars});`
}
