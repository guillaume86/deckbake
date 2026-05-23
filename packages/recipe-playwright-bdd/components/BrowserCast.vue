<template>
  <div class="browser-cast">
    <video
      ref="videoEl"
      controls
      preload="metadata"
      :muted="muted"
      :src="src"
      crossorigin="anonymous"
    >
      <track
        v-if="chapters"
        kind="chapters"
        :src="chapters"
        default
        srclang="en"
      />
    </video>
    <div v-if="cues.length" class="chapter-strip">
      <button
        v-for="(c, i) in cues"
        :key="i"
        :class="{ active: i === activeIndex }"
        @click="seek(c.startTime)"
      >
        <span class="ts">{{ formatTs(c.startTime) }}</span>
        <span class="title">{{ c.text }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';

withDefaults(
  defineProps<{ src: string; chapters?: string; muted?: boolean }>(),
  { muted: true },
);

type Cue = { startTime: number; endTime: number; text: string };

const videoEl = ref<HTMLVideoElement | null>(null);
const cues = ref<Cue[]>([]);
const activeIndex = ref(-1);

function loadCues(track: TextTrack) {
  // 'hidden' loads cues without painting native subtitle UI.
  track.mode = 'hidden';
  if (track.cues && track.cues.length > 0) {
    cues.value = Array.from(track.cues, (c) => ({
      startTime: (c as VTTCue).startTime,
      endTime: (c as VTTCue).endTime,
      text: (c as VTTCue).text,
    }));
  }
}

function onTimeUpdate() {
  const t = videoEl.value?.currentTime ?? 0;
  activeIndex.value = cues.value.findIndex((c) => t >= c.startTime && t < c.endTime);
}

function seek(t: number) {
  if (videoEl.value) videoEl.value.currentTime = t;
}

function formatTs(s: number) {
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60);
  return `${m}:${String(ss).padStart(2, '0')}`;
}

onMounted(() => {
  const v = videoEl.value;
  if (!v) return;
  v.addEventListener('timeupdate', onTimeUpdate);
  v.addEventListener('loadedmetadata', () => {
    const track = v.textTracks[0];
    if (!track) return;
    if (track.cues?.length) loadCues(track);
    else track.addEventListener('load', () => loadCues(track));
  });
});

onBeforeUnmount(() => {
  videoEl.value?.removeEventListener('timeupdate', onTimeUpdate);
});
</script>

<style scoped>
.browser-cast {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  height: 100%;
}
video {
  flex: 1;
  min-height: 0;
  width: 100%;
  object-fit: contain;
  background: #000;
}
.chapter-strip {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.chapter-strip button {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 4px 10px;
  font-size: 13px;
  background: #2a2a2a;
  color: #ddd;
  border: 1px solid #444;
  border-radius: 4px;
  cursor: pointer;
}
.chapter-strip button.active {
  background: #ffa657;
  color: #111;
  border-color: #ffa657;
}
.ts {
  opacity: 0.6;
  font-variant-numeric: tabular-nums;
}
</style>
