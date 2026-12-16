<!--
@component TaskCardContextMenu
@kind component
@category overlay
@description Wraps TaskCard with the context menu for quick task actions: right-click on desktop, a touch tap on the card on phone width and touch-only devices (a reduced menu), and the ContextMenu key or Shift+F10 on the keyboard.
@usage
- `<TaskCardContextMenu :task="task"><TaskCard :task="task" /></TaskCardContextMenu>`
- Wraps the card for the right-click and tap menu in `BoardColumn`
- Around the cards under "Alle Aufgaben" (`BoardNotPlannedItem`), the same menu and tap
@avoid
- Only wraps TaskCard for the right-click and tap menu
- Not for stack headers or other rows
- Not for another row (`UContextMenu`) or a menu behind a button (`UDropdownMenu`)
@responsibility
- Provides context menu with task actions (status, timebox, delete, etc.)
- Tap menu (#1267): a touch or pen tap on the card at phone width or on a device without hover opens the reduced list
  (`useTaskContextMenu.reducedMenuItems`: one move per other column, the planning command, "Details öffnen", Delete) at the
  tap point instead of the sheet; the card asks through the opener it injects (`lib/taskCardMenu.ts`). Right-click, the
  Menu key and Shift+F10 open the full list. It replaces the corner menu button of #296. While the menu is open the card
  keeps its pressed tone (`TASK_CARD_MENU_OPEN_KEY`), so the menu reads as that card's (#1267 design review)
- Placement: at the pointer, flipped and shifted inside the viewport with 8 px to spare (`prioritizePosition`)
- Handles custom timebox modal
- Delegates task operations to composables
- Touch: a press-and-hold opens nothing (it belongs to the drag), nor does a swipe (no click); a drag that starts while the menu is open closes it at once
- Keyboard: focus returns to the card; an item that takes the card out of its list hands focus to the next card, else the one before it, and the last card of "Alle Aufgaben" hands it to "Aufgabe erstellen"
- Opened by the ContextMenu key or Shift+F10 on the focused card (its `.task-wrapper`, or `.not-planned__card` under "Alle Aufgaben", a parent of this component), at the card; the touch `contextmenu` event (Android fires one after a hold) is swallowed
- The synthetic `contextmenu` events of the tap and the key are marked (`markAppContextMenu`), so the installed app's shell (it cancels every contextmenu event, #370) leaves them alone (#1314)
-->
<template>
  <UContextMenu
    v-model:open="isOpen"
    :items="reduced ? reducedMenuItems : menuItems"
    :ui="contextMenuUi"
    size="md"
    :content="menuContent"
    :press-open-delay="NEVER_MS"
  >
    <!--
      Inner wrapper: contextmenu is intercepted on touch (a hold never opens the menu, #296);
      on mouse it bubbles through to UContextMenu as normal.
    -->
    <div
      ref="wrapperEl"
      @pointerdown="handleWrapperPointerDown"
      @contextmenu="handleContextMenu"
    >
      <slot />
    </div>
  </UContextMenu>

  <!-- Custom timebox modal -->
  <AppDialog
    v-model:open="showTimeboxModal"
    :title="t('task.contextMenu.setTimebox')"
    size="sm"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-body text-muted">
          {{ t('task.contextMenu.customPrompt') }}
        </p>
        <div class="flex items-center gap-3">
          <UInput
            v-model="customTimeboxMinutes"
            type="number"
            placeholder="25"
            :min="1"
            :max="480"
            autofocus
            class="w-24"
            @keyup.enter="applyCustomTimebox"
          />
          <span class="text-sm text-muted">{{ t('task.contextMenu.minutesUnit') }}</span>
        </div>
      </div>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="soft"
        @click="() => { showTimeboxModal = false; }"
      >
        {{ t('common.cancel') }}
      </UButton>
      <UButton
        color="primary"
        :disabled="!isValidTimebox"
        @click="applyCustomTimebox"
      >
        {{ t('common.apply') }}
      </UButton>
    </template>
  </AppDialog>
</template>

<script setup lang="ts">
import AppDialog from '~/components/ui/AppDialog.vue';
import { ref, computed, toRef, watch, nextTick, onMounted, onBeforeUnmount, provide, readonly } from "vue";
import { useI18n } from "vue-i18n";
import type { Task } from "~/types/task";
import { useTaskContextMenu } from "~/composables/useTaskContextMenu";
import { TASK_CARD_MENU_KEY, TASK_CARD_MENU_OPEN_KEY, type TaskCardMenuPoint } from "~/lib/taskCardMenu";
import { markAppContextMenu } from "~/lib/nativeContextMenu";
import { useBoardDragState } from "~/composables/useBoardDragState";
import { findCardElement, neighbourCardId } from "~/utils/neighbourCard";
import { focusFirstAvailable } from "~/utils/focusRecovery";

defineOptions({ name: "TaskCardContextMenu" });

const { t } = useI18n();

/**
 * Props for TaskCardContextMenu component.
 */
const props = defineProps<{
  /** The task object to show context menu for */
  task: Task;
}>();

const emit = defineEmits<{
  /** Emitted when task is deleted */
  deleted: [taskId: string];
}>();

// Programmatic open state — shared between desktop (contextmenu event), the tap on the card and the keyboard.
// UContextMenu is driven by this ref via v-model:open.
const isOpen = ref(false);

// Custom timebox modal state
const showTimeboxModal = ref(false);
const customTimeboxMinutes = ref<number | undefined>(undefined);

const isValidTimebox = computed(() => {
  const val = customTimeboxMinutes.value;
  return val !== undefined && val >= 1 && val <= 480;
});

// Context menu setup
const taskRef = toRef(props, "task");
const { menuItems, reducedMenuItems, setTimebox } = useTaskContextMenu(taskRef, {
  onCustomTimebox: () => {
    // Pre-fill with current timebox if exists
    if (props.task.timeBoxSeconds) {
      customTimeboxMinutes.value = Math.round(props.task.timeBoxSeconds / 60);
    } else {
      customTimeboxMinutes.value = undefined;
    }
    showTimeboxModal.value = true;
  },
  onDeleted: (taskId) => {
    emit("deleted", taskId);
  },
});

// ── Touch: the pointer type, so a hold's native contextmenu never opens the menu (#296) ────────────────────────

/**
 * reka's trigger opens a touch or pen press itself after `pressOpenDelay` (700 ms by default), which is the hold-versus-drag
 * conflict of #296: the menu appeared behind the dragged card. A delay no press reaches (the largest timer value; anything
 * above it fires at once) turns it off; the contextmenu event of a mouse is unaffected.
 */
const NEVER_MS = 2 ** 31 - 1;

const lastPointerType = ref<string>("mouse");

/** The tap menu shows the reduced list (#1267); set only by an open, from the event that opens it, so it never flips while the menu is open or closes */
const reduced = ref(false);
/** The synthetic contextmenu events dispatched for a tap on the card (#1267) */
const tapEvents = new WeakSet<Event>();

function handleWrapperPointerDown(event: PointerEvent) {
  lastPointerType.value = event.pointerType;
}

/**
 * Intercepts the native contextmenu event.
 * - Mouse (right-click): let it bubble up to UContextMenu naturally.
 * - Touch / pen: stop propagation: a press-and-hold belongs to the drag (#296), a tap on the card opens the menu (#1267).
 */
function handleContextMenu(event: MouseEvent) {
  // An open menu keeps its list (#1298): only an open picks it, so a contextmenu event while it shows never swaps its items
  if (!isOpen.value) reduced.value = keyboardEvents.has(event) && tapEvents.has(event);
  // our own key or tap event: past the touch guard
  if (keyboardEvents.has(event)) return;
  if (lastPointerType.value !== "mouse") {
    // Android fires one after a hold: reka skips a prevented event, so a hold opens nothing
    event.preventDefault();
    event.stopPropagation();
  }
}

// ── Keyboard: ContextMenu key / Shift+F10 on the focused card (kd#23) ──────────
// The focus holder is the parent `.task-wrapper`, so its keydown never reaches this component's own
// wrapper. reka opens only from a `contextmenu` event with coordinates: dispatch one at the card.

const wrapperEl = ref<HTMLElement | null>(null);
let cardEl: HTMLElement | null = null;
/** The card that opened the menu by key or by tap (#1267); focus goes back to it on close */
let menuOpener: HTMLElement | null = null;
/** Where focus goes when an item took the card out of its list (#1129, #658); resolved at open, while the card is there */
let leaveFocus: Array<() => HTMLElement | null> = [];

/**
 * The cards that take focus when the card leaves its list: under "Alle Aufgaben" the next card as rendered (across its
 * groups), else the one before, else "Aufgabe erstellen" (#658); a board card's next or previous sibling (`neighbourCardId`).
 */
function resolveLeaveFocus(card: HTMLElement): Array<() => HTMLElement | null> {
  const item = card.closest<HTMLElement>("[data-not-planned-id]");
  if (item) {
    const items = Array.from(document.querySelectorAll<HTMLElement>("[data-not-planned-id]"));
    const at = items.indexOf(item);
    const ids = [items[at + 1], items[at - 1]].flatMap((el) => (el?.dataset.notPlannedId ? [el.dataset.notPlannedId] : []));
    return [
      ...ids.map((id) => () => document.querySelector<HTMLElement>(`[data-not-planned-id="${CSS.escape(id)}"] .not-planned__card`)),
      () => document.querySelector<HTMLElement>('[data-testid="not-planned-create"]'),
    ];
  }
  const neighbour = card.dataset.taskId ? neighbourCardId(card.dataset.taskId) : null;
  return neighbour ? [() => findCardElement(neighbour)] : [];
}
/** The synthetic contextmenu events dispatched for a key press (they skip the touch guard) */
const keyboardEvents = new WeakSet<Event>();

function isEditable(el: EventTarget | null) {
  return el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

/** Until this time a native contextmenu is the Menu key's own keyup event (Windows Chromium/WebView2 fires it after keydown) */
let nativeGuardUntil = 0;
function swallowNativeContextmenu(event: MouseEvent) {
  if (Date.now() > nativeGuardUntil || keyboardEvents.has(event)) return;
  event.preventDefault();
  event.stopPropagation();
}

function handleCardKeydown(event: KeyboardEvent) {
  const isMenuKey = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
  if (!isMenuKey || event.repeat || event.defaultPrevented || isEditable(event.target)) return;
  if (!cardEl || dragState.value.isDragging || document.querySelector(".board.dragging, .kando-dnd-dragged")) return;
  // Stops the browser's own contextmenu event, which would open the menu a second time
  event.preventDefault();
  menuOpener = cardEl;
  leaveFocus = resolveLeaveFocus(cardEl);
  nativeGuardUntil = Date.now() + 500;
  const rect = cardEl.getBoundingClientRect();
  const synthetic = markAppContextMenu(new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: rect.left + 24,
    clientY: rect.top + Math.min(rect.height, 48) / 2,
  }));
  keyboardEvents.add(synthetic);
  wrapperEl.value?.dispatchEvent(synthetic);
  // A menu that did not open must not leave a stale origin behind
  setTimeout(() => { if (!isOpen.value) menuOpener = null; }, 500);
}

/**
 * The tap menu's opener (#1267, provided to TaskCard): the same synthetic contextmenu the key path uses, at the tap point,
 * so reka anchors the menu there and flips it inside the viewport; it shows the reduced list, and focus returns to the
 * card on close. Both synthetic events are marked as the app's own (`markAppContextMenu`, #1314): the installed app's shell
 * cancels every other contextmenu event, and reka refuses an event that is cancelled by the time it looks.
 */
function openFromTap(point: TaskCardMenuPoint) {
  if (!cardEl) return;
  menuOpener = cardEl;
  leaveFocus = resolveLeaveFocus(cardEl);
  const synthetic = markAppContextMenu(new MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    clientX: point.x,
    clientY: point.y,
  }));
  keyboardEvents.add(synthetic);
  tapEvents.add(synthetic);
  wrapperEl.value?.dispatchEvent(synthetic);
  setTimeout(() => { if (!isOpen.value) menuOpener = null; }, 500);
}
provide(TASK_CARD_MENU_KEY, openFromTap);
provide(TASK_CARD_MENU_OPEN_KEY, readonly(isOpen));

