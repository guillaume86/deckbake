<template>
  <pre v-if="error" class="script-output script-output--error">{{ error }}</pre>
  <pre
    v-else
    class="script-output"
    aria-label="script output"
    v-html="rendered"
  ></pre>
</template>

<script setup lang="ts">
import Anser from 'anser';
import { onMounted, ref, watchEffect } from 'vue';

const props = defineProps<{
  src: string;
}>();

const rendered = ref<string>('');
const error = ref<string | null>(null);

async function load(): Promise<void> {
  error.value = null;
  rendered.value = '';
  try {
    const response = await fetch(props.src);
    if (!response.ok) {
      throw new Error(`fetch ${props.src}: ${response.status}`);
    }
    const text = await response.text();
    rendered.value = Anser.ansiToHtml(text, {
      use_classes: false,
      json: false,
      remove_empty: true,
    });
  } catch (e) {
    error.value =
      e instanceof Error ? e.message : 'failed to load script output';
  }
}

onMounted(load);
watchEffect(() => {
  // Re-load if src changes (Slidev hot-reload scenarios).
  void props.src;
  if (props.src) void load();
});
</script>

<style scoped>
.script-output {
  background: #1e1e1e;
  color: #d4d4d4;
  border-radius: 6px;
  padding: 1em 1.25em;
  font-family:
    ui-monospace,
    SFMono-Regular,
    'Cascadia Mono',
    'Source Code Pro',
    Menlo,
    Consolas,
    monospace;
  font-size: 0.85em;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-x: auto;
  margin: 0;
}
.script-output--error {
  background: #4a1a1a;
  color: #ffb3b3;
}
</style>
