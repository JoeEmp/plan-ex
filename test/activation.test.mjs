import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Minimal React surface used while defining (not rendering) the plugin. */
const React = {
  createElement(type, props, ...children) {
    const merged = { ...(props ?? {}) }
    if (children.length === 1) merged.children = children[0]
    else if (children.length > 1) merged.children = children
    return { type, props: merged, children }
  },
  memo(component) { return component },
  Component: class Component {
    constructor(props) { this.props = props }
  },
  useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
  useEffect() {},
  useMemo(factory) { return factory() },
  useCallback(callback) { return callback },
  useRef(value) { return { current: value } },
}

function fakeDocument() {
  const head = { children: [], appendChild(node) { this.children.push(node) } }
  return {
    head,
    querySelector() { return null },
    createElement(tag) {
      return { tag, dataset: {}, textContent: '', remove() {}, parentNode: head }
    },
  }
}

function fakeContext(registrations, injections, tabTypes) {
  return {
    effect(callback) {
      const dispose = callback()
      return () => { if (typeof dispose === 'function') dispose() }
    },
    provide() { return () => {} },
    get() { return undefined },
    locale: { register() { return () => {} }, bind() { return key => key } },
    sidebarRightTabs: {
      register(definition) {
        tabTypes.push(definition)
        return () => {}
      },
    },
    slots: {
      inject(name, callback) {
        injections.push(name)
        const dispose = callback()
        return () => { if (typeof dispose === 'function') dispose() }
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
}

function flatten(node, out = []) {
  if (node === null || node === undefined) return out
  if (typeof node === 'string') { out.push(node); return out }
  if (Array.isArray(node)) {
    for (const child of node) flatten(child, out)
    return out
  }
  if (typeof node.type === 'function') {
    if (node.type.prototype && typeof node.type.prototype.render === 'function') {
      const instance = new node.type(node.props)
      return flatten(instance.render(), out)
    }
    return flatten(node.type({ ...node.props, children: node.children }), out)
  }
  if (node.children) for (const child of node.children) flatten(child, out)
  return out
}

function collectElements(node, type, out = []) {
  if (node === null || node === undefined) return out
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, type, out)
    return out
  }
  if (typeof node.type === 'function') {
    if (node.type.prototype && typeof node.type.prototype.render === 'function') {
      const instance = new node.type(node.props)
      return collectElements(instance.render(), type, out)
    }
    return collectElements(node.type({ ...node.props, children: node.children }), type, out)
  }
  if (node.type === type) out.push(node)
  if (node.children) for (const child of node.children) collectElements(child, type, out)
  return out
}

test('client bundle activates and registers the preview and its inject face', async () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  let factory
  const window = {
    __ModuleLoader__: { load(registration) { factory = registration.factory } },
  }
  const context = {
    window,
    document: fakeDocument(),
    setTimeout,
    clearTimeout,
    console,
    requestAnimationFrame: callback => setTimeout(callback, 0),
  }
  vm.createContext(context)
  vm.runInContext(source, context, { filename: 'client.js' })
  assert.equal(typeof factory, 'function')

  const plugin = factory((specifier) => {
    assert.equal(specifier, 'react')
    return React
  })
  assert.equal(typeof plugin.apply, 'function')
  assert.deepEqual([...plugin.inject], ['slots', 'locale', 'remote', 'remote.session', 'sidebarRightTabs'])

  const registrations = []
  const injections = []
  const tabTypes = []
  plugin.apply(fakeContext(registrations, injections, tabTypes))
  await new Promise(resolve => setTimeout(resolve, 20))

  assert.deepEqual(injections, ['sidebar.right.pane.tab', 'sidebar.right.pane.tab.title'])
  const keys = registrations.map(entry => entry.options.key)
  assert.deepEqual(keys, ['@local/dsh-plugin-plan-ex', '@local/dsh-plugin-plan-ex'])
  assert.equal(tabTypes.length, 1)
  assert.equal(tabTypes[0].kind, 'plan')
  assert.equal(tabTypes[0].priority, undefined)

  const preview = registrations.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  assert.equal(preview.options.locale, 'plan-ex')
  const face = preview.options.inject('session-1')
  assert.equal(typeof face.loadPlans, 'function')
})

