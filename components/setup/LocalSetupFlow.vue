<!--
@component LocalSetupFlow
@kind block
@category input
@description Step 2 of the welcome sheet: says that tasks live on this device by default, offers further apps as choice cards, and starts the board or the Reminders or Notion setup.
@usage
- `<LocalSetupFlow v-model:notion="wantNotion" v-model:reminders="wantReminders" @back="flow = null" @connect-reminders="openReminders" @connect-notion="openNotion" @complete="onLocalDone" />`
- Inside `pages/welcome.vue`
@avoid
- Only the second step of the welcome page
- Not for Notion (`NotionSetupFlow`), Apple Reminders (`RemindersSetupFlow`) or the trial board (`SamplesSetupFlow`)
@responsibility
- Explains that tasks stay on this device, local tasks are always possible and services can be connected now or later in Einstellungen
- Lists Notion, Erinnerungen (Apple Reminders, #552) and Todoist as checkbox cards (`ChoiceCard` with `v-model`, #651): the service icon, the name and a one-line description; Erinnerungen has no official icon in the bundled sets, so a list glyph stands in (known trade-off until an asset exists); Todoist is disabled with "Bald verfügbar" and absent in the Mac App Store build (App Review refuses unfinished features); Erinnerungen is enabled only in the Mac app (`useRemindersSupported`), in the web build it is disabled and its line reads "Nur in der Mac-App"
- Notion is disabled on the public web instance (#742) and its line reads "Nur in der Mac-App"; a Notion tick carried over from before is ignored there
- One primary action whose label follows the checkboxes: none checked empties the task store and emits `complete` ("Zum Board"); Notion only emits `connect-notion` ("Mit Notion einrichten"); Erinnerungen emits `connect-reminders` ("Mit Erinnerungen einrichten", with Notion also "Weiter mit Erinnerungen und Notion": the host runs the Reminders setup first, then Notion); the store is left alone for both
- Mac App Store build only (ADR 025): a second fieldset with one checkbox card "In iCloud speichern"; ticked, the confirm button first moves the data file there (`useICloudStart`), a board already in iCloud wins and reloads the app, and a problem is one sentence under the card
- Back returns to the start view: the shared `BackButton` ("Zurück zur Auswahl")
- Pattern: first-run setup, diverged from the modal wizard; the apps are choice cards, diverged from the circle checkboxes (the UX decision of #607)
-->
<template>
  <section class="flex flex-col gap-4 sm:gap-5" data-testid="local-setup-flow" :aria-label="t('onboarding.flow.local.label')">
    <BackButton :label="t('onboarding.flow.backToChoice')" @click="emit('back')" />
    <div>
      <SectionHeader ref="headingRef" tag="h2" size="display" tabindex="-1" class="text-balance outline-none">
        {{ t('onboarding.flow.local.title') }}
      </SectionHeader>
      <p class="mt-2 text-body text-default">{{ t('onboarding.flow.local.intro') }}</p>
    </div>

    <fieldset class="flex flex-col gap-2" data-testid="local-sources">
      <SectionHeader tag="legend" size="label" class="mb-2">{{ t('onboarding.flow.local.legend') }}</SectionHeader>
      <ChoiceCard v-model="notion" icon="i-kdsource-notion" :disabled="!notionAvailable" data-testid="local-source-notion">
        {{ t('onboarding.flow.local.notion') }}
        <template #hint>{{ notionAvailable ? t('onboarding.flow.local.notionHint') : t('onboarding.flow.local.notionCloudUnavailable') }}</template>
      </ChoiceCard>
      <ChoiceCard v-model="reminders" icon="i-kdsource-reminders" :disabled="!remindersSupported" data-testid="local-source-reminders">
        {{ t('onboarding.flow.local.reminders') }}
        <template #hint>{{ remindersSupported || isDesktop ? t('onboarding.flow.local.remindersHint') : t('onboarding.flow.local.remindersWebOnly') }}</template>
      </ChoiceCard>
      <ChoiceCard v-if="!isStore" :model-value="false" icon="i-kdsource-todoist" disabled data-testid="local-source-todoist">
        {{ t('onboarding.flow.local.todoist') }}
        <template #hint>{{ t('onboarding.flow.local.todoistSoon') }}</template>
      </ChoiceCard>
    </fieldset>

    <!-- Mac App Store build only (ADR 025): where the tasks live is a second question, beside which apps join -->
    <fieldset v-if="isStore" class="flex flex-col gap-2" data-testid="local-icloud">
      <SectionHeader tag="legend" size="label" class="mb-2">{{ t('onboarding.flow.local.icloudLegend') }}</SectionHeader>
      <ChoiceCard v-model="icloud" icon="i-lucide-cloud" data-testid="local-source-icloud">
        {{ t('settings.data.icloud.use') }}
        <template #hint>{{ t('onboarding.flow.local.icloudHint') }}</template>
      </ChoiceCard>
      <p v-if="icloudProblem" class="text-sm text-default" role="alert" data-testid="local-icloud-problem">{{ icloudProblem }}</p>
    </fieldset>

    <UButton color="primary" block aria-live="polite" :loading="busy" data-testid="local-confirm" @click="confirm">
      {{ confirmLabel }}
    </UButton>
  </section>
</template>

<script setup lang="ts">
import SectionHeader from '~/components/ui/SectionHeader.vue'
import { computed, ref, watch } from 'vue';
import { isTauri } from '~/utils/isTauri';
import { isAppStoreApp } from '~/utils/appStore';
import { useICloudStart } from '~/composables/useICloudStart';
import { isNotionAvailable } from '~/utils/publicCloud';
import { useRemindersSupported } from '~/composables/useRemindersSupported';
import BackButton from '~/components/ui/BackButton.vue';
import ChoiceCard from '~/components/ui/ChoiceCard.vue';
import { useI18n } from 'vue-i18n';
import { useTasksStore } from '~/store/tasks';

defineOptions({ name: 'LocalSetupFlow' });

const emit = defineEmits<{ (e: 'back' | 'complete' | 'connect-notion' | 'connect-reminders'): void }>();
/** Whether Notion is ticked: the host keeps it, so Back from the Notion setup finds it set */
const notion = defineModel<boolean>('notion', { default: false });
/** Whether Erinnerungen is ticked (#552); the same keeping rule as Notion */
const reminders = defineModel<boolean>('reminders', { default: false });

/** Whether "In iCloud speichern" is ticked (Mac App Store build, ADR 025); the same keeping rule */
const icloud = defineModel<boolean>('icloud', { default: false });

const { t } = useI18n();
const tasksStore = useTasksStore();
const headingRef = ref<{ $el: HTMLElement } | null>(null);
const remindersSupported = useRemindersSupported();
const isDesktop = isTauri();
/** The public web instance offers no Notion (#742): the card stays, disabled, and nothing can tick it */
const notionAvailable = isNotionAvailable();
const wantsNotion = computed(() => notion.value && notionAvailable);

const confirmLabel = computed(() => {
  if (reminders.value && remindersSupported.value) return t(wantsNotion.value ? 'onboarding.flow.local.confirmRemindersNotion' : 'onboarding.flow.local.confirmReminders');
  return t(wantsNotion.value ? 'onboarding.flow.local.confirmNotion' : 'onboarding.flow.local.confirm');
});

defineExpose({ focusHeading: () => headingRef.value?.$el.focus({ preventScroll: true }) });

const isStore = isAppStoreApp();
const { startInICloud } = useICloudStart();
const busy = ref(false);
const icloudProblem = ref<string | null>(null);
watch(icloud, () => { icloudProblem.value = null; });

async function confirm() {
  if (isStore && icloud.value) {
    busy.value = true;
    icloudProblem.value = null;
    const result = await startInICloud();
    busy.value = false;
    // Another device's board was there: the app reloads onto it
    if (result === 'reloading') return;
    if (result !== 'ready') {
      icloudProblem.value = t(`settings.data.icloud.${result}`);
      return;
    }
  }
  if (reminders.value && remindersSupported.value) return emit('connect-reminders');
  if (wantsNotion.value) return emit('connect-notion');
  tasksStore.setTasks([]);
  emit('complete');
}
</script>
