/**
 * The API of one app component (#1196): its props, emits, v-models and slots, read from the SFC's syntax at manifest
 * time (`scripts/ui-manifest.mjs`), for the API part of a component's page on `/ui`.
 *
 * It parses with what `@vue/compiler-sfc` ships (`parse`, `babelParse`) and reads the macros as written: `defineProps<{…}>()`
 * or `defineProps<Props>()` with a local `interface`/`type Props` (members, optional, the type as source text, the JSDoc
 * above a member), the defaults of `withDefaults(…, {…})` or of a destructured `defineProps`, the runtime object form
 * (`defineProps({ a: { type: String, default: … } })`), `defineEmits` (call signatures, named tuples, a name array),
 * `defineModel` and `defineSlots` (a type argument inline or a local interface or alias), plus every `<slot>` of the
 * template. No type checker runs: a type a macro names that is declared elsewhere (imported, or an interface's `extends`)
 * is named in `unresolved`, never guessed. `error` is set by `apiOf` (ui-manifest.mjs) when a file cannot be read at all. Pure apart from the parser;
 * covered by tests/scripts/component-api.test.ts.
 */
import { babelParse, parse } from '@vue/compiler-sfc'

/**
 * @typedef {{ name: string, type: string, required: boolean, default: string, description: string }} ApiProp
 * @typedef {{ name: string, payload: string, description: string }} ApiEmit
 * @typedef {{ name: string, type: string, required: boolean, default: string }} ApiModel
 * @typedef {{ name: string, props: string }} ApiSlot
 * @typedef {{ props: ApiProp[], emits: ApiEmit[], models: ApiModel[], slots: ApiSlot[], unresolved: string, error?: string }} ComponentApi
 */

const oneLine = text => text.replace(/\s+/g, ' ').trim()

/** The text of the JSDoc block (`/** … *\/`) right above a node, on one line; `''` without one. */
function jsDoc(node) {
  const comment = [...(node.leadingComments ?? [])].reverse().find(item => item.type === 'CommentBlock' && item.value.startsWith('*'))
  if (!comment) return ''
  return oneLine(comment.value.replace(/^\*/, '').split('\n').map(line => line.replace(/^\s*\*\s?/, '')).join(' '))
}

const keyName = key => (key?.type === 'Identifier' ? key.name : key?.type === 'StringLiteral' ? key.value : '')
const typeArgs = node => (node.typeParameters ?? node.typeArguments)?.params ?? []
const paramsOf = node => node.parameters ?? node.params ?? []
const isCall = (node, name) => node?.type === 'CallExpression' && node.callee?.type === 'Identifier' && node.callee.name === name

/** Every node of a tree, depth first (comments and locations skipped). */
function* nodes(node) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) yield* nodes(item)
    return
  }
  if (typeof node.type !== 'string') return
  yield node
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key.endsWith('Comments') || key === 'extra') continue
    if (value && typeof value === 'object') yield* nodes(value)
  }
}

/**
 * @param {string} source a whole `.vue` file
 * @returns {ComponentApi}
 */
