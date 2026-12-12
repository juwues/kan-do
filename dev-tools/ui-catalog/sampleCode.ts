/**
 * The code of a `/ui` sample (#1205): the Vue tag an entry example (or a theme matrix cell) renders, generated from the
 * same data the sample renders from, so it never drifts from what the page shows. Copy given by key prints as `t('key')`
 * (what a component writes), never the resolved text. Only what the entry declares: a fixture's values, the stage, the
 * board host and a scene's card are not part of the component's tag (a fixture is named in a comment).
 */
import type { CatalogDemoTasks, CatalogOpens, CatalogStage, CatalogValue, I18nRef } from '~/catalog/types'
import type { MatrixSection } from './catalogModel'

/** The parts of an example the code is made of (a `CatalogExample` fits). */
export interface CodeExample {
  props?: Record<string, CatalogValue>
  slot?: string | I18nRef
  open?: boolean
  trigger?: boolean
  demoTasks?: CatalogDemoTasks
  fixture?: string
  slots?: Record<string, string | I18nRef>
  actions?: (string | I18nRef)[]
}

/** How the entry renders its examples: on a stage (named slots, footer actions, a menu's trigger) or in the board host (no slot). */
export interface CodeContext {
  stage?: CatalogStage
  opens?: CatalogOpens
  host?: string
}

/** A tag whose one-line form is longer than this breaks one attribute per line. */
export const CODE_LINE_LIMIT = 80
const INDENT = '  '
const indent = (block: string) => block.split('\n').map(line => INDENT + line).join('\n')

function isI18nRef(value: unknown): value is I18nRef {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 1 && typeof (value as I18nRef).$t === 'string'
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

/** A JS string literal in single quotes. */
function jsString(text: string): string {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, '\\\'').replace(/\n/g, '\\n')}'`
}

/** A value as a JS expression, as a bound attribute holds it; copy by key is a `t()` call. */
export function jsLiteral(value: CatalogValue): string {
  if (value === null) return 'null'
  if (typeof value === 'string') return jsString(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (isI18nRef(value)) return `t(${jsString(value.$t)})`
  if (Array.isArray(value)) return `[${value.map(jsLiteral).join(', ')}]`
  const entries = Object.entries(value).map(([name, item]) => `${key(name)}: ${jsLiteral(item)}`)
  return entries.length ? `{ ${entries.join(', ')} }` : '{}'
}

const key = (name: string) => (IDENTIFIER.test(name) ? name : jsString(name))

/**
 * A value as a JS expression that fits `width`: an array or object too long for one line puts one item per line (trailing
 * commas), each item again as wide as it may be, so a long object prop (a task) stays readable without scrolling sideways.
 */
export function jsBlock(value: CatalogValue, width: number): string {
  const flat = jsLiteral(value)
  if (flat.length <= width || value === null || typeof value !== 'object' || isI18nRef(value)) return flat
  const items = Array.isArray(value)
    ? value.map(item => jsBlock(item, width - INDENT.length - 1))
    : Object.entries(value).map(([name, item]) => `${key(name)}: ${jsBlock(item, width - INDENT.length - key(name).length - 3)}`)
  if (items.length === 0) return flat
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}']
  return `${open}\n${items.map(item => indent(`${item},`)).join('\n')}\n${close}`
}

/** An attribute value in double quotes: a `"` inside would end it. */
const quoted = (text: string) => `"${text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`

/** One attribute as Vue writes it: a string as is, `true` bare, everything else bound; with `width`, a long bound value breaks over lines (`jsBlock`). */
export function attribute(name: string, value: CatalogValue, width = Infinity): string {
  if (typeof value === 'string') return `${name}=${quoted(value)}`
  if (value === true) return name
  return `:${name}=${quoted(jsBlock(value, width - name.length - 3))}`
}

/** Text as template content: copy by key is an interpolation, `<` and a stray `{{` are escaped. */
function text(value: string | I18nRef): string {
  if (typeof value !== 'string') return `{{ t(${jsString(value.$t)}) }}`
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\{\{/g, '{&#123;')
}

/** A named slot: `<template #name>` around its content, one level in. */
const slotTemplate = (name: string, content: string[]) => `<template #${name}>\n${content.map(indent).join('\n')}\n</template>`

/** A tag with its attributes and children; one line when it fits (and `wrap` allows), else one attribute or child per line. */
function tag(name: string, attrs: string[], children: string[], wrap = true, wrappedAttrs = attrs): string {
  const head = [name, ...attrs].join(' ')
  const child = children.length === 1 && !children[0]!.includes('\n') ? children[0]! : undefined
  const oneLine = children.length === 0 ? `<${head} />` : child !== undefined ? `<${head}>${child}</${name}>` : undefined
  if (oneLine !== undefined && (!wrap || oneLine.length <= CODE_LINE_LIMIT)) return oneLine
  const opening = !wrap || `<${head}>`.length <= CODE_LINE_LIMIT
    ? `<${head}${children.length ? '>' : ' />'}`
    : `<${name}\n${wrappedAttrs.map(indent).join('\n')}\n${children.length ? '>' : '/>'}`
  if (children.length === 0) return opening
  return `${opening}\n${children.map(indent).join('\n')}\n</${name}>`
}

/** The tag of one example, as the sample renders it (see `CatalogSample.vue`). */
export function sampleCode(component: string, example: CodeExample, context: CodeContext = {}, wrap = true): string {
  const props = { ...example.props }
  if (example.open && !('open' in props)) props.open = true
  const attrs = Object.entries(props).map(([name, value]) => attribute(name, value))
  /** One attribute per line: each as wide as the line allows after its indent. */
  const wrappedAttrs = Object.entries(props).map(([name, value]) => attribute(name, value, CODE_LINE_LIMIT - INDENT.length))
  if (example.demoTasks) {
    attrs.push(':tasks="tasks"')
    wrappedAttrs.push(':tasks="tasks"')
  }

  const children: string[] = []
  if (context.stage) {
    if (context.stage === 'menu' && context.opens !== 'mount') children.push('<!-- trigger -->')
    for (const [name, value] of Object.entries(example.slots ?? {})) children.push(slotTemplate(name, [tag('p', [], [text(value)])]))
    const actions = example.actions ?? []
    if (actions.length) {
      children.push(slotTemplate('footer', actions.map((label, index) => tag('UButton', [...(index < actions.length - 1 ? ['color="neutral"', 'variant="soft"'] : []), attribute('label', label)], []))))
    }
  }
  else if (!context.host && example.slot !== undefined) {
    children.push(example.trigger ? tag('UButton', ['color="neutral"', 'variant="outline"'], [text(example.slot)]) : text(example.slot))
  }

  const code = tag(component, attrs, children, wrap, wrappedAttrs)
  return example.fixture ? `<!-- + fixture dev-tools/ui-catalog/fixtures/${example.fixture}.ts: values that are not plain data -->\n${code}` : code
}

/** The tags of a theme matrix as shown: one line per cell in the grid's order, a comment per titled section. */
export function matrixCode(component: string, sections: MatrixSection[], slot?: string | I18nRef): string {
  return sections
    .map((section) => {
      const lines = section.rows.flatMap(row => row.cells.map(cell => sampleCode(component, { props: cell.props, slot }, {}, false)))
      return section.title ? [`<!-- ${section.title} -->`, ...lines].join('\n') : lines.join('\n')
    })
    .join('\n\n')
}
