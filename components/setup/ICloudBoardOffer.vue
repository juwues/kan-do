<!--
@component ICloudBoardOffer
@kind block
@category action
@description Offers to open the board that another Mac already keeps in iCloud: one button on the welcome page, absent while there is none.
@usage
- `<ICloudBoardOffer v-if="isStore" class="mt-3" />`
- Under the two start buttons of `pages/welcome.vue`, in the Mac App Store build only
@avoid
- Not for moving a board into iCloud: that is the checkbox card of `LocalSetupFlow` and the button of `LocalStorageDetails`
@responsibility
- Looks into the app's own iCloud folder once after mount (`useICloudStart`, ADR 025); renders nothing until a board is found there
- The click takes that board and the app reloads onto it; the button keeps its loading state until then
- A problem (iCloud off, still downloading, failure) is one sentence under the button; nothing changes
-->
<template>
  <div v-if="found" class="flex flex-col gap-2">
    <UButton color="primary" variant="soft" block icon="i-lucide-cloud-download" :loading="busy" data-testid="welcome-icloud" @click="openBoard">
      {{ t('onboarding.page.icloud') }}
    </UButton>
    <p v-if="problem" class="text-sm text-default" role="alert" data-testid="welcome-icloud-problem">{{ problem }}</p>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useICloudStart } from '~/composables/useICloudStart';

defineOptions({ name: 'ICloudBoardOffer' });

const { t } = useI18n();
const { findBoard, startInICloud } = useICloudStart();
const found = ref(false);
const busy = ref(false);
const problem = ref<string | null>(null);

onMounted(async () => { found.value = await findBoard(); });

async function openBoard() {
  busy.value = true;
  problem.value = null;
  const result = await startInICloud();
  if (result === 'reloading') return;
  busy.value = false;
  if (result !== 'ready') problem.value = t(`settings.data.icloud.${result}`);
}
</script>
