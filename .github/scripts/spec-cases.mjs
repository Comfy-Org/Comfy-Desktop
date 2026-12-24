import { createRequire } from 'node:module'

const ts = createRequire(import.meta.url)('typescript')

const testFrameworks = new Set(['vitest', '@playwright/test'])
const caseRoots = new Set(['it', 'test'])
const describeRoots = new Set(['describe', 'suite'])
const parameterizers = new Set(['each', 'for'])
const curriedModifiers = new Set([...parameterizers, 'skipIf', 'runIf'])
const conditionalModifiers = new Set(['skip', 'fixme', 'fail'])
const caseModifiers = new Set([
  ...conditionalModifiers,
  'only',
  'concurrent',
  'sequential',
  'fails',
  'describe',
  'serial',
  'parallel',
  'shuffle'
])
const wildcard = '[\\s\\S]*'
const vitestOrPlaywrightSeparator = '(?: >)? '

export function escapePattern(text) {
  return text
    .replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
}

function unwrap(node) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  ) {
    node = node.expression
  }
  return node
}

function calleeOf(call) {
  const properties = []
  let node = unwrap(call.expression)
  const curried = ts.isCallExpression(node) || ts.isTaggedTemplateExpression(node)
  for (;;) {
    if (ts.isPropertyAccessExpression(node)) {
      properties.unshift(node.name.text)
      node = unwrap(node.expression)
    } else if (ts.isCallExpression(node)) {
      node = unwrap(node.expression)
    } else if (ts.isTaggedTemplateExpression(node)) {
      node = unwrap(node.tag)
    } else {
      break
    }
  }
  return { root: ts.isIdentifier(node) ? node.text : undefined, properties, curried }
}

function isTextExpression(node) {
  node = unwrap(node)
  return (
    ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || ts.isBinaryExpression(node)
  )
}

function registrationOf(node, aliases) {
  if (!ts.isCallExpression(node) || node.arguments.length < 2) return undefined
  const { root, properties, curried } = calleeOf(node)
  const original = aliases.get(root) ?? root
  const describes = describeRoots.has(original) || properties.includes('describe')
  if (!describes && !caseRoots.has(original)) return undefined
  const known = properties.every((name) => caseModifiers.has(name) || curriedModifiers.has(name))
  if (!known) return undefined
  const last = properties.at(-1)
  if (curriedModifiers.has(last) !== curried) return undefined
  if (conditionalModifiers.has(last) && !isTextExpression(node.arguments[0])) return undefined
  if (conditionalModifiers.has(last) && isTextExpression(node.arguments[1])) return undefined
  return {
    kind: describes ? 'describe' : 'case',
    title: node.arguments[0],
    parameterized: properties.some((name) => parameterizers.has(name)),
    serial: properties.includes('serial')
  }
}