onMounted(() => {
  cardEl = wrapperEl.value?.closest<HTMLElement>(".task-wrapper, .not-planned__card") ?? null;
  cardEl?.addEventListener("keydown", handleCardKeydown);
  document.addEventListener("contextmenu", swallowNativeContextmenu, true);
});

onBeforeUnmount(() => {
  document.removeEventListener("contextmenu", swallowNativeContextmenu, true);
});

/** Focus lost: on the page itself, or on an element the last render took out of the document */
const focusLost = () => !document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected;

watch(isOpen, async (open) => {
  if (open || !menuOpener) return;
  const card = menuOpener;
  const fallbacks = leaveFocus;
  menuOpener = null;
  leaveFocus = [];
  await nextTick();
  // reka returns focus to its (non-focusable) trigger; an item that navigated away or moved the card keeps its own focus
  if (!focusLost()) return;
  if (card.isConnected) card.focus({ preventScroll: true });
  // The item took the card out of its list (#1129): focus goes on to its neighbour, as the plan arrows did
  else focusFirstAvailable(fallbacks);
});

// An item that takes the card out of its list unmounts this menu with the card before the close above runs (its watcher
// stops with it): the hand-on happens here, once the render that removed the card is done
onBeforeUnmount(() => {
  if (!menuOpener || leaveFocus.length === 0) return;
  const fallbacks = leaveFocus;
  menuOpener = null;
  leaveFocus = [];
  void nextTick(() => {
    if (focusLost()) focusFirstAvailable(fallbacks);
  });
});

