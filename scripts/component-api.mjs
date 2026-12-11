/**
 * The API of one app component (#1196): its props, emits, v-models and slots, read from the SFC's syntax at manifest
 * time (`scripts/ui-manifest.mjs`), for the API part of a component's page on `/ui`.
 *
 * It parses with what `@vue/compiler-sfc` ships (`parse`, `babelParse`) and reads the macros as written: `defineProps<{…}>()`
 * or `defineProps<Props>()` with a local `interface`/`type Props` (members, optional, the type as source text, the JSDoc
 * above a member), the defaults of `withDefaults(…, {…})` or of a destructured `defineProps`, the runtime object form
 * (`defineProps({ a: { type: String, default: … } })`), `defineEmits` (call signatures, named tuples, a name array),
 * `defineModel` and `defineSlots`, plus every `<slot>` of the template. No type checker runs: a props type declared
 * elsewhere (imported, or an interface's `extends`) is named in `unresolved`, never guessed. Pure apart from the parser;
 * covered by tests/scripts/component-api.test.ts.
 */
import { babelParse, parse } from '@vue/compiler-sfc'

/**
 * @typedef {{ name: string, type: string, required: boolean, default: string, description: string }} ApiProp
 * @typedef {{ name: string, payload: string, description: string }} ApiEmit
 * @typedef {{ name: string, type: string, required: boolean, default: string }} ApiModel
 * @typedef {{ name: string, props: string }} ApiSlot
 * @typedef {{ props: ApiProp[], emits: ApiEmit[], models: ApiModel[], slots: ApiSlot[], unresolved: string }} ComponentApi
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
  if (setup) readMacros(setup, api, declaration)
  api.slots = mergeSlots(api.slots, templateSlots(descriptor.template?.ast))
  return api

  function readMacros(block, out, find) {
    const src = node => block.text.slice(node.start, node.end)
    for (const node of nodes(block.ast.program)) {
      if (node.type === 'VariableDeclarator' && isCall(node.init, 'defineProps') && node.id?.type === 'ObjectPattern') {
        // reactive props destructure: `const { a = 1 } = defineProps<…>()`
        readProps(node.init, Object.fromEntries(node.id.properties.filter(p => p.value?.type === 'AssignmentPattern').map(p => [keyName(p.key), src(p.value.right)])))
      } else if (isCall(node, 'withDefaults') && isCall(node.arguments[0], 'defineProps')) {
        const defaults = node.arguments[1]?.type === 'ObjectExpression'
          ? Object.fromEntries(node.arguments[1].properties.map(p => [keyName(p.key), p.type === 'ObjectMethod' ? src(p) : src(p.value)]))
          : {}
        readProps(node.arguments[0], defaults)
      } else if (isCall(node, 'defineProps') && out.props.length === 0 && !out.unresolved) {
        readProps(node, {})
      } else if (isCall(node, 'defineEmits')) {
        readEmits(node)
      } else if (isCall(node, 'defineModel')) {
        readModel(node)
      } else if (isCall(node, 'defineSlots')) {
        const [type] = typeArgs(node)
        if (type?.type === 'TSTypeLiteral') out.slots.push(...type.members.map(member => ({ name: keyName(member.key), props: slotProps(member) })).filter(slot => slot.name))
      }
    }

    function readProps(call, defaults) {
      if (out.props.length || out.unresolved) return
      const [type] = typeArgs(call)
      if (type) {
        const members = typeMembers(type)
        out.unresolved = members.unresolved
        out.props = members.list.filter(m => m.member.type === 'TSPropertySignature' || m.member.type === 'TSMethodSignature').map(({ member, at }) => ({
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

    /** The members of a props type: a literal, or a local interface or alias (with its `extends` named as unresolved). */
    function typeMembers(type) {
      const at = src
      if (type.type === 'TSTypeLiteral') return { list: type.members.map(member => ({ member, at })), unresolved: '' }
      if (type.type === 'TSTypeReference' && type.typeName?.type === 'Identifier') {
        const found = find(type.typeName.name)
        const atFound = node => found?.block.text.slice(node.start, node.end) ?? ''
        if (found?.node.type === 'TSInterfaceDeclaration') {
          const heritage = (found.node.extends ?? []).map(item => atFound(item)).join(', ')
          return { list: found.node.body.body.map(member => ({ member, at: atFound })), unresolved: heritage }
        }
        if (found?.node.type === 'TSTypeAliasDeclaration' && found.node.typeAnnotation.type === 'TSTypeLiteral') {
          return { list: found.node.typeAnnotation.members.map(member => ({ member, at: atFound })), unresolved: '' }
        }
        return { list: [], unresolved: type.typeName.name }
      }
      return { list: [], unresolved: at(type) }
    }

    function readEmits(call) {
      const [type] = typeArgs(call)
      if (type?.type === 'TSTypeLiteral') {
        for (const member of type.members) {
          if (member.type === 'TSCallSignatureDeclaration') {
            const [event, ...rest] = paramsOf(member)
            const literal = event?.typeAnnotation?.typeAnnotation
            const name = literal?.type === 'TSLiteralType' ? String(literal.literal.value) : ''
            if (name) out.emits.push({ name, payload: rest.map(param => src(param)).join(', '), description: jsDoc(member) })
          } else if (member.type === 'TSPropertySignature') {
            const tuple = member.typeAnnotation?.typeAnnotation
            const payload = tuple?.type === 'TSTupleType' ? tuple.elementTypes.map(el => src(el)).join(', ') : (tuple ? src(tuple) : '')
            out.emits.push({ name: keyName(member.key), payload, description: jsDoc(member) })
          }
        }
        return
      }
      const [names] = call.arguments
      if (names?.type === 'ArrayExpression') out.emits.push(...names.elements.filter(el => el?.type === 'StringLiteral').map(el => ({ name: el.value, payload: '', description: '' })))
      else if (names?.type === 'ObjectExpression') out.emits.push(...names.properties.map(p => ({ name: keyName(p.key), payload: '', description: '' })))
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
    function slotProps(member) {
      const fn = member.type === 'TSMethodSignature' ? member : member.typeAnnotation?.typeAnnotation
      const [param] = fn ? paramsOf(fn) : []
      const type = param?.typeAnnotation?.typeAnnotation
      if (!type) return ''
      if (type.type === 'TSTypeLiteral') return type.members.map(m => oneLine(src(m)).replace(/[;,]$/, '')).join(', ')
      return src(type)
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