function literalParts(text, parameterized) {
  const parts = parameterized ? text.split(/%[a-zA-Z#$%]|\$[$\p{ID_Continue}.]+/u) : [text]
  return parts.flatMap((part, index) => (index ? [null, part] : [part]))
}

function titleParts(node, parameterized) {
  node = unwrap(node)
  if (ts.isStringLiteralLike(node)) return literalParts(node.text, parameterized)
  if (ts.isTemplateExpression(node)) {
    return [
      ...literalParts(node.head.text, parameterized),
      ...node.templateSpans.flatMap((span) => [
        null,
        ...literalParts(span.literal.text, parameterized)
      ])
    ]
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return [...titleParts(node.left, parameterized), ...titleParts(node.right, parameterized)]
  }
  return [null]
}

function titleOf(node, parameterized) {
  const parts = titleParts(node, parameterized)
  const wild = parts.includes(null)
  const determinable = !wild || parts.some((part) => part !== null && /[\p{L}\p{N}]/u.test(part))
  return {
    determinable,
    text: wild ? undefined : parts.join(''),
    pattern: parts.map((part) => (part === null ? wildcard : escapePattern(part))).join(''),
    label: parts.map((part) => part ?? '…').join('')
  }
}

function eachLeaf(node, sourceFile, skipped, visit) {
  if (skipped.has(node)) return
  const children = node
    .getChildren(sourceFile)
    .filter(
      (child) =>
        child.kind < ts.SyntaxKind.FirstJSDocNode || child.kind > ts.SyntaxKind.LastJSDocNode
    )
  if (children.length) {
    for (const child of children) eachLeaf(child, sourceFile, skipped, visit)
  } else {
    visit(node)
  }
}

function isStatementTerminator(leaf) {
  return (
    leaf.kind === ts.SyntaxKind.SemicolonToken &&
    ts.isStatement(leaf.parent) &&
    !ts.isForStatement(leaf.parent)
  )
}

function textOf(node, sourceFile, skipped = new Set()) {
  const tokens = []
  let statement
  const enclosingStatement = (leaf) => {
    let current = leaf
    while (current !== node && !ts.isStatement(current)) current = current.parent
    return current
  }
  eachLeaf(node, sourceFile, skipped, (leaf) => {
    const text = leaf.getText(sourceFile)
    if (!text || isStatementTerminator(leaf)) return
    const enclosing = enclosingStatement(leaf)
    if (statement && enclosing !== statement) tokens.push('\u0002')
    statement = enclosing
    tokens.push(text)
  })
  return tokens.join('\u0000')
}

function isPropertyLabel(node) {
  const { parent } = node
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node)
  )
}

function referencesOf(node, sourceFile, skipped = new Set()) {
  const names = new Set()
  eachLeaf(node, sourceFile, skipped, (leaf) => {
    if (ts.isIdentifier(leaf) && !isPropertyLabel(leaf)) names.add(leaf.text)
  })
  return names
}

function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name)
  )
}

function patchesGlobals(node) {
  if (ts.isFunctionLike(node)) return false
  if (ts.isCallExpression(node)) {
    const { root, properties } = calleeOf(node)
    if (root === 'vi' && properties.some((name) => /^(spyOn|stub|useFake|setSystem)/.test(name))) {
      return true
    }
  }
  return ts.forEachChild(node, patchesGlobals) ?? false
}

function declaredNames(statement) {
  if (ts.isVariableStatement(statement)) {
    if (patchesGlobals(statement)) return []
    return statement.declarationList.declarations.flatMap(({ name }) => bindingNames(name))
  }
  const declares =
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isEnumDeclaration(statement)
  return declares && statement.name ? [statement.name.text] : []
}

function importSetups(statement) {
  const module = statement.moduleSpecifier.text
  const clause = statement.importClause
  const setup = (name, imported) => ({
    text: `import ${imported} as ${name} from ${module}`,
    names: [name],
    references: new Set(),
    registrations: []
  })
  if (!clause) {
    return [{ text: `import ${module}`, names: [], references: new Set(), registrations: [] }]
  }
  if (clause.isTypeOnly) return []
  const setups = clause.name ? [setup(clause.name.text, 'default')] : []
  const bindings = clause.namedBindings
  if (bindings && ts.isNamespaceImport(bindings)) setups.push(setup(bindings.name.text, '*'))
  if (bindings && ts.isNamedImports(bindings)) {
    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue
      setups.push(setup(element.name.text, (element.propertyName ?? element.name).text))
    }
  }
  return setups
}

function frameworkAliases(sourceFile) {
  const aliases = new Map()
  const rootOf = (name) => aliases.get(name) ?? name
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const bindings = statement.importClause?.namedBindings
      if (!bindings || !ts.isNamedImports(bindings)) continue
      if (!testFrameworks.has(statement.moduleSpecifier.text)) continue
      for (const { name, propertyName } of bindings.elements) {
        if (propertyName) aliases.set(name.text, propertyName.text)
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const { name, initializer } of statement.declarationList.declarations) {
        if (!initializer || !ts.isIdentifier(name)) continue
        const value = unwrap(initializer)
        if (!ts.isCallExpression(value)) continue
        const { root, properties } = calleeOf(value)
        if (properties.at(-1) === 'extend' && caseRoots.has(rootOf(root))) {
          aliases.set(name.text, 'test')
        }
      }
    }
  }
  return aliases
}

