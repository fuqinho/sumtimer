<script setup lang="ts">
import { computed, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { colors } from 'quasar';
import { Timestamp } from 'firebase/firestore';
import type { RecordChange, RecordDoc } from '@/types/documents';
import { useUtil } from '@/composables/util';
import { useCacheStore } from '@/stores/cache-store';
import { useRecordStore } from '@/stores/record-store';
import TimeSectionInput from '@/components/TimeSectionInput.vue';
import ActivityPicker from '@/components/ActivityPicker.vue';

// =========================== Properties/Emitters =============================
const props = defineProps<{
  doc: RecordDoc;
}>();

// =========================== Use stores/composables ==========================
const cacheStore = useCacheStore();
const recordStore = useRecordStore();
const { maxDate, minDate, lcl } = useUtil();

// =========================== Refs ============================================
const { idToCategory, idToActivity } = storeToRefs(cacheStore);
const aid = ref(props.doc.data.aid);
const subs = ref([] as { start: Timestamp; end: Timestamp }[]);
if (props.doc.data.subs) {
  for (const sub of props.doc.data.subs) {
    subs.value.push({ start: sub.start, end: sub.end });
  }
} else {
  subs.value.push({ start: props.doc.data.start, end: props.doc.data.end });
}
const memo = ref(props.doc.data.memo);
const editingActivity = ref(false);

// =========================== Computed properties =============================
const activity = computed(() => idToActivity.value[aid.value]);
const category = computed(() => idToCategory.value[activity.value.cid]);
const bgColor = computed(() => colors.lighten(category.value.color, 90));
const hasTimeChange = computed(() => {
  if (props.doc.data.subs) {
    if (props.doc.data.subs.length != subs.value.length) return true;
    for (let i = 0; i < subs.value.length; i++) {
      if (props.doc.data.subs[i].start !== subs.value[i].start) return true;
      if (props.doc.data.subs[i].end !== subs.value[i].end) return true;
    }
  } else {
    if (props.doc.data.start !== subs.value[0].start) return true;
    if (props.doc.data.end !== subs.value[0].end) return true;
  }
  return false;
});
const hasChange = computed(() => {
  if (props.doc.data.aid != aid.value) return true;
  if (props.doc.data.memo != memo.value) return true;
  return hasTimeChange.value;
});

// =========================== Methods =========================================

async function save() {
  const change = {} as RecordChange;

  if (props.doc.data.aid != aid.value) {
    change.aid = aid.value;
  }
  if (props.doc.data.memo != memo.value) {
    change.memo = memo.value;
  }
  // Write the times only when they were edited here. The form holds the
  // times from when it was opened, so writing them back unchanged would undo
  // an update the record got in the meantime.
  if (hasTimeChange.value) {
    let start = subs.value[0].start.toDate();
    let end = subs.value[0].end.toDate();
    let duration = 0;
    for (const sub of subs.value) {
      start = minDate(start, sub.start.toDate());
      end = maxDate(end, sub.end.toDate());
      duration += sub.end.toMillis() - sub.start.toMillis();
    }
    change.start = Timestamp.fromDate(start);
    change.end = Timestamp.fromDate(end);
    change.duration = duration;
    if (props.doc.data.subs) {
      change.subs = subs.value;
    }
  }
  await recordStore.updateRecord(props.doc.id, change);
}

async function deleteRecord() {
  await recordStore.deleteRecord(props.doc.id);
}

function onChangeStart(index: number, time: Date) {
  subs.value[index].start = Timestamp.fromDate(time);
}

function onChangeEnd(index: number, time: Date) {
  subs.value[index].end = Timestamp.fromDate(time);
}

function onSelectActivity(activityId: string) {
  aid.value = activityId;
}

// =========================== Additional setup ================================
</script>

<template>
  <q-card class="root" :style="{ backgroundColor: bgColor }">
    <q-card-section>
      <q-badge :style="{ backgroundColor: category.color }">
        {{ lcl(category.label) }}
      </q-badge>
      <div class="row items-center">
        <div class="activity-label">{{ lcl(activity.label) }}</div>
        <q-btn
          flat
          round
          icon="edit"
          color="grey"
          size="sm"
          @click="editingActivity = true"
        />
      </div>
    </q-card-section>
    <q-separator />
    <q-card-section class="q-pb-sm">
      <div v-for="(sub, i) in subs" :key="i">
        <TimeSectionInput
          :start="sub.start.toDate()"
          :end="sub.end.toDate()"
          @on-change-start="onChangeStart(i, $event)"
          @on-change-end="onChangeEnd(i, $event)"
        />
      </div>
    </q-card-section>
    <q-card-section class="q-pt-none">
      <q-input v-model="memo" :label="$t('memo')" clearable autogrow>
        <template #prepend>
          <q-icon name="notes" size="xs" />
        </template>
      </q-input>
    </q-card-section>
    <q-card-actions>
      <q-btn flat round icon="delete" color="negative" @click="deleteRecord" />
      <q-space />
      <q-btn v-if="hasChange" v-close-popup :label="$t('cancelBtn')" flat />
      <q-btn v-else v-close-popup :label="$t('closeBtn')" flat />
      <q-btn
        v-if="hasChange"
        v-close-popup
        :label="$t('saveBtn')"
        color="primary"
        @click="save"
      />
    </q-card-actions>
  </q-card>

  <q-dialog v-model="editingActivity">
    <ActivityPicker :aid="props.doc.data.aid" @on-select="onSelectActivity" />
  </q-dialog>
</template>

<style scoped>
.root {
  width: 100%;
}
.activity-label {
  font-size: 20px;
}

.edit-act-icon {
  color: #444;
  margin: 0 4px;
}
</style>
