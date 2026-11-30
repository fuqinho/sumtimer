<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { copyToClipboard, date, useQuasar } from 'quasar';
import { useI18n } from 'vue-i18n';
import { useUtil } from '@/composables/util';
import { useCacheStore } from '@/stores/cache-store';
import {
  type ImportCounts,
  type ImportPreview,
  type ImportState,
  importStates,
  useImportStore,
} from '@/stores/import-store';

// =========================== Use stores/composables ==========================
const cacheStore = useCacheStore();
const importStore = useImportStore();
const $q = useQuasar();
const { t } = useI18n();
const { lcl } = useUtil();

// =========================== Refs ============================================
const { activities, idToCategory } = storeToRefs(cacheStore);
const { config, endpoint } = storeToRefs(importStore);
const busy = ref(false);
const counts = ref(null as ImportCounts | null);
const lastReceived = ref(null as Date | null);
const preview = ref(null as ImportPreview | null);
// The token is known only right after it was issued.
const issuedToken = ref('');
const showingToken = ref(false);
const confirmingPurge = ref(false);

// =========================== Computed properties =============================
const activityOptions = computed(() =>
  activities.value
    .map((a) => ({
      value: a.id,
      label:
        lcl(idToCategory.value[a.data.cid]?.label || '') +
        ' / ' +
        lcl(a.data.label),
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
);
const canEnable = computed(
  () => !!config.value?.sleepAid && !!config.value?.exerciseDefaultAid
);
const enabled = computed(() => !!config.value?.enabled);
// The types of exercise that have an activity of their own, and the ones the
// last preview saw.
const exerciseTypes = computed(() => {
  const types = new Set([
    ...Object.keys(config.value?.exerciseAids || {}),
    ...Object.keys(preview.value?.exerciseTypes || {}),
  ]);
  return [...types].sort();
});
const stateLabels: { [state in ImportState]: string } = {
  imported: 'imStateImported',
  pending: 'imStatePending',
  skipped_overlap: 'imStateSkippedOverlap',
  skipped_unmapped: 'imStateSkippedUnmapped',
  rejected: 'imStateRejected',
};
const shownCounts = computed(() =>
  importStates
    .map((state) => ({
      state,
      label: stateLabels[state],
      count: counts.value?.[state] || 0,
    }))
    .filter((c) => c.count > 0)
);
const waiting = computed(
  () =>
    (counts.value?.pending || 0) +
    (counts.value?.skipped_overlap || 0) +
    (counts.value?.skipped_unmapped || 0)
);
const tokenIssued = computed(() => {
  const at = config.value?.tokenIssuedAt;
  return at ? dateStr(at.toDate()) : '';
});
const previewRows = computed(() => {
  if (!preview.value) return [];
  const row = (label: string, c: ImportCounts) => ({
    label,
    imported: c.imported || 0,
    skipped: c.skipped_overlap || 0,
    unmapped: c.skipped_unmapped || 0,
  });
  return [
    row('imSleep', preview.value.counts.sleep),
    row('imExercise', preview.value.counts.exercise),
  ].filter((r) => r.imported + r.skipped + r.unmapped > 0);
});

// =========================== Methods =========================================
function dateStr(time: Date) {
  return date.formatDate(time, 'YYYY/MM/DD HH:mm');
}

// Runs an operation that takes a while, one at a time.
async function run<T>(operation: () => Promise<T>): Promise<T | undefined> {
  if (busy.value) return undefined;
  busy.value = true;
  try {
    return await operation();
  } catch (e) {
    console.error('An operation on the import failed.', e);
    $q.notify({ type: 'negative', message: t('imFailed') });
    return undefined;
  } finally {
    busy.value = false;
  }
}

async function refresh() {
  [counts.value, lastReceived.value] = await Promise.all([
    importStore.loadCounts(),
    importStore.loadLastReceived(),
  ]);
  // A preview that is shown tells about what has changed now.
  if (preview.value) preview.value = await importStore.preview();
}

async function importWaiting() {
  const result = await importStore.apply();
  $q.notify({
    type: 'positive',
    message: t('imApplied', {
      imported: result.imported || 0,
      skipped: (result.skipped_overlap || 0) + (result.skipped_unmapped || 0),
    }),
  });
  await refresh();
}

function setEnabled(value: boolean) {
  run(async () => {
    await importStore.saveConfig({ enabled: value });
    // What was received while the import was disabled is imported now.
    if (value) await importWaiting();
  });
}

function showPreview() {
  run(async () => {
    preview.value = await importStore.preview();
  });
}

function apply() {
  run(importWaiting);
}

function purge() {
  run(async () => {
    const result = await importStore.purge();
    $q.notify({ type: 'positive', message: t('imPurged', result) });
    await refresh();
  });
}

function issueToken() {
  run(async () => {
    issuedToken.value = await importStore.issueToken();
    showingToken.value = true;
  });
}

function revokeToken() {
  run(() => importStore.revokeToken());
}

async function copy(text: string) {
  await copyToClipboard(text);
  $q.notify({ type: 'positive', message: t('imCopied') });
}

function onCloseToken() {
  issuedToken.value = '';
}

// =========================== Additional setup ================================
// The settings are loaded once the user is known.
watch(
  config,
  (now, before) => {
    if (now && !before) run(refresh);
  },
  { immediate: true }
);
</script>

<template>
  <q-list v-if="config" class="import-settings">
    <q-item-label header>{{ $t('imTitle') }}</q-item-label>
    <q-item>
      <q-item-section>
        <q-item-label caption>{{ $t('imDesc') }}</q-item-label>
      </q-item-section>
    </q-item>

    <q-item>
      <q-item-section>
        <q-item-label>{{ $t('imSleepActivity') }}</q-item-label>
      </q-item-section>
      <q-item-section side>
        <q-select
          class="activity-select import-sleep"
          :model-value="config.sleepAid || null"
          :options="activityOptions"
          emit-value
          map-options
          dense
          options-dense
          @update:model-value="
            (aid: string) => importStore.saveConfig({ sleepAid: aid })
          "
        />
      </q-item-section>
    </q-item>
    <q-item>
      <q-item-section>
        <q-item-label>{{ $t('imExerciseActivity') }}</q-item-label>
      </q-item-section>
      <q-item-section side>
        <q-select
          class="activity-select import-exercise"
          :model-value="config.exerciseDefaultAid || null"
          :options="activityOptions"
          emit-value
          map-options
          dense
          options-dense
          @update:model-value="
            (aid: string) => importStore.saveConfig({ exerciseDefaultAid: aid })
          "
        />
      </q-item-section>
    </q-item>
    <q-item>
      <q-item-section>
        <q-item-label>{{ $t('imExerciseTypes') }}</q-item-label>
        <q-item-label v-if="exerciseTypes.length === 0" caption>
          {{ $t('imExerciseTypesHint') }}
        </q-item-label>
      </q-item-section>
    </q-item>
    <q-item v-for="type in exerciseTypes" :key="type" dense>
      <q-item-section class="q-pl-md">
        <q-item-label>
          {{ type }}
          <span v-if="preview?.exerciseTypes[type]" class="text-grey">
            ({{ preview.exerciseTypes[type] }})
          </span>
        </q-item-label>
      </q-item-section>
      <q-item-section side>
        <q-select
          class="activity-select"
          :model-value="config.exerciseAids?.[type] || null"
          :options="activityOptions"
          :label="
            config.exerciseAids?.[type] ? undefined : $t('imSameAsExercise')
          "
          emit-value
          map-options
          clearable
          dense
          options-dense
          @update:model-value="
            (aid: string | null) => importStore.setExerciseAid(type, aid)
          "
        />
      </q-item-section>
    </q-item>

    <q-item>
      <q-item-section>
        <q-item-label>{{ $t('imToken') }}</q-item-label>
        <q-item-label caption>
          {{
            tokenIssued
              ? $t('imTokenIssued', { date: tokenIssued })
              : $t('imTokenNone')
          }}
        </q-item-label>
      </q-item-section>
      <q-item-section side>
        <div class="q-gutter-sm">
          <q-btn
            v-if="tokenIssued"
            flat
            color="primary"
            :label="$t('imRevokeToken')"
            :disable="busy"
            @click="revokeToken"
          />
          <q-btn
            color="primary"
            :label="tokenIssued ? $t('imReissueToken') : $t('imIssueToken')"
            :disable="busy"
            @click="issueToken"
          />
        </div>
      </q-item-section>
    </q-item>

    <q-item>
      <q-item-section>
        <q-item-label>{{ $t('imEnable') }}</q-item-label>
        <q-item-label v-if="!canEnable" caption>
          {{ $t('imEnableHint') }}
        </q-item-label>
      </q-item-section>
      <q-item-section avatar>
        <q-toggle
          class="import-enable"
          :model-value="enabled"
          :disable="busy || (!enabled && !canEnable)"
          color="blue"
          @update:model-value="setEnabled"
        />
      </q-item-section>
    </q-item>

    <q-item>
      <q-item-section>
        <q-item-label>{{ $t('imStatus') }}</q-item-label>
        <q-item-label caption class="import-status">
          <template v-if="shownCounts.length > 0">
            <span v-for="c in shownCounts" :key="c.state" class="q-mr-md">
              {{ $t(c.label) }}: {{ c.count }}
            </span>
          </template>
          <template v-else-if="counts">{{ $t('imNothingReceived') }}</template>
        </q-item-label>
        <q-item-label v-if="lastReceived" caption>
          {{ $t('imLastReceived', { date: dateStr(lastReceived) }) }}
        </q-item-label>
      </q-item-section>
    </q-item>

    <q-item v-if="preview" class="import-preview">
      <q-item-section>
        <q-item-label>{{ $t('imPreviewTitle') }}</q-item-label>
        <q-item-label v-if="previewRows.length === 0" caption>
          {{ $t('imPreviewNone') }}
        </q-item-label>
        <template v-else>
          <q-item-label
            v-if="preview.fromMs !== null && preview.toMs !== null"
            caption
          >
            {{ dateStr(new Date(preview.fromMs)) }} -
            {{ dateStr(new Date(preview.toMs)) }}
          </q-item-label>
          <q-item-label v-for="row in previewRows" :key="row.label" caption>
            {{ $t(row.label) }}: {{ $t('imPreviewCounts', row) }}
          </q-item-label>
          <q-item-label
            v-if="preview.coveredElsewhere > 0"
            class="text-orange-9"
          >
            <q-icon name="warning" size="xs" class="q-mr-xs" />
            {{ $t('imCoveredElsewhere', { num: preview.coveredElsewhere }) }}
          </q-item-label>
          <q-item-label
            v-for="(sample, i) in preview.coveredElsewhereSamples.slice(0, 5)"
            :key="i"
            caption
            class="q-pl-md"
          >
            {{ dateStr(new Date(sample.startMs)) }} -
            {{ date.formatDate(new Date(sample.endMs), 'HH:mm') }}
            {{ sample.title || sample.type || $t('imSleep') }}
          </q-item-label>
        </template>
      </q-item-section>
    </q-item>

    <q-item>
      <div class="q-gutter-sm">
        <q-btn
          color="primary"
          :label="$t('imPreview')"
          :loading="busy"
          @click="showPreview"
        />
        <q-btn
          v-if="enabled && waiting > 0"
          color="primary"
          :label="$t('imApply')"
          :disable="busy"
          @click="apply"
        />
        <q-btn
          v-if="counts?.imported"
          flat
          color="negative"
          :label="$t('imPurge')"
          :disable="busy"
          @click="confirmingPurge = true"
        />
      </div>
    </q-item>
  </q-list>

  <q-dialog v-model="showingToken" persistent @hide="onCloseToken">
    <q-card class="token-dialog">
      <q-card-section>
        <div class="text-h6">{{ $t('imTokenDialogTitle') }}</div>
        <div class="text-caption">{{ $t('imTokenDialogDesc') }}</div>
      </q-card-section>
      <q-card-section class="q-gutter-md">
        <q-input
          class="import-endpoint"
          :model-value="endpoint"
          :label="$t('imEndpoint')"
          readonly
          filled
          dense
        >
          <template #append>
            <q-btn
              flat
              round
              dense
              icon="content_copy"
              @click="copy(endpoint)"
            />
          </template>
        </q-input>
        <q-input
          class="import-token"
          :model-value="issuedToken"
          :label="$t('imToken')"
          readonly
          filled
          dense
        >
          <template #append>
            <q-btn
              flat
              round
              dense
              icon="content_copy"
              @click="copy(issuedToken)"
            />
          </template>
        </q-input>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn v-close-popup flat :label="$t('closeBtn')" color="primary" />
      </q-card-actions>
    </q-card>
  </q-dialog>

  <q-dialog v-model="confirmingPurge">
    <q-card>
      <q-card-section class="row items-center no-wrap">
        <q-avatar icon="warning" color="white" text-color="red" />
        <span class="q-ml-sm">{{ $t('imPurgeConfirm') }}</span>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn v-close-popup flat :label="$t('cancelBtn')" color="primary" />
        <q-btn
          v-close-popup
          flat
          :label="$t('imPurge')"
          color="negative"
          @click="purge"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<style scoped>
.activity-select {
  min-width: 220px;
}

.token-dialog {
  width: 560px;
  max-width: 90vw;
}
</style>