function makesSerial(statement) {
  if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) {
    return false
  }
  const { properties } = calleeOf(statement.expression)
  const [options] = statement.expression.arguments
  return (
    properties.at(-1) === 'configure' &&
    options !== undefined &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        property.name.text === 'mode' &&
        ts.isStringLiteralLike(property.initializer) &&
        property.initializer.text === 'serial'
    )
  )
}

function isCallback(node) {
  return ts.isFunctionLike(node) && ts.isCallExpression(node.parent)
}

function joinTitles(parent, title) {
  if (!parent) return title
  return {
    determinable: parent.determinable && title.determinable,
    text:
      parent.text === undefined || title.text === undefined
        ? undefined
        : `${parent.text} > ${title.text}`,
    pattern: `${parent.pattern}${vitestOrPlaywrightSeparator}${title.pattern}`,
    label: `${parent.label} > ${title.label}`
  }
}

export function parseSpec(path, text) {
  const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const aliases = frameworkAliases(sourceFile)

  function findRegistrations(statement) {
    const found = []
    const visit = (node, indirect) => {
      const registration = registrationOf(node, aliases)
      if (registration) {
        found.push({ ...registration, node, indirect })
        return
      }
      const hidden = indirect || (ts.isFunctionLike(node) && !isCallback(node))
      ts.forEachChild(node, (child) => visit(child, hidden))
    }
    visit(statement, false)
    return found
  }

  function buildScope(statements, scope) {
    for (const statement of statements) {
      if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) continue
      if (ts.isImportDeclaration(statement)) {
        scope.setups.push(...importSetups(statement))
        continue
      }
      if (makesSerial(statement)) scope.serial = true
      const found = findRegistrations(statement)
      const skipped = new Set(found.map(({ node }) => node))
      const registrations = found.map((entry) => buildRegistration(entry, scope))
      scope.children.push(...registrations)
      const shell = textOf(statement, sourceFile, skipped)
      if (!shell) continue
      scope.setups.push({
        text: shell,
        names: declaredNames(statement),
        references: referencesOf(statement, sourceFile, skipped),
        registrations
      })
    }
    return scope
  }

  function buildRegistration({ kind, node, title, parameterized, serial, indirect }, parent) {
    const own = titleOf(title, parameterized)
    const located = { ...own, determinable: own.determinable && !indirect }
    const name = joinTitles(parent.name, located)
    const key = `${parent.key}\u0001${textOf(title, sourceFile)}`
    if (kind === 'case') {
      return {
        kind,
        key,
        name,
        text: textOf(node, sourceFile),
        references: referencesOf(node, sourceFile)
      }
    }
    const callback = node.arguments.find((argument) => ts.isFunctionLike(argument))
    const body = callback?.body
    const skipped = new Set(body ? [body] : [])
    const statements = !body ? [] : ts.isBlock(body) ? body.statements : [body]
    return buildScope(statements, {
      kind,
      key,
      name,
      text: textOf(node, sourceFile, skipped),
      references: referencesOf(node, sourceFile, skipped),
      serial,
      setups: [],
      children: []
    })
  }

  const root = buildScope(sourceFile.statements, {
    kind: 'file',
    key: '',
    name: undefined,
    text: '',
    references: new Set(),
    serial: false,
    setups: [],
    children: []
  })
  return { root, broken: sourceFile.parseDiagnostics.length > 0 }
}

export function casesIn(scope) {
  return scope.children.flatMap((child) => (child.kind === 'case' ? [child] : casesIn(child)))
}

function indexSpec(root) {
  const setups = new Map()
  const texts = new Map()
  const visit = (node) => {
    if (!texts.has(node.key)) texts.set(node.key, new Set())
    texts.get(node.key).add(node.text)
    if (node.kind === 'case') return
    if (!setups.has(node.key)) setups.set(node.key, new Map())
    for (const setup of node.setups) setups.get(node.key).set(setup.text, setup)
    for (const child of node.children) visit(child)
  }
  visit(root)
  return { setups, texts }
}