// ── A tap that closes the menu does nothing else (#326) ────────────────────────────────────────────────────────
// reka dismisses a touch on the click that ends it, and the page is released before that click lands, so it reaches
// whatever is under the finger (a card: its sheet opens). While the menu is open, a touch that starts outside it
// arms a one-shot capture guard that swallows that click and closes the menu itself. A touch that becomes a scroll
// or swipe ends in pointercancel (no click) and disarms it; the guard waits for the release however long the hold.

/** Time from the release to the click it produces: far above the real gap, short enough that a later tap is never eaten */
const CLICK_AFTER_RELEASE_MS = 400;

function isInsideMenu(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('[role="menu"]');
}

let removeTapGuard: (() => void) | null = null;

function armTapGuardOnOutsideTouch(event: PointerEvent) {
  if (event.pointerType === "mouse" || isInsideMenu(event.target)) return;
  removeTapGuard?.();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const swallow = (click: Event) => {
    click.stopPropagation();
    click.preventDefault();
    disarm();
    // the guard keeps the click from reka, which dismisses on it: close the menu here
    isOpen.value = false;
  };
  const onRelease = () => {
    document.removeEventListener("pointerup", onRelease, true);
    timer = setTimeout(disarm, CLICK_AFTER_RELEASE_MS);
  };
  function disarm() {
    clearTimeout(timer);
    document.removeEventListener("click", swallow, true);
    document.removeEventListener("pointerup", onRelease, true);
    document.removeEventListener("pointercancel", disarm, true);
    removeTapGuard = null;
  }
  document.addEventListener("click", swallow, true);
  document.addEventListener("pointerup", onRelease, true);
  document.addEventListener("pointercancel", disarm, true);
  removeTapGuard = disarm;
}

