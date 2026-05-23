<template>
  <div class="sql-result">
    <pre v-if="data?.query" class="query"><code>{{ data.query }}</code></pre>
    <div v-if="error" class="error">failed to load {{ src }}: {{ error }}</div>
    <div v-else-if="data" class="results">
      <div v-if="data.rows.length === 0" class="empty">(no rows)</div>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th v-for="(c, i) in data.columns" :key="i">{{ c }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in visibleRows" :key="i">
              <td v-for="(cell, j) in row" :key="j">{{ cell }}</td>
            </tr>
          </tbody>
        </table>
        <div v-if="data.rows.length > maxRows" class="truncated">
          showing {{ maxRows }} of {{ data.rows.length }} rows
        </div>
      </div>
    </div>
    <div v-else class="loading">loading…</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';

type SqlResultData = {
  query: string;
  columns: string[];
  rows: string[][];
  ranAt?: string;
  durationMs?: number;
};

const props = withDefaults(
  defineProps<{ src: string; maxRows?: number }>(),
  { maxRows: 20 },
);

const data = ref<SqlResultData | null>(null);
const error = ref<string | null>(null);

const visibleRows = computed(() =>
  data.value ? data.value.rows.slice(0, props.maxRows) : [],
);

onMounted(async () => {
  try {
    const res = await fetch(props.src);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data.value = await res.json();
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : String(e);
  }
});
</script>

<style scoped>
.sql-result {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 14px;
}
.query {
  background: #1e1e1e;
  color: #e6e6e6;
  padding: 10px 14px;
  border-radius: 4px;
  overflow-x: auto;
  font-family: 'Fira Code', 'JetBrains Mono', monospace;
  font-size: 13px;
  margin: 0;
}
.table-wrap {
  overflow: auto;
  max-height: 280px;
  border: 1px solid #444;
  border-radius: 4px;
}
table {
  border-collapse: collapse;
  width: 100%;
  background: #2a2a2a;
  color: #ddd;
}
th, td {
  padding: 6px 12px;
  text-align: left;
  border-bottom: 1px solid #3a3a3a;
  font-variant-numeric: tabular-nums;
}
th {
  background: #333;
  position: sticky;
  top: 0;
  font-weight: 600;
}
tbody tr:hover {
  background: #333;
}
.empty, .truncated, .loading {
  font-size: 12px;
  color: #888;
  font-style: italic;
}
.error {
  color: #ff6b6b;
  font-family: monospace;
  font-size: 12px;
}
</style>
