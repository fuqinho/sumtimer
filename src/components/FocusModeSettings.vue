<script setup lang="ts">
import { useCacheStore } from '@/stores/cache-store';
import { useFocusModeStore } from '@/stores/focus-mode-store';
import { storeToRefs } from 'pinia';
import { ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { useUtil } from '@/composables/util';

const cacheStore = useCacheStore();
const focusModeStore = useFocusModeStore();
const $q = useQuasar();
const { lcl } = useUtil();

const { categories } = storeToRefs(cacheStore);

const hasValidExtension = ref(false);
const enabledModel = ref(false);
const enabledCategories = ref([] as string[]);
const urlBlockListModel = ref('');
const titleBlockListModel = ref('');

async function setExtensionSettings() {
  // Block patterns (URL)
  const urlPatterns = urlBlockListModel.value
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter((v) => !!v);
  urlBlockListModel.value = urlPatterns.join('\n');

  // Block patterns (Page title)
  const titlePatterns = titleBlockListModel.value
    .split(/\r?\n/)
    .map((v) => v.trim())
    .filter((v) => !!v);
  titleBlockListModel.value = titlePatterns.join('\n');

  let success = false;
  try {
    success =
      (await focusModeStore.setUrlBlockPatterns(urlPatterns)) &&
      (await focusModeStore.setTitleBlockPatterns(titlePatterns)) &&
      (await focusModeStore.setFocusCategories(enabledCategories.value));
  } catch (e) {
    console.error('failed to update extension settings.', e);
  }
  if (success) {
    $q.notify({
      type: 'positive',
      message: `Successfully updated extension settings.`,
    });
  } else {
    $q.notify({
      type: 'negative',
      message: `Failed to update extension settings.`,
    });
  }
}

async function fillExtensionSetting() {
  const urlPatterns = await focusModeStore.getUrlBlockPatterns();
  urlBlockListModel.value = urlPatterns.join('\n');
  const titlePatterns = await focusModeStore.getTitleBlockPatterns();
  titleBlockListModel.value = titlePatterns.join('\n');
  enabledCategories.value = await focusModeStore.getFocusCategories();
}

async function onEnabledChanged(newEnabled: boolean, oldEnabled: boolean) {
  console.log('onEnabledChanged from', oldEnabled, 'to', newEnabled);
  if (newEnabled) {
    // Enabled by user interaction.
    let success = false;
    try {
      success =
        (await focusModeStore.setConfiguration()) &&
        (await focusModeStore.signIn()) &&
        (await focusModeStore.setEnabled(true));
    } catch (e) {
      console.error('failed to enable focus mode.', e);
    }
    if (!success) {
      // Show what the extension is actually set to: not enabled.
      enabledModel.value = false;
      $q.notify({ type: 'negative', message: `Failed to enable focus mode.` });
      return;
    }
    fillExtensionSetting();
  } else {
    const extensionEnabled = await focusModeStore.isEnabled();
    if (!extensionEnabled) return;

    // Disabled by user interaction.
    let success = await focusModeStore.setEnabled(false);
    if (!success) {
      console.error('failed to setEnabled(false)');
      return;
    }
    success = await focusModeStore.signOut();
    if (!success) {
      console.error('failed to signOut()');
      return;
    }
  }
}

async function init() {
  hasValidExtension.value = await focusModeStore.hasValidExtension();
  console.log('hasValidExtension: ', hasValidExtension.value);
  if (hasValidExtension.value) {
    enabledModel.value = await focusModeStore.isEnabled();
    if (enabledModel.value) {
      // Focus mode is already enabled. Just fill the extension settings.
      fillExtensionSetting();
    }
    watch(enabledModel, onEnabledChanged);
  }
}

init();
</script>

<template>
  <q-list>
    <q-item>
      <q-item-section>
        <q-item-label>{{ $t('stFocusMode') }}</q-item-label>
        <q-item-label caption>
          <a
            href="https://chrome.google.com/webstore/detail/sumtimer/afhbmihnjjhhhancocblkbmknbgajbdl"
            >Chrome extension</a
          >
          {{ $t('stIsRequired') }}</q-item-label
        >
      </q-item-section>
      <q-item-section avatar>
        <q-toggle
          v-model="enabledModel"
          :disable="!hasValidExtension"
          color="blue"
        ></q-toggle>
      </q-item-section>
    </q-item>
    <q-item v-if="enabledModel">
      <q-item-section>
        <q-list>
          <q-item>
            <div class="q-gutter-sm">
              <div
                v-for="cat in categories"
                :key="cat.id"
                class="cat-boxes shadow-1 q-pa-sm"
              >
                <span>
                  <q-checkbox
                    v-model="enabledCategories"
                    :val="cat.id"
                    size="xs"
                  />
                </span>
                <span>{{ lcl(cat.data.label) }}</span>
              </div>
            </div>
          </q-item>
          <q-item>
            <q-item-section>
              <q-input
                v-model="urlBlockListModel"
                type="textarea"
                filled
                :label="$t('stBlockListUrl')"
                cledarable
              />
            </q-item-section>
          </q-item>
          <q-item>
            <q-item-section>
              <q-input
                v-model="titleBlockListModel"
                type="textarea"
                filled
                :label="$t('stBlockListPageTitle')"
                cledarable
              />
            </q-item-section>
          </q-item>

          <q-item>
            <q-btn color="primary" @click="setExtensionSettings">
              {{ $t('stUpdateExtensionSettings') }}
            </q-btn>
          </q-item>
        </q-list>
      </q-item-section>
    </q-item>
  </q-list>
  <q-separator />
</template>

<style scoped>
.cat-boxes {
  display: inline-flex;
  align-items: center;
}
</style>