test('preview renders a plan without a session review', async () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  let factory
  const context = {
    window: { __ModuleLoader__: { load(registration) { factory = registration.factory } } },
    document: fakeDocument(),
    setTimeout,
    clearTimeout,
    console,
    requestAnimationFrame: callback => setTimeout(callback, 0),
  }
  vm.createContext(context)
  vm.runInContext(source, context, { filename: 'client.js' })
  const plugin = factory(() => React)
  const registrations = []
  plugin.apply(fakeContext(registrations, [], []))
  await new Promise(resolve => setTimeout(resolve, 20))
  const preview = registrations.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  const markdown = '# 计划\n\n第一段。\n\n## 验收卡\n\n```mermaid\nflowchart TB\n  C1["卡1<br/>完成条件：x<br/>收益信号：y<br/>停滞判据：z<br/>停后动作：w"]\n```\n\n第二段。\n'
  const tree = preview.component({
    useTabInfo: () => ({ tab: { navigation: { address: 'dsh-resource://plan/session-1/call-1' } } }),
    useResource: () => ({ value: { callId: 'call-1', markdown, title: '计划' }, status: 'ready' }),
    useSessionStatus: () => undefined,
    sessionId: 'session-1',
    loadPlans: async () => [],
    t: key => key,
  })
  assert.equal(typeof tree.type, 'function')
  const inner = tree.children[0]
  assert.equal(typeof inner.type, 'function')
  const rendered = inner.type(inner.props)
  assert.equal(rendered.type, 'div')
  assert.equal(rendered.props['data-plan-ex-preview'], 'call-1')
})

test('preview renders a relative Markdown link as link text', async () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  let factory
  const context = {
    window: { __ModuleLoader__: { load(registration) { factory = registration.factory } } },
    document: fakeDocument(),
    setTimeout,
    clearTimeout,
    console,
    requestAnimationFrame: callback => setTimeout(callback, 0),
  }
  vm.createContext(context)
  vm.runInContext(source, context, { filename: 'client.js' })
  const plugin = factory(() => React)
  const registrations = []
  plugin.apply(fakeContext(registrations, [], []))
  await new Promise(resolve => setTimeout(resolve, 20))
  const preview = registrations.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  const markdown = '# T\n\n改动 `requestJson`（[client.js:782](dsh-plugin-issues/client.js#L782)）：\n\n- 在解析 `body` 之前先读 `response.headers`。\n'
  const tree = preview.component({
    useTabInfo: () => ({ tab: { navigation: { address: 'dsh-resource://plan/session-1/call-1' } } }),
    useResource: () => ({ value: { callId: 'call-1', markdown, title: 'T' }, status: 'ready' }),
    useSessionStatus: () => undefined,
    sessionId: 'session-1',
    loadPlans: async () => [],
    t: key => key,
  })
  const text = flatten(tree).join('')
  assert.match(text, /client\.js:782/)
  assert.equal(text.includes('[client.js:782]'), false)
  assert.equal(text.includes('dsh-plugin-issues/client.js'), false)
})

test('each card is rendered as its own code block', async () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  let factory
  const context = {
    window: { __ModuleLoader__: { load(registration) { factory = registration.factory } } },
    document: fakeDocument(),
    setTimeout,
    clearTimeout,
    console,
    requestAnimationFrame: callback => setTimeout(callback, 0),
  }
  vm.createContext(context)
  vm.runInContext(source, context, { filename: 'client.js' })
  const plugin = factory(() => React)
  const registrations = []
  plugin.apply(fakeContext(registrations, [], []))
  await new Promise(resolve => setTimeout(resolve, 20))
  const preview = registrations.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  const markdown = '# T\n\n## 验收卡\n\n```\n卡1\n完成条件：...\n```\n\n```\n卡2\n完成条件：...\n```\n'
  const tree = preview.component({
    useTabInfo: () => ({ tab: { navigation: { address: 'dsh-resource://plan/session-1/call-1' } } }),
    useResource: () => ({ value: { callId: 'call-1', markdown, title: 'T' }, status: 'ready' }),
    useSessionStatus: () => undefined,
    sessionId: 'session-1',
    loadPlans: async () => [],
    t: key => key,
  })
  const pres = collectElements(tree, 'pre')
  assert.equal(pres.length, 2)
  assert.ok(pres.every(pre => pre.props['data-plan-ex-code'] === ''))
})

