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
  useSlideContext,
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
    playthrough?: boolean;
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
    playthrough: false,
  },
);

interface CastPlayer {
  play(): Promise<void> | void;
  pause(): Promise<void> | void;
  seek(
    where: number | { marker: number | 'prev' | 'next' },
  ): Promise<boolean> | void;
  addEventListener(
    name: string,
    cb: (e: { index: number; time: number; label: string }) => void,
  ): void;
  dispose?(): void;
}

interface Marker {
  readonly label: string;
}

const container = ref<HTMLElement | null>(null);
let player: CastPlayer | null = null;
const markers = ref<Marker[]>([]);

const { isPrintMode, clicks: navClicks, currentSlideNo, go } = useNav();
const isActive = useIsSlideActive();
const { $clicksContext } = useSlideContext();

// Drive the slide's click total from the marker count rather than a `clicks:`
// frontmatter key. Robust even on slides where @slidev/parser drops `clicks:`
// (it does when a `gherkin: |` block scalar is a sibling). A real frontmatter
// `clicks:` still wins via clicksTotalOverrides when present.
function registerClicks(count: number) {
  const el = container.value;
  if (!el) return;
  $clicksContext.unregister(el);
  if (count > 0) {
    const info = $clicksContext.calculate(count);
    if (info) $clicksContext.register(el, info);
  }
}

// Pill highlight: the marker we're currently parked at. clicks=n means the
// segment ending at markers[n] has played, so highlight n (clamped to last).
const activeChapter = computed(() =>
  Math.min(navClicks.value, Math.max(0, markers.value.length - 1)),
);

// playthrough: only meaningful with chapters (there'd be nothing to advance).
const playThrough = computed(() => props.playthrough && props.chapters);

// --- deterministic segment playback ----------------------------------------
// Each click maps to a marker index. Entering chapter n plays the segment
// that ENDS at markers[n], starting from marker n-1 (or 0 for the first).
// We seek by marker INDEX, not time: asciinema-player compresses idle gaps
// (idleTimeLimit), so its markers / seek / progress-bar live in a compressed
// timeline that differs from the cast's raw timestamps. `seek({ marker })`
// resolves against the player's own markers, and `pauseOnMarkers` (set at
// create time) auto-pauses exactly at the next marker — the last segment has
// no further marker, so it plays through to the end.
function goToChapter(n: number) {
  if (!player || !markers.value.length) return;
  player.seek(n <= 0 ? 0 : { marker: n - 1 });
  player.play();
}

// --- playthrough: media runs to the end, the deck follows -------------------
// Rather than pausing at each marker, playback runs continuously and we drive
// the slide's click index forward as it crosses each marker, so the URL and
// pills stay in sync. The guard stops the navClicks watcher from re-seeking on
// these playback-driven advances (only user navigation should seek).
let advancingFromPlayback = false;

function onMarkerCrossed(index: number) {
  if (!playThrough.value || !isActive.value) return;
  if (index <= navClicks.value) return;
  advancingFromPlayback = true;
  go(currentSlideNo.value, index);
}

function onEnded() {
  if (!playThrough.value || !isActive.value) return;
  if (navClicks.value >= markers.value.length) return;
  advancingFromPlayback = true;
  go(currentSlideNo.value, markers.value.length);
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
    if (advancingFromPlayback) {
      advancingFromPlayback = false;
      return;
    }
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
        out.push({ label: ev[2] ?? '' });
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
    pauseOnMarkers: props.chapters && !props.playthrough,
  }) as CastPlayer;

  player.addEventListener('marker', (e) => onMarkerCrossed(e.index));
  player.addEventListener('ended', () => onEnded());

  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('pointerdown', onPointerDown, true);

  if (props.chapters) {
    await loadMarkers();
    registerClicks(markers.value.length);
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
  player.pause();
  if (props.autoreset !== 'none') player.seek(0);
});

onBeforeUnmount(() => {
  if (container.value) $clicksContext.unregister(container.value);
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