export function componentApi(source) {
  const { descriptor } = parse(source, { sourceMap: false })
  const blocks = [descriptor.script, descriptor.scriptSetup].filter(Boolean).map((block) => {
    const plugins = /^tsx?$/.test(block.lang ?? '') ? ['typescript'] : []
    return { text: block.content, ast: babelParse(block.content, { plugins, sourceType: 'module' }), setup: block === descriptor.scriptSetup }
  })
  /** A local `interface X` or `type X = {…}` of any script block, with the block it is in. */
  const declaration = (name) => {
    for (const block of blocks) {
      for (const node of nodes(block.ast.program)) {
        if ((node.type === 'TSInterfaceDeclaration' || node.type === 'TSTypeAliasDeclaration') && node.id?.name === name) return { node, block }
      }
    }
    return undefined
  }

  /** @type {ComponentApi} */
  const api = { props: [], emits: [], models: [], slots: [], unresolved: '' }
  const setup = blocks.find(block => block.setup)
  /** Types a macro names that are declared elsewhere, in the order met: named in `unresolved`, never guessed. */
  const unresolved = []
  if (setup) readMacros(setup, api, declaration)
  api.slots = mergeSlots(api.slots, templateSlots(descriptor.template?.ast))
  api.unresolved = [...new Set(unresolved)].join(', ')
  return api

  function readMacros(block, out, find) {
    const src = node => block.text.slice(node.start, node.end)
    let propsRead = false
    for (const node of nodes(block.ast.program)) {
      if (node.type === 'VariableDeclarator' && isCall(node.init, 'defineProps') && node.id?.type === 'ObjectPattern') {
        // reactive props destructure: `const { a = 1 } = defineProps<…>()`
        readProps(node.init, Object.fromEntries(node.id.properties.filter(p => p.value?.type === 'AssignmentPattern').map(p => [keyName(p.key), src(p.value.right)])))
      } else if (isCall(node, 'withDefaults') && isCall(node.arguments[0], 'defineProps')) {
        const defaults = node.arguments[1]?.type === 'ObjectExpression'
          // a spread (`...base`) names no prop: skipped
          ? Object.fromEntries(node.arguments[1].properties.filter(p => p.type === 'ObjectProperty' || p.type === 'ObjectMethod').map(p => [keyName(p.key), p.type === 'ObjectMethod' ? src(p) : src(p.value)]))
          : {}
        readProps(node.arguments[0], defaults)
      } else if (isCall(node, 'defineProps') && !propsRead) {
        readProps(node, {})
      } else if (isCall(node, 'defineEmits')) {
        readEmits(node)
      } else if (isCall(node, 'defineModel')) {
        readModel(node)
      } else if (isCall(node, 'defineSlots')) {
        const [type] = typeArgs(node)
        if (type) out.slots.push(...typeMembers(type).map(({ member, at }) => ({ name: keyName(member.key), props: slotProps(member, at) })).filter(slot => slot.name))
      }
    }

    function readProps(call, defaults) {
      if (propsRead) return
      propsRead = true
      const [type] = typeArgs(call)
      if (type) {
        out.props = typeMembers(type).filter(m => m.member.type === 'TSPropertySignature' || m.member.type === 'TSMethodSignature').map(({ member, at }) => ({
          name: keyName(member.key),
          type: member.typeAnnotation ? at(member.typeAnnotation.typeAnnotation) : '',
          required: !member.optional,
          default: defaults[keyName(member.key)] ?? '',
          description: jsDoc(member),
        }))
        return
      }
      const [object] = call.arguments
      if (object?.type === 'ArrayExpression') {
        out.props = object.elements.filter(el => el?.type === 'StringLiteral').map(el => ({ name: el.value, type: '', required: false, default: '', description: '' }))
      } else if (object?.type === 'ObjectExpression') {
        out.props = object.properties.filter(p => p.type === 'ObjectProperty').map((p) => {
          const options = p.value.type === 'ObjectExpression' ? Object.fromEntries(p.value.properties.filter(o => o.type === 'ObjectProperty').map(o => [keyName(o.key), o.value])) : { type: p.value }
          return {
            name: keyName(p.key),
            type: options.type ? runtimeType(options.type) : '',
            required: options.required?.type === 'BooleanLiteral' && options.required.value,
            default: options.default ? src(options.default) : '',
            description: jsDoc(p),
          }
        })
      }
    }

    /** `String`, `[String, Number]`, `Array as PropType<Task[]>` (the type inside `PropType`). */
    function runtimeType(node) {
      if (node.type === 'TSAsExpression' && node.typeAnnotation?.type === 'TSTypeReference' && keyName(node.typeAnnotation.typeName) === 'PropType') {
        const [inner] = typeArgs(node.typeAnnotation)
        if (inner) return src(inner)
      }
      return src(node)
    }

    /**
     * The members of a macro's type argument (props, emits, slots), each with the reader of its block's source: a literal,
     * or a local interface or alias. Anything else (an imported type, an interface's `extends`) is named in `unresolved`.
     */
    function typeMembers(type) {
      if (type.type === 'TSTypeLiteral') return type.members.map(member => ({ member, at: src }))
      if (type.type === 'TSTypeReference' && type.typeName?.type === 'Identifier') {
        const found = find(type.typeName.name)
        const at = node => found?.block.text.slice(node.start, node.end) ?? ''
        if (found?.node.type === 'TSInterfaceDeclaration') {
          for (const item of found.node.extends ?? []) unresolved.push(at(item))
          return found.node.body.body.map(member => ({ member, at }))
        }
        if (found?.node.type === 'TSTypeAliasDeclaration' && found.node.typeAnnotation.type === 'TSTypeLiteral') {
          return found.node.typeAnnotation.members.map(member => ({ member, at }))
        }
        unresolved.push(type.typeName.name)
        return []
      }
      unresolved.push(src(type))
      return []
    }

    function readEmits(call) {
      const [type] = typeArgs(call)
      if (type) {
        for (const { member, at } of typeMembers(type)) {
          if (member.type === 'TSCallSignatureDeclaration') {
            const [event, ...rest] = paramsOf(member)
            const literal = event?.typeAnnotation?.typeAnnotation
            // `(e: 'back' | 'next'): void` names two events with one signature
            const literals = literal?.type === 'TSUnionType' ? literal.types : [literal]
            for (const one of literals) {
              const name = one?.type === 'TSLiteralType' ? String(one.literal.value) : ''
              if (name) out.emits.push({ name, payload: rest.map(param => at(param)).join(', '), description: jsDoc(member) })
            }
          } else if (member.type === 'TSPropertySignature') {
            const tuple = member.typeAnnotation?.typeAnnotation
            const payload = tuple?.type === 'TSTupleType' ? tuple.elementTypes.map(el => at(el)).join(', ') : (tuple ? at(tuple) : '')
            out.emits.push({ name: keyName(member.key), payload, description: jsDoc(member) })
          }
        }
        return
      }
      const [names] = call.arguments
      if (names?.type === 'ArrayExpression') out.emits.push(...names.elements.filter(el => el?.type === 'StringLiteral').map(el => ({ name: el.value, payload: '', description: '' })))
      // a spread names no event: skipped
      else if (names?.type === 'ObjectExpression') out.emits.push(...names.properties.filter(p => p.type !== 'SpreadElement' && keyName(p.key)).map(p => ({ name: keyName(p.key), payload: '', description: '' })))
    }

    function readModel(call) {
      const [type] = typeArgs(call)
      const name = call.arguments[0]?.type === 'StringLiteral' ? call.arguments[0].value : 'modelValue'
      const options = call.arguments.find(arg => arg.type === 'ObjectExpression')
      const option = key => options?.properties.find(p => p.type === 'ObjectProperty' && keyName(p.key) === key)?.value
      const required = option('required')
      out.models.push({
        name,
        type: type ? src(type) : '',
        required: required?.type === 'BooleanLiteral' && required.value,
        default: option('default') ? src(option('default')) : '',
      })
    }

    /** The props of a `defineSlots` member: the members of its first parameter's object type, without the braces. */
    function slotProps(member, at) {
      const fn = member.type === 'TSMethodSignature' ? member : member.typeAnnotation?.typeAnnotation
      const [param] = fn ? paramsOf(fn) : []
      const type = param?.typeAnnotation?.typeAnnotation
      if (!type) return ''
      if (type.type === 'TSTypeLiteral') return type.members.map(m => oneLine(at(m)).replace(/[;,]$/, '')).join(', ')
      return at(type)
    }
  }
}