test('an incomplete card is flagged while a complete card stays quiet', async () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  let factory
  const context = {
    window: { __ModuleLoader__: { load(registration) { factory = registration.factory } } },
    document: fakeDocument(),
    setTimeout,
    clearTimeout,
    console,
    requestAnimationFrame: callback => setTimeout(callback, 0),
  }
  vm.createContext(context)
  vm.runInContext(source, context, { filename: 'client.js' })
  const plugin = factory(() => React)
  const registrations = []
  plugin.apply(fakeContext(registrations, [], []))
  await new Promise(resolve => setTimeout(resolve, 20))
  const preview = registrations.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  const markdown = '# T\n\n## 验收卡\n\n```\n卡1 · 完整\n完成条件：a\n收益信号：b\n停滞判据：c\n停后动作：d\n```\n\n```\n卡2 · 缺字段\n完成条件：e\n```\n'
  const tree = preview.component({
    useTabInfo: () => ({ tab: { navigation: { address: 'dsh-resource://plan/session-1/call-1' } } }),
    useResource: () => ({ value: { callId: 'call-1', markdown, title: 'T' }, status: 'ready' }),
    useSessionStatus: () => undefined,
    sessionId: 'session-1',
    loadPlans: async () => [],
    t: key => key,
  })
  const pres = collectElements(tree, 'pre')
  assert.equal(pres.length, 2)
  assert.equal(pres[0].props['data-plan-ex-card-gap'], undefined)
  assert.equal(pres[1].props['data-plan-ex-card-gap'], '收益信号 停滞判据 停后动作')
  assert.match(flatten(tree).join(''), /cards\.incomplete/)
})

test('a plan whose cards are all complete has no incomplete note', async () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  let factory
  const context = {
    window: { __ModuleLoader__: { load(registration) { factory = registration.factory } } },
    document: fakeDocument(),
    setTimeout,
    clearTimeout,
    console,
    requestAnimationFrame: callback => setTimeout(callback, 0),
  }
  vm.createContext(context)
  vm.runInContext(source, context, { filename: 'client.js' })
  const plugin = factory(() => React)
  const registrations = []
  plugin.apply(fakeContext(registrations, [], []))
  await new Promise(resolve => setTimeout(resolve, 20))
  const preview = registrations.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  const markdown = '# T\n\n## 验收卡\n\n```\n卡1 · 完整\n完成条件：a\n收益信号：b\n停滞判据：c\n停后动作：d\n```\n'
  const tree = preview.component({
    useTabInfo: () => ({ tab: { navigation: { address: 'dsh-resource://plan/session-1/call-1' } } }),
    useResource: () => ({ value: { callId: 'call-1', markdown, title: 'T' }, status: 'ready' }),
    useSessionStatus: () => undefined,
    sessionId: 'session-1',
    loadPlans: async () => [],
    t: key => key,
  })
  const pres = collectElements(tree, 'pre')
  assert.equal(pres.length, 1)
  assert.equal(pres[0].props['data-plan-ex-card-gap'], undefined)
  assert.equal(flatten(tree).join('').includes('cards.incomplete'), false)
})

test('a legacy single code block with several cards is split into per-card blocks', async () => {
  const source = readFileSync(join(root, 'client.js'), 'utf8')
  let factory
  const context = {
    window: { __ModuleLoader__: { load(registration) { factory = registration.factory } } },
    document: fakeDocument(),
    setTimeout,
    clearTimeout,
    console,
    requestAnimationFrame: callback => setTimeout(callback, 0),
  }
  vm.createContext(context)
  vm.runInContext(source, context, { filename: 'client.js' })
  const plugin = factory(() => React)
  const registrations = []
  plugin.apply(fakeContext(registrations, [], []))
  await new Promise(resolve => setTimeout(resolve, 20))
  const preview = registrations.find(entry => entry.options.name === 'sidebar.right.pane.tab')
  const markdown = '# T\n\n## 验收卡\n\n```\n卡1\n完成条件：...\n收益信号：...\n\n卡2\n完成条件：...\n收益信号：...\n```\n'
  const tree = preview.component({
    useTabInfo: () => ({ tab: { navigation: { address: 'dsh-resource://plan/session-1/call-1' } } }),
    useResource: () => ({ value: { callId: 'call-1', markdown, title: 'T' }, status: 'ready' }),
    useSessionStatus: () => undefined,
    sessionId: 'session-1',
    loadPlans: async () => [],
    t: key => key,
  })
  const pres = collectElements(tree, 'pre')
  assert.equal(pres.length, 2)
  assert.deepEqual(pres.map(pre => [pre.props['data-src-line'], pre.props['data-src-end']]), [[6, 8], [10, 12]])
})
