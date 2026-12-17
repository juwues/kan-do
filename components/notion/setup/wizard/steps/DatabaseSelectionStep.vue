<!--
@component DatabaseSelectionStep
@kind component
@category input
@description Step for selecting a Notion database during setup
@usage
- `<DatabaseSelectionStep :databases="databases" :selected-database="database" :selected-data-source="dataSource" :loading="loading" :error="error" />`
- Used in the Notion setup wizard
@avoid
- Only a step of the Notion setup wizard, on the setup page and in its dialog
@responsibility
- Displays available Notion databases for selection
- Manages the selected database state
- Communicates selection changes to parent component
- While the databases load, the loading line keeps the select's height (`--field-h`), so the step does not grow in one frame when the select replaces it (#1216)
- Choreography (#1218): the error alert and the empty text are not `--field-h` high, so when the load ends in one of them the schema note changes its place. It glides there (a FLIP of the note: `translateY` from where it was drawn to 0, `MOTION.slowMs` with `MOTION.emphasized`), the duration and curve of the setup pane's own height motion (`usePaneHeight`), so the note keeps its distance to the pane's bottom edge instead of jumping in one frame. When the note moves down, the new state (`data-testid="notion-database-state"`) is revealed top to bottom with it (`clip-path`, same timing), so the note never slides over the alert's text. A change that starts during a glide continues from where the note is drawn; nothing glides under reduced motion or when the place does not change (loading to select)
- Under the selection it says that Kan-do expects an existing task database and shows the minimum schema as two badge lines (Nötig, Optional) plus the hint that Notion's field names may differ (#441); shown in the setup page and in the dialog alike, it does not depend on the load state
-->
<template>
  <div class="space-y-4">
    <!-- Database Selection Step -->
    <UFormField :label="t('notion.database.selectLabel')">
      <!-- The state of the field (select, loading, error, empty): one box, so its reveal can be clipped while the note below glides (#1218) -->
      <div ref="stateRef" data-testid="notion-database-state">
        <!-- Show databases if available -->
        <div v-if="formattedDatabases.length > 0">
          <USelect
            :key="databasesUpdatedKey"
            v-model="selectedDatabaseId"
            :items="formattedDatabases"
            option-attribute="label"
            value-attribute="value"
            :placeholder="t('notion.database.selectPlaceholder')"
            class="w-full"
          />
        </div>
      
        <!-- Show loading state -->
        <LoadingLine v-else-if="loading" class="min-h-(--field-h)">{{ t('notion.database.loading') }}</LoadingLine>
      
        <!-- Show error state -->
        <UAlert v-else-if="error" color="error" variant="flat" icon="i-lucide-circle-alert" :title="error" :description="t('notion.database.errorHint')" />
      
        <!-- Show empty state -->
        <div v-else class="text-toned">
          <p class="text-body">{{ t('notion.database.empty') }}</p>
          <p class="mt-1 text-xs text-toned">{{ t('notion.database.emptyHint') }}</p>
        </div>
      </div>
    </UFormField>

    <div ref="noteRef" class="flex flex-col gap-3" data-testid="notion-schema-note">
      <p class="text-sm text-muted">{{ t('notion.database.note.description') }}</p>
      <div class="flex flex-col gap-1.5">
        <span class="text-xs text-muted">{{ t('notion.database.note.required') }}</span>
        <SetupFactList :label="t('notion.database.note.required')" :items="requiredFields" />
      </div>
      <div class="flex flex-col gap-1.5">
        <span class="text-xs text-muted">{{ t('notion.database.note.optional') }}</span>
        <SetupFactList :label="t('notion.database.note.optional')" :items="optionalFields" />
      </div>
      <p class="flex items-start gap-2 text-xs text-muted">
        <UIcon name="i-lucide-info" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{{ t('notion.database.note.hint') }}</span>
      </p>
    </div>

    <UFormField
      v-if="showDataSourceSelection && selectedDatabaseDataSources.length > 0"
      :label="t('notion.database.dataSourceLabel')"
      :description="t('notion.database.dataSourceDescription')"
    >
      <USelect
        :key="dataSourcesUpdatedKey"
        v-model="selectedDataSourceId"
        :items="formattedDataSources"
        option-attribute="label"
        value-attribute="value"
        :placeholder="t('notion.database.dataSourcePlaceholder')"
        class="w-full"
      />
    </UFormField>

    <div
      v-else-if="showDataSourceSelection && selectedDatabaseId"
      class="rounded border border-dashed border-accented p-3 text-sm text-toned"
    >
      {{ t('notion.database.noDataSourcesSelectable') }}
    </div>

    <div
      v-else-if="!showDataSourceSelection && selectedDatabaseId && selectedDatabaseDataSources.length === 0"
      class="rounded border border-dashed border-accented p-3 text-sm text-toned"
    >
      {{ t('notion.database.noDataSources') }}
    </div>
    <p
      v-else-if="!showDataSourceSelection && selectedDatabaseId && selectedDatabaseDataSources.length > 1"
      class="text-xs text-toned"
    >
      {{ t('notion.database.allDataSourcesUsed') }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, computed, nextTick, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import type { NotionDatabaseSummary } from "~/types/notion";
import { useFeatureFlags } from "~/utils/featureFlags";
import LoadingLine from '~/components/ui/LoadingLine.vue';
import SetupFactList from '~/components/setup/SetupFactList.vue';
import { MOTION } from '~/lib/motionTokens';

defineOptions({ name: 'NotionDatabaseSelectionStep' });

/**
 * Props
 * @prop {NotionDatabaseSummary[]} databases List of available Notion databases with data sources
 * @prop {string} selectedDatabase Currently selected database ID
 * @prop {string} selectedDataSource Currently selected data source ID
 * @prop {boolean=} loading Whether databases are currently being loaded
 * @prop {string=} error Error message if database loading failed
 */
const props = defineProps<{
  /** List of available Notion databases with their data sources */
  databases: NotionDatabaseSummary[];
  /** Currently selected database ID */
  selectedDatabase: string;
  /** Currently selected data source ID */
  selectedDataSource: string;
  /** Whether databases are currently being loaded */
  loading?: boolean;
  /** Error message if database loading failed */
  error?: string;
}>();

const emit = defineEmits<{
  (e: "update:selectedDatabase" | "update:selectedDataSource", value: string): void;
}>();

const { t } = useI18n();
/** The minimum schema (#441): what a task database needs, and what Kan-do can use besides */
const requiredFields = computed(() => [
  { label: t('notion.database.note.title'), icon: 'i-lucide-type' },
  { label: t('notion.database.note.status'), icon: 'i-lucide-contrast' },
]);
const optionalFields = computed(() => [
  { label: t('notion.database.note.dueDate'), icon: 'i-lucide-calendar' },
  { label: t('notion.database.note.priority'), icon: 'i-lucide-flag' },
  { label: t('notion.database.note.timeBox'), icon: 'i-lucide-hourglass' },
  { label: t('notion.database.note.timeSpent'), icon: 'i-lucide-timer' },
]);
const featureFlags = useFeatureFlags();

const showDataSourceSelection = computed(() => featureFlags.notionDataSourceSelection);

/**
 * Two-way binding for the selected database
 * Updates parent component when selection changes
 */
const selectedDatabaseId = ref(props.selectedDatabase);
const selectedDataSourceId = ref(props.selectedDataSource);

watch(() => props.selectedDatabase, (newVal) => {
  // Keep local selection in sync if parent changes
  selectedDatabaseId.value = newVal;
});

watch(() => props.selectedDataSource, (newVal) => {
  selectedDataSourceId.value = newVal;
});

// 2. Transform databases to use 'label' and 'value'
const formattedDatabases = computed(() => {
  return props.databases.map(db => ({
    label: db.title,
    value: db.id
  }));
});

const selectedDatabaseDataSources = computed(() => {
  const db = props.databases.find(db => db.id === selectedDatabaseId.value);
  return db?.dataSources ?? [];
});

const formattedDataSources = computed(() => selectedDatabaseDataSources.value.map((ds) => ({
  label: ds.name ?? t('notion.database.unnamedDataSource'),
  value: ds.id,
})));

const noteRef = ref<HTMLElement | null>(null);
const stateRef = ref<HTMLElement | null>(null);
let glides: Animation[] = [];

function endGlides(): void {
  for (const glide of glides) glide.cancel();
  glides = [];
}

// The state of the field (loading, error, empty, select) decides its height; the note below follows it as a guided motion (#1218).
// A FLIP of the note: where it is drawn before the state renders (a running glide included) against where it lies after.
// When it moves down, the new state is revealed top to bottom with it (`clip-path`), so the note never slides over the alert's text.
watch([() => props.loading, () => props.error, () => props.databases.length], async () => {
  const note = noteRef.value;
  if (!import.meta.client || !note) return;
  const from = note.getBoundingClientRect().top; // `flush: 'pre'`: the DOM still shows the old state
  endGlides();
  await nextTick();
  const delta = from - note.getBoundingClientRect().top;
  if (!note.isConnected || Math.abs(delta) < 0.5 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const timing = { duration: MOTION.slowMs, easing: MOTION.emphasized };
  glides.push(note.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], timing));
  if (delta < 0 && stateRef.value) {
    glides.push(stateRef.value.animate([{ clipPath: `inset(0 0 ${-delta}px 0)` }, { clipPath: 'inset(0 0 0 0)' }], timing));
  }
});

onBeforeUnmount(endGlides);

const databasesUpdatedKey = ref(0);
const dataSourcesUpdatedKey = ref(0);

watch(() => props.databases, (newDatabases, oldDatabases) => {
  if (import.meta.dev) {
    console.log(
      'DatabaseSelectionStep props.databases watcher. New raw:',
      newDatabases ? JSON.stringify(newDatabases) : 'undefined',
      'Old raw:',
      oldDatabases ? JSON.stringify(oldDatabases) : 'undefined'
    );
  }
  if (newDatabases && newDatabases.length > 0) {
    if (!oldDatabases || oldDatabases.length === 0 || JSON.stringify(newDatabases) !== JSON.stringify(oldDatabases)) {
        databasesUpdatedKey.value++;
        if (import.meta.dev) {
          console.log(`Databases prop updated. Incrementing key for USelect to: ${databasesUpdatedKey.value}`);
        }
        nextTick(() => {
          if (import.meta.dev) {
            console.log('Formatted databases for USelect (nextTick):', JSON.stringify(formattedDatabases.value, null, 2));
          }
        });
    }
  }
  // if select input had no selection yet, pre-select first database (if available)
  if (!selectedDatabaseId.value && Array.isArray(newDatabases) && newDatabases.length > 0) {
    selectedDatabaseId.value = newDatabases[0]?.id ?? "";
    emit("update:selectedDatabase", selectedDatabaseId.value);
  }
}, { deep: true, immediate: true }); // immediate: true to run on component mount

watch(selectedDatabaseId, (newVal) => {
  emit("update:selectedDatabase", newVal || "");
  const dataSources = selectedDatabaseDataSources.value;
  if (dataSources.length > 0) {
    const nextDataSource = dataSources.find((ds) => ds.id === selectedDataSourceId.value) ?? dataSources[0] ?? null;
    if (nextDataSource && selectedDataSourceId.value !== nextDataSource.id) {
      selectedDataSourceId.value = nextDataSource.id;
    }
  } else {
    selectedDataSourceId.value = "";
  }
  dataSourcesUpdatedKey.value++;
});

watch(selectedDataSourceId, (newVal) => {
  emit("update:selectedDataSource", newVal || "");
});
</script>