/** Every `<slot>` of a template AST, the default slot as `default`, its bound attributes as its props. */
function templateSlots(root) {
  /** @type {ApiSlot[]} */
  const found = []
  const walk = (node) => {
    if (node.type === 1 && node.tag === 'slot') {
      let name = 'default'
      const props = []
      for (const prop of node.props) {
        if (prop.type === 6) {
          if (prop.name === 'name') name = prop.value?.content ?? 'default'
          else props.push(prop.name)
        } else if (prop.type === 7 && prop.name === 'bind' && prop.arg?.type === 4) {
          if (prop.arg.content === 'name') name = `[${prop.exp?.content ?? ''}]`
          else props.push(prop.arg.content)
        }
      }
      found.push({ name, props: props.join(', ') })
    }
    for (const child of node.children ?? []) walk(child)
    for (const branch of node.branches ?? []) walk(branch)
  }
  if (root) walk(root)
  return found
}

/** One row per slot name, the first that names it first; props of a later `<slot>` of the same name join in. */
function mergeSlots(declared, fromTemplate) {
  /** @type {Map<string, ApiSlot>} */
  const byName = new Map()
  for (const slot of [...declared, ...fromTemplate]) {
    const known = byName.get(slot.name)
    if (!known) byName.set(slot.name, { ...slot })
    else if (!declared.includes(slot) && slot.props) {
      const merged = new Set([...known.props.split(', '), ...slot.props.split(', ')].filter(Boolean))
      known.props = [...merged].join(', ')
    }
  }
  return [...byName.values()]
}