function touches(references, names) {
  return [...names].some((name) => references.has(name))
}

function sharedChanges(scope, before, after, inheritedNames) {
  const names = new Set(inheritedNames)
  const forced = new Set()
  let wholeScope = false
  const apply = (setup) => {
    if (setup.names.length) for (const name of setup.names) names.add(name)
    else if (!setup.registrations.length) wholeScope = true
    for (const registration of setup.registrations) forced.add(registration)
  }
  for (const [text, setup] of before) {
    if (!after.has(text) && !setup.registrations.length) apply(setup)
  }
  const pending = new Set(scope.setups)
  for (let settled = false; !settled;) {
    settled = true
    for (const setup of pending) {
      if (before.has(setup.text) && !touches(setup.references, names)) continue
      apply(setup)
      pending.delete(setup)
      settled = false
    }
  }
  return { names, forced, wholeScope }
}

function addSerialPrerequisites(root, selected) {
  const prerequisites = new Set()
  const visit = (scope) => {
    for (const child of scope.children) if (child.kind !== 'case') visit(child)
    if (!scope.serial) return
    const cases = casesIn(scope)
    const last = cases.findLastIndex((entry) => selected.has(entry))
    for (const entry of cases.slice(0, Math.max(last, 0))) {
      if (!selected.has(entry)) prerequisites.add(entry)
    }
  }
  visit(root)
  return prerequisites
}

export function selectCases(path, baseText, headText) {
  const head = parseSpec(path, headText)
  const all = casesIn(head.root)
  const wholeFile = (reason) => ({
    path,
    wholeFile: reason,
    scopes: [],
    selected: all,
    prerequisites: [],
    unselected: []
  })
  if (baseText === undefined) return wholeFile('new spec file')
  const base = parseSpec(path, baseText)
  if (head.broken || base.broken) return wholeFile('the file does not parse')

  const before = indexSpec(base.root)
  const after = indexSpec(head.root)
  const selected = new Set()
  const scopes = []

  const visit = (scope, inheritedNames, inheritedForce) => {
    const known = before.setups.get(scope.key)
    const changes = known
      ? sharedChanges(scope, known, after.setups.get(scope.key), inheritedNames)
      : { names: inheritedNames, forced: new Set(), wholeScope: true }
    if (inheritedForce || changes.wholeScope) {
      scopes.push(scope)
      for (const entry of casesIn(scope)) selected.add(entry)
      return
    }
    for (const child of scope.children) {
      const force =
        changes.forced.has(child) ||
        !before.texts.get(child.key)?.has(child.text) ||
        touches(child.references, changes.names)
      if (child.kind !== 'case') visit(child, changes.names, force)
      else if (force) selected.add(child)
    }
  }
  visit(head.root, new Set(), false)

  if (scopes.includes(head.root)) return wholeFile('setup shared by the whole file changed')
  if (!selected.size && !scopes.length) return undefined

  const prerequisites = addSerialPrerequisites(head.root, selected)
  const nameless = [...scopes, ...selected, ...prerequisites].find(({ name }) => !name.determinable)
  if (nameless) return wholeFile(`cannot determine the name of "${nameless.name.label}"`)
  return {
    path,
    scopes,
    selected: all.filter((entry) => selected.has(entry)),
    prerequisites: all.filter((entry) => prerequisites.has(entry)),
    unselected: all.filter((entry) => !selected.has(entry) && !prerequisites.has(entry))
  }
}

export function namePatterns({ scopes, selected, prerequisites }) {
  const covered = new Set(scopes.flatMap(casesIn))
  const cases = [...prerequisites, ...selected].filter((entry) => !covered.has(entry))
  return [
    ...new Set([
      ...scopes.map(({ name }) => `${name.pattern}(?:${vitestOrPlaywrightSeparator}${wildcard})?`),
      ...cases.map(({ name }) => name.pattern)
    ])
  ]
}
