import type { CatalogEntry } from '../types'

/** Description, usage and avoid come from the doc block of the component (the manifest). */
export default {
  component: 'StatsTile',
  source: 'app',
  alternatives: ['UCollapsible'],
  variants: [
    { id: 'default', props: { n: 2, question: 'Wie lange dauert eine Aufgabe?', line: 'Meist etwas länger als geplant.', open: false } },
    { id: 'wide', props: { n: 4, question: 'Welche Muster gibt es?', line: 'Große Aufgaben laufen über.', open: false, wide: true } },
    { id: 'fixed', props: { n: 5, question: 'Wann arbeite ich?', line: 'Vormittags.', open: true, toggleable: false } },
  ],
  states: [
    { id: 'open', state: 'open', props: { n: 2, question: 'Wie lange dauert eine Aufgabe?', line: 'Meist etwas länger als geplant.', open: true } },
  ],
  content: [
    { id: 'long-text', case: 'long-text', props: { n: 2, question: 'Wie lange dauert eine Aufgabe im Durchschnitt über die letzten vier Wochen?', line: 'Angebot für den Neubau des Gartenhauses mit Terrasse, Pergola und Bewässerungsanlage für Familie Müller-Lüdenscheidt überarbeiten', open: false } },
  ],
} satisfies CatalogEntry
