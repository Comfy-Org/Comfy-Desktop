import type { ModelCheck } from './deployModels'
import type { ScannedNode } from '../lib/nodes'

type CheckLine = {
  key: string
  text: string
  tag: string
  check: ModelCheck['result'] | ScannedNode['type'] | 'searching'
}

type CheckStep = {
  id: 'nodes' | 'models'
  state: 'running' | 'done' | 'waiting'
  done: number
  total: number
  progress: number
  lines: CheckLine[]
  searching?: ModelCheck['pass']
}

export function shareChecks(nodeCount: number, modelCount: number) {
  const verified = new Set<string>()
  const nodes = new Set<string>()
  let pass: ModelCheck['pass'] | undefined
  let lines: CheckLine[] = []

  function add(text: string, check: CheckLine['check']) {
    const key = (pass ?? 'nodes') + '/' + text
    lines = [...lines.filter((line) => line.key !== key).slice(-2), { key, text, tag: '', check }]
  }

  function steps(finished = false): CheckStep[] {
    const checkingNodes = !finished && !pass && nodeCount > 0
    return [
      {
        id: 'nodes',
        state: checkingNodes ? 'running' : 'done',
        done: nodes.size,
        total: nodeCount,
        progress: nodeCount ? nodes.size / nodeCount : 1,
        lines: checkingNodes ? lines : []
      },
      {
        id: 'models',
        state: finished || !modelCount ? 'done' : checkingNodes ? 'waiting' : 'running',
        done: verified.size,
        total: modelCount,
        progress: modelCount ? verified.size / modelCount : 1,
        lines: checkingNodes || finished ? [] : lines,
        searching: pass
      }
    ]
  }

  function begin(next: ModelCheck['pass']) {
    if (next !== pass) lines = []
    pass = next
    return steps()
  }

  return {
    steps,
    begin,
    node(name: string, type: ScannedNode['type']) {
      nodes.add(name)
      add(name, type)
      return steps()
    },
    model(check: ModelCheck) {
      begin(check.pass)
      if (check.result === 'verified') verified.add(check.name)
      add(check.name, check.settled ? check.result : 'searching')
      return steps()
    },
    online(names: string[]) {
      begin('web')
      lines = []
      for (const name of names) add(name, 'searching')
      return steps()
    }
  }
}
