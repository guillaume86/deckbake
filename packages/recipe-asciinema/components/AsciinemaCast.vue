<template>
  <RenderWhen context="main">
    <div class="asciinema-cast-wrap">
      <div ref="container" class="asciinema-cast"></div>
      <div class="ac-focus-hint" aria-hidden="true">
        Press <kbd>Esc</kbd> or click outside to return to deck controls
      </div>
      <div v-if="chapters && pills && markers.length" class="ac-chapters">
        <button
          v-for="(m, i) in markers"
          :key="i"
          class="ac-chapter"
          :class="{ active: i === activeChapter }"
          type="button"
          @click="jumpToChapter(i)"
        >
          <span class="ac-chapter-n">{{ i + 1 }}</span>
          <span class="ac-chapter-label">{{ m.label || `Chapter ${i + 1}` }}</span>
        </button>
      </div>
    </div>
  </RenderWhen>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as AsciinemaPlayer from 'asciinema-player';
import 'asciinema-player/dist/bundle/asciinema-player.css';
import {
  onSlideEnter,
  onSlideLeave,
  useIsSlideActive,
  useNav,
} from '@slidev/client';
import RenderWhen from '@slidev/client/builtin/RenderWhen.vue';

const props = withDefaults(
  defineProps<{
    src: string;
    cols?: number;
    rows?: number;
    loop?: boolean;
    speed?: number;
    idleTimeLimit?: number;
    theme?: string;
    fit?: 'width' | 'height' | 'both' | 'none' | false;
    autoreset?: 'slide' | 'click' | 'none';
    chapters?: boolean;
    pills?: boolean;
  }>(),
  {
    loop: false,
    speed: 1,
    idleTimeLimit: 1.5,
    theme: 'dracula',
    fit: 'both',
    autoreset: 'slide',
    chapters: false,
    pills: false,
  },
);

interface CastPlayer {
  play(): Promise<void> | void;
  pause(): Promise<void> | void;
  seek(time: number): Promise<void> | void;
  getCurrentTime(): number | Promise<number>;
  dispose?(): void;
}

interface Marker {
  readonly time: number;
  readonly label: string;
}

const container = ref<HTMLElement | null>(null);
let player: CastPlayer | null = null;
const markers = ref<Marker[]>([]);

const { isPrintMode, clicks: navClicks, currentSlideNo, go } = useNav();
const isActive = useIsSlideActive();

// Pill highlight: the marker we're currently parked at. clicks=n means the
// segment ending at markers[n] has played, so highlight n (clamped to last).
const activeChapter = computed(() =>
  Math.min(navClicks.value, Math.max(0, markers.value.length - 1)),
);

// --- deterministic segment playback ----------------------------------------
// Each click maps to a marker index. Entering chapter n plays the segment
// that ENDS at markers[n] (starting from markers[n-1], or 0 for n=0) and
// pauses there. We seek explicitly so the position is authoritative whether
// the player was mid-play, already paused, or racing rapid clicks — the bug
// the old "resume on click" model had.
let pollId = 0;
function stopPoll() {
  if (pollId) {
    cancelAnimationFrame(pollId);
    pollId = 0;
  }
}

function pauseAt(stopTime: number) {
  stopPoll();
  const tick = async () => {
    if (!player) return;
    const t = await player.getCurrentTime();
    if (t >= stopTime - 0.05) {
      player.pause();
      player.seek(stopTime);
      pollId = 0;
      return;
    }
    pollId = requestAnimationFrame(tick);
  };
  pollId = requestAnimationFrame(tick);
}

function goToChapter(n: number) {
  if (!player || !markers.value.length) return;
  const startTime = n <= 0 ? 0 : (markers.value[n - 1]?.time ?? 0);
  player.seek(startTime);
  player.play();
  const stop = markers.value[n]?.time;
  if (stop != null) pauseAt(stop);
  else stopPoll(); // last segment: play through to the end
}

// Pills set the Slidev click index; the watcher drives the player, so
// keyboard and pill navigation share one code path.
function jumpToChapter(i: number) {
  go(currentSlideNo.value, i);
}

watch(
  () => navClicks.value,
  (n) => {
    if (!isActive.value || !props.chapters) return;
    goToChapter(n);
  },
);

async function loadMarkers() {
  try {
    const res = await fetch(props.src);
    const text = await res.text();
    const out: Marker[] = [];
    const lines = text.split('\n');
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]?.trim();
      if (!line) continue;
      const ev = JSON.parse(line) as [number, string, string];
      if (Array.isArray(ev) && ev[1] === 'm') {
        out.push({ time: ev[0], label: ev[2] ?? '' });
      }
    }
    markers.value = out;
  } catch {
    markers.value = [];
  }
}

