<!--
@component NextNotesDialog
@kind block
@category overlay
@description The "Neu in diesem Build" dialog of Kan-do Next: the sprint PRs in a test build, with the ones not shown before listed first.
@usage
- `<NextNotesDialog />` once in `AppShell`, Kan-do Next only
- Open it with `useNextNotes()` (the start toast's button, the palette row)
@avoid Only the Kan-do Next test build; the production app's release highlights are `WhatsNewDialog`.
@responsibility
- Description: build number and build date; sections "Neu seit dem letzten Mal" and "Außerdem in diesem Build", each newest first, a section without entries is left out
- An entry: the PR number (muted), its title (bold) and at most three try steps as a list; the notes stay as the PRs wrote them (English), only the frame is translated
- No build info: the description says so; a build without PRs: one muted line
- Text is rendered with interpolation only (never v-html); the dialog body is the one scroll area
-->
<template>
  <AppDialog
    v-model:open="isOpen"
    :title="t('kandoNext.notes.title')"
    :description="description"
    size="sm"
  >
    <template #body>
      <div class="max-h-96 space-y-6 overflow-y-auto" tabindex="0" data-testid="next-notes">
        <section v-for="group in groups" :key="group.id" class="space-y-3" :aria-labelledby="`next-notes-${group.id}`">
          <SectionHeader :id="`next-notes-${group.id}`" tag="h3" size="sub">
            {{ group.heading }}
          </SectionHeader>
          <ul class="space-y-3 text-sm text-default" data-selectable>
            <li v-for="note in group.notes" :key="note.number" class="space-y-1">
              <p>
                <span class="text-muted tabular-nums">#{{ note.number }}</span>
                {{ ' ' }}
                <strong class="font-medium text-highlighted">{{ note.title }}</strong>
              </p>
              <ol v-if="note.tries.length" class="list-decimal space-y-0.5 pl-5 text-muted">
                <li v-for="(step, index) in note.tries" :key="index">{{ step }}</li>
              </ol>
            </li>
          </ul>
        </section>
        <EmptyNote v-if="state.info && groups.length === 0">{{ t('kandoNext.notes.empty') }}</EmptyNote>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="primary" data-testid="next-notes-close" @click="notes.close()">
          {{ t('kandoNext.notes.close') }}
        </UButton>
      </div>
    </template>
  </AppDialog>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import AppDialog from '~/components/ui/AppDialog.vue'
import EmptyNote from '~/components/ui/EmptyNote.vue'
import SectionHeader from '~/components/ui/SectionHeader.vue'
import { useNextNotes } from '~/composables/useNextNotes'

defineOptions({ name: 'NextNotesDialog' })

const { t, locale } = useI18n()
const notes = useNextNotes(__KANDO_NEXT_BUILD__)
const { state } = notes

const isOpen = computed({
  get: () => state.open,
  set: (open: boolean) => { if (!open) notes.close() },
})

const description = computed(() => {
  const info = state.info
  if (!info) return t('kandoNext.notes.noInfo')
  const built = info.builtAt ? new Date(info.builtAt) : null
  return built && !Number.isNaN(built.getTime())
    ? t('kandoNext.notes.description', { build: info.build, date: new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(built) })
    : t('kandoNext.notes.descriptionNoDate', { build: info.build })
})

const groups = computed(() => [
  { id: 'fresh', heading: t('kandoNext.notes.fresh'), notes: state.fresh },
  { id: 'earlier', heading: t('kandoNext.notes.earlier'), notes: state.earlier },
].filter(group => group.notes.length > 0))
</script>
