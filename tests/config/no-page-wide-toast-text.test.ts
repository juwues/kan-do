// @vitest-environment node
/**
 * Rule test for `kan-do/no-page-wide-toast-text` (#1243): a toast asserted with a page-wide `page.getByText` also matches
 * Nuxt UI's hidden live-region copy. The rule reads the toast texts from this checkout's `toast.add` calls and locales;
 * the fixture test below proves the key extraction on a small tree of its own.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RuleTester } from 'eslint'
import tsParser from '@typescript-eslint/parser'

const require = createRequire(import.meta.url)
const rule = require('../../eslint-rules/no-page-wide-toast-text.cjs')

const tester = new RuleTester({ languageOptions: { parser: tsParser, ecmaVersion: 2022, sourceType: 'module' } })
const pageWide = [{ messageId: 'pageWide' }]

describe('kan-do/no-page-wide-toast-text', () => {
  tester.run('no-page-wide-toast-text', rule, {
    valid: [
      // scoped to the toast list
      `page.locator('[data-slot="viewport"]').getByText('Aufgabe hinzugefügt')`,
      // a text that is no toast
      `page.getByText('Konzept ausarbeiten')`,
      // getByText on another object
      `dialog.getByText('Aufgabe hinzugefügt')`,
      // a variable argument cannot be checked
      `page.getByText(title)`,
      `page.getByText(\`Aufgabe \${n}\`)`,
      // exact: a longer text is not equal to the toast
      `page.getByText('Aufgabe hinzugefügt und mehr', { exact: true })`,
    ],
    invalid: [
      // equal to a toast title (task.addedToast-style title, from NewCardFlow)
      { code: `page.getByText('Aufgabe hinzugefügt', { exact: true })`, errors: pageWide },
      // a substring of one
      { code: `page.getByText('hinzugefügt')`, errors: pageWide },
      // a toast with a {param}, filled in the spec
      { code: `page.getByText('Danke, dein Feedback ist angelegt: #4711.')`, errors: pageWide },
      { code: `page.getByText('Version 0.2.0 ist verfügbar')`, errors: pageWide },
      // a regex
      { code: `page.getByText(/Version .* ist verfügbar/)`, errors: pageWide },
      // the English copy counts too
      { code: `page.getByText('Updated to version 0.1.0', { exact: true })`, errors: pageWide },
      // a template without expressions
      { code: 'page.getByText(`Entwurf gelöscht`)', errors: pageWide },
    ],
  })
})

describe('toast texts from a checkout', () => {
  const root = mkdtempSync(join(tmpdir(), 'kando-toast-texts-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'composables'), { recursive: true })
  mkdirSync(join(root, 'i18n/locales'), { recursive: true })
  writeFileSync(join(root, 'composables/useX.ts'), [
    "toast.add({ title: translate('a.saved'), description: t('a.detail', { n: 2 }), color: 'neutral' })",
    "toast?.add({ title: translate(withImage ? 'a.withImage' : 'a.plain') })",
    'toast.add({ title: translate(`b.reminders.${key}`, { title }) })',
    "toast.add({ title: translate(messageKey) })",
    "const label = translate('a.notToast')",
  ].join('\n'))
  writeFileSync(join(root, 'i18n/locales/de.json'), JSON.stringify({
    a: { saved: 'Gespeichert', detail: 'Eine Sache | {n} Sachen', withImage: 'Mit Bild', plain: 'Ohne Bild', notToast: 'Kein Toast' },
    b: { reminders: { one: 'Erinnerung {title}', two: 'Geplant' } },
  }))
  writeFileSync(join(root, 'i18n/locales/en.json'), JSON.stringify({ a: { saved: 'Saved' } }))

  it('reads title and description keys, both ternary keys, template prefixes and plural forms', () => {
    const texts = (rule.loadToastTexts(root) as string[][]).map(segments => segments.join('{}')).sort()
    expect(texts).toEqual(['Eine Sache', 'Erinnerung {}', 'Geplant', 'Gespeichert', 'Mit Bild', 'Ohne Bild', 'Saved', '{} Sachen'].sort())
  })

  it('takes only the key argument of the translate call, not its parameters', () => {
    expect(rule.toastKeys("title: translate('x.removed', { name: translate('x.other') })")).toEqual(['x.removed'])
  })
})
