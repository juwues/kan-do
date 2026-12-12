<!--
@component CommandPalette
@kind component
@category navigation
@description The Cmd/Ctrl+K command palette: app-wide commands in grouped lists, plus actions for the card that held keyboard focus when it opened.
@usage
- `<CommandPalette />`
- Mounted once in `app.vue` while the app bar shows (not on `/welcome`)
- Opened with Cmd/Ctrl+K or the ⋯ panel's "Befehle"; the keyboard opens it at any width
@avoid
- Not for pointer navigation (AppNav, MorePanel): on a phone there is no tap entry, MorePanel hides "Befehle" there
@responsibility
- Toasts (#991): a `ToastLayer` inside the modal content takes the app's toaster while the palette is open
- Render UCommandPalette inside UModal; Esc closes and focus returns to the card
- Keyboard stays live after a click (#1040): a click on a row that swaps the list (children, back arrow) removes the focused node, so focus is put back on the search input and Enter runs the highlighted row
- A row with `children` opens them in place (Kan-do Next's scenario confirm, #1036): the back arrow and Backspace return
- Show the shortcut hints of the commands (`kbds`) and the palette's own keys in the footer
- The "focus a task with Tab" hint only on the board, the one place a card can have focus
- One height (#601): the panel is `h-144` (capped by the window) with and without a result, so typing never resizes it; the list scrolls and the empty line shows inside it
- Empty and loading states; screen-reader result status via role="status"
- The heading of the card's move group names the card ("Verschieben: {title}"), so it is `data-private` and masked in a feedback screenshot (#254); the app groups' headings are not
- The row that would navigate to the page the user is already on is left out (`buildCommandGroups`, `currentPath`)
- Rows keep the 44 px touch floor below `md`, also in a narrow window and for a later phone entry
-->
<template>
  <UModal
    v-model:open="isOpen"
    :title="t('commandPalette.title')"
    :description="t('commandPalette.description')"
    :ui="modalUi"
    @after:leave="restoreFocus"
  >
    <template #content>
      <!-- Toasts render inside the open palette (#991); first, so the palette stays the last child of the content's divide-y -->
      <ToastLayer :open="isOpen" />
      <UCommandPalette
        :groups="groups"
        :loading="tasksStore.isLoading"
        :placeholder="t('commandPalette.placeholder')"
        :fuse="fuseOptions"
        class="h-144 max-h-[calc(100dvh-6rem)]"
        @update:open="isOpen = $event"
        @click="keepFocusInSearch"
      >
        <template #empty="{ searchTerm }">
          <EmptyNote role="status" class="px-4 py-6">
            {{ t('commandPalette.empty', { term: searchTerm }) }}
          </EmptyNote>
        </template>
        <!-- The card group's heading names the card ("Verschieben: {title}"): task text, masked in a feedback screenshot (#254). The app groups' headings are app copy. -->
        <template #group-label="{ group, label }">
          <span :data-private="group.id === 'card-move' ? '' : undefined">{{ label }}</span>
        </template>
        <template #footer>
          <p v-if="onBoard && !hasCard" class="px-3 pt-2 text-xs text-muted">
            {{ t('commandPalette.noCardHint') }}
          </p>
          <div class="flex items-center gap-4 px-3 py-2 text-xs text-muted">
            <span class="inline-flex items-center gap-1">
              <UKbd value="arrowup" /><UKbd value="arrowdown" />
              {{ t('commandPalette.hintNavigate') }}
            </span>
            <span class="inline-flex items-center gap-1">
              <UKbd value="enter" />
              {{ t('commandPalette.hintRun') }}
            </span>
            <span class="inline-flex items-center gap-1">
              <UKbd value="escape" />
              {{ t('commandPalette.hintClose') }}
            </span>
          </div>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyNote from '~/components/ui/EmptyNote.vue'
import ToastLayer from '~/components/ui/ToastLayer.vue'
import { useTasksStore } from '~/store/tasks'
import { useCommandPalette } from '~/composables/useCommandPalette'
import { useAppNav } from '~/composables/useAppNav'

defineOptions({ name: 'CommandPalette' })

const { t } = useI18n()
const tasksStore = useTasksStore()

const { onBoard } = useAppNav()
const { isOpen, groups, hasCard, restoreFocus } = useCommandPalette()

/**
 * Opening a row's children (or the back arrow) by mouse drops the clicked node, so focus falls to the modal and the
 * palette's Enter/arrow keys never fire (#1040). Hand focus back to the search input unless it stays inside the list.
 */
async function keepFocusInSearch(event: MouseEvent) {
  const root = event.currentTarget as HTMLElement | null
  await nextTick()
  if (!root?.isConnected || root.contains(document.activeElement)) return
  root.querySelector<HTMLInputElement>('input')?.focus()
}

// Cmd/Ctrl+K is registered in app.vue: this component loads on first open (#288).

// Placement only: the palette's look (Variant B "Quiet Desk": group headings, rows, highlight) is the `commandPalette` theme in app.config.ts.
const modalUi = {
  // A click on the scrim in the desktop bar row must dismiss it, not start a window drag (#432, lib/windowDrag.ts)
  overlay: 'window-drag-exempt',
  // From sm up it hangs 80 px below the top (`bottom-auto` ends the centring of the modal theme); no translate, so a toast
  // inside it stays placed against the window (#991, app.config.ts modal)
  content: 'sm:top-20 sm:bottom-auto sm:max-w-xl overflow-hidden',
}
// Replaces Nuxt UI's defaults wholesale, so repeat them (strict threshold keeps "erledigt" off the Wartet row).
const fuseOptions = {
  fuseOptions: { ignoreLocation: true, threshold: 0.1, keys: ['label', 'description', 'suffix'] },
  resultLimit: 30,
  matchAllWhenSearchEmpty: true,
}
</script>