// --- focus-trap escape --------------------------------------------------
// asciinema-player's terminal (pre.ap-term-text, tabindex=0) grabs focus on
// click and then handles space/arrows itself, swallowing deck navigation.
// Slidev preventDefaults slide clicks, so the native "click elsewhere to
// blur" doesn't fire. We add explicit exits: Escape, or a pointerdown
// anywhere outside this player. Clicks on the player's own controls (inside
// `container`) are left alone so play/pause/scrub keep working.
function focusInPlayer(): boolean {
  const c = container.value;
  return !!c && c.contains(document.activeElement);
}
function blurActive() {
  (document.activeElement as HTMLElement | null)?.blur?.();
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && focusInPlayer()) {
    blurActive();
    e.preventDefault();
    e.stopPropagation();
  }
}
function onPointerDown(e: PointerEvent) {
  const c = container.value;
  if (c && focusInPlayer() && !c.contains(e.target as Node)) blurActive();
}

onMounted(async () => {
  if (!container.value) return;
  player = AsciinemaPlayer.create(props.src, container.value, {
    cols: props.cols,
    rows: props.rows,
    autoPlay: false,
    loop: props.loop,
    speed: props.speed,
    idleTimeLimit: props.idleTimeLimit,
    theme: props.theme,
    fit: props.fit,
  }) as CastPlayer;

  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('pointerdown', onPointerDown, true);

  if (props.chapters) {
    await loadMarkers();
    // Slide may already be active on mount (direct nav / reload) — start the
    // current chapter once markers are known.
    if (isActive.value && !isPrintMode.value) goToChapter(navClicks.value);
  }
});

onSlideEnter(() => {
  if (isPrintMode.value || !player) return;
  if (props.chapters) {
    goToChapter(navClicks.value);
  } else {
    player.seek(0);
    player.play();
  }
});

onSlideLeave(() => {
  if (!player) return;
  stopPoll();
  player.pause();
  if (props.autoreset !== 'none') player.seek(0);
});

onBeforeUnmount(() => {
  stopPoll();
  document.removeEventListener('keydown', onKeydown, true);
  document.removeEventListener('pointerdown', onPointerDown, true);
  player?.dispose?.();
  player = null;
});
</script>

<style>
.asciinema-cast-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
  height: 100%;
}
.asciinema-cast,
.asciinema-cast .ap-wrapper,
.asciinema-cast .ap-player {
  width: 100%;
}
.asciinema-cast {
  flex: 1 1 auto;
  min-height: 0;
  max-height: 360px;
  transition: outline-color 0.12s;
}
/* Focused state: ring around the player + reveal the exit hint. */
.asciinema-cast-wrap:focus-within .asciinema-cast {
  outline: 2px solid var(--ac-focus-ring, #6d8bd0);
  outline-offset: 3px;
  border-radius: 4px;
}
.ac-focus-hint {
  /* visibility (not display) so the line's space is reserved — focusing
     the player must not shift the layout. */
  visibility: hidden;
  flex: 0 0 auto;
  font-size: 0.7em;
  line-height: 1.4;
  opacity: 0.75;
}
.asciinema-cast-wrap:focus-within .ac-focus-hint {
  visibility: visible;
}
.ac-focus-hint kbd {
  font-family: inherit;
  font-size: 0.92em;
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: 3px;
  opacity: 0.8;
}
.ac-chapters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  flex: 0 0 auto;
}
.ac-chapter {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  font-size: 0.72em;
  line-height: 1.4;
  border: 1px solid var(--ac-chapter-border, #3a3f4b);
  border-radius: 999px;
  background: var(--ac-chapter-bg, #21252e);
  color: var(--ac-chapter-fg, #c5ccd6);
  cursor: pointer;
  transition: background 0.12s, border-color 0.12s, color 0.12s;
}
.ac-chapter:hover {
  border-color: #6b7280;
}
.ac-chapter.active {
  background: var(--ac-chapter-active-bg, #6d8bd0);
  border-color: var(--ac-chapter-active-bg, #6d8bd0);
  color: #0b0e14;
}
.ac-chapter-n {
  font-variant-numeric: tabular-nums;
  opacity: 0.7;
}
.ac-chapter.active .ac-chapter-n {
  opacity: 0.85;
}
</style>