watch(isOpen, (open) => {
  if (open) document.addEventListener("pointerdown", armTapGuardOnOutsideTouch, true);
  else document.removeEventListener("pointerdown", armTapGuardOnOutsideTouch, true);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", armTapGuardOnOutsideTouch, true);
  removeTapGuard?.();
});

// ── Close menu when a drag starts ─────────────────────────────────────────────
// A watcher on dragState covers a drag that begins while the menu is open (keyboard drag, a mouse drag after
// a right-click); a touch hold no longer opens a menu, so there is no hold-then-drag path (#296).

const { dragState } = useBoardDragState();

watch(
  () => dragState.value.isDragging,
  (dragging) => {
    if (dragging) isOpen.value = false;
  },
  { flush: 'sync' },
);

onBeforeUnmount(() => {
  cardEl?.removeEventListener("keydown", handleCardKeydown);
});

// ── Timebox helpers ───────────────────────────────────────────────────────────

/**
 * Applies custom timebox from modal input
 */
const applyCustomTimebox = () => {
  if (isValidTimebox.value && customTimeboxMinutes.value) {
    setTimebox(customTimeboxMinutes.value * 60);
    showTimeboxModal.value = false;
    customTimeboxMinutes.value = undefined;
  }
};

/**
 * Placement: flip first, then shift along the edge too (`prioritizePosition`), so a menu opened at a tap in the middle of a
 * phone screen moves inside the viewport instead of running off its side (#1267; reka shifts only vertically otherwise)
 */
const menuContent = { collisionPadding: 8, prioritizePosition: true };

/**
 * Custom UI overrides for context menu styling
 */
const contextMenuUi = {
  content: "min-w-48",
};
</script>
