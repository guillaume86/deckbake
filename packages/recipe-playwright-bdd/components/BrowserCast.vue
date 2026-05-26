<template>
  <RenderWhen context="main">
    <div class="browser-cast-wrap">
      <div ref="container" class="browser-cast">
        <video
          ref="videoEl"
          class="browser-cast-video"
          :controls="controls"
          muted
          playsinline
          preload="auto"
        >
          <source :src="src" type="video/webm" />
          <track
            v-if="chapters"
            kind="chapters"
            :src="chapters"
            default
            srclang="en"
          />
        </video>
      </div>
      <div class="bc-focus-hint" aria-hidden="true">
        Press <kbd>Esc</kbd> or click outside to return to deck controls
      </div>
      <div v-if="chapters && pills && markers.length" class="bc-chapters">
        <button
          v-for="(m, i) in markers"
          :key="i"
          class="bc-chapter"
          :class="{ active: i === activeChapter }"
          type="button"
          @click="jumpToChapter(i)"
        >
          <span class="bc-chapter-n">{{ i + 1 }}</span>
          <span class="bc-chapter-label">{{
            m.label || `Chapter ${i + 1}`
          }}</span>
        </button>
      </div>
      <!-- Hidden click-step registrars: one v-click per chapter so the slide's
           click total matches the chapter count. The v-click directive resolves
           the slide's clicks context at the element itself, which is robust
           across Slidev's multi-context rendering (unlike a setup-time inject). -->
      <span
        v-for="i in chaptersOn ? markers.length : 0"
        :key="`clk-${i}`"
        v-click
        aria-hidden="true"
        class="bc-click-step"
      />
    </div>
  </RenderWhen>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  onSlideEnter,
  onSlideLeave,
  useIsSlideActive,
  useNav,
  useSlideContext,
} from "@slidev/client";
import RenderWhen from "@slidev/client/builtin/RenderWhen.vue";

const props = withDefaults(
  defineProps<{
    src: string;
    // URL of the .chapters.vtt sidecar. Presence enables chapter mode.
    chapters?: string;
    // Show the labelled chapter strip under the player.
    pills?: boolean;
    playthrough?: boolean;
    autoreset?: "slide" | "none";
    controls?: boolean;
  }>(),
  { autoreset: "slide", controls: true, playthrough: false },
);

interface Marker {
  readonly time: number;
  readonly label: string;
}

const container = ref<HTMLElement | null>(null);
const videoEl = ref<HTMLVideoElement | null>(null);
const markers = ref<Marker[]>([]);

const { isPrintMode, clicks: navClicks, currentSlideNo, go } = useNav();
const isActive = useIsSlideActive();
const { $clicksContext } = useSlideContext();

// Slidev's @slidev/parser drops a sibling `clicks:` frontmatter key when the
// slide also carries a `gherkin: |` block scalar (the recipe's inline feature),
// so those slides report clicksTotal=0 and arrows leave the slide. Register the
// chapter count directly with the slide's clicks context so the count is driven
// by the cues, not the frontmatter. A real frontmatter `clicks:` (when present)
// still wins via clicksTotalOverrides.
function registerClicks(count: number) {
  const el = container.value;
  if (!el) return;
  $clicksContext.unregister(el);
  if (count > 0) {
    const info = $clicksContext.calculate(count);
    if (info) $clicksContext.register(el, info);
  }
}

const chaptersOn = computed(() => !!props.chapters);
const activeChapter = computed(() =>
  Math.min(navClicks.value, Math.max(0, markers.value.length - 1)),
);

// playthrough: media runs to the end without pausing; the deck follows.
const playThrough = computed(() => props.playthrough && chaptersOn.value);

// --- deterministic segment playback (mirrors AsciinemaCast) -----------------
// Each click maps to a cue index. Entering chapter n plays the segment that
// ENDS at markers[n] (from markers[n-1], or 0 for n=0) and pauses there. We
// set currentTime explicitly so position is authoritative regardless of play
// state or rapid clicks.
let pollId = 0;
function stopPoll() {
  if (pollId) {
    cancelAnimationFrame(pollId);
    pollId = 0;
  }
}

function pauseAt(stopTime: number) {
  stopPoll();
  const tick = () => {
    const v = videoEl.value;
    if (!v) return;
    if (v.currentTime >= stopTime - 0.05) {
      v.pause();
      v.currentTime = stopTime;
      pollId = 0;
      return;
    }
    pollId = requestAnimationFrame(tick);
  };
  pollId = requestAnimationFrame(tick);
}

function goToChapter(n: number) {
  const v = videoEl.value;
  if (!v || !markers.value.length) return;
  v.currentTime = n <= 0 ? 0 : (markers.value[n - 1]?.time ?? 0);
  void v.play().catch(() => {});
  if (playThrough.value) {
    stopPoll(); // play straight through; cues advance the deck, not pause it
    return;
  }
  const stop = markers.value[n]?.time;
  if (stop != null) pauseAt(stop);
  else stopPoll();
}

// --- playthrough: media runs to the end, the deck follows -------------------
// Rather than pausing at each cue, playback runs continuously and we drive the
// slide's click index forward as currentTime crosses each cue, so the URL and
// pills stay in sync. The guard stops the navClicks watcher from re-seeking on
// these playback-driven advances (only user navigation should seek).
let advancingFromPlayback = false;

function onTimeUpdate() {
  const v = videoEl.value;
  if (!playThrough.value || !isActive.value || !v) return;
  let i = -1;
  for (let k = 0; k < markers.value.length; k++) {
    if (
      (markers.value[k]?.time ?? Number.POSITIVE_INFINITY) <=
      v.currentTime + 0.05
    )
      i = k;
    else break;
  }
  if (i > navClicks.value) {
    advancingFromPlayback = true;
    go(currentSlideNo.value, i);
  }
}

function onEnded() {
  if (!playThrough.value || !isActive.value) return;
  if (navClicks.value >= markers.value.length) return;
  advancingFromPlayback = true;
  go(currentSlideNo.value, markers.value.length);
}

function jumpToChapter(i: number) {
  go(currentSlideNo.value, i);
}

watch(
  () => navClicks.value,
  (n) => {
    if (!isActive.value || !chaptersOn.value) return;
    if (advancingFromPlayback) {
      advancingFromPlayback = false;
      return;
    }
    goToChapter(n);
  },
);

function parseTimecode(tc: string): number {
  return tc
    .trim()
    .split(":")
    .reduce((acc, part) => acc * 60 + Number.parseFloat(part), 0);
}

async function loadCues(url: string) {
  try {
    const res = await fetch(url);
    const text = await res.text();
    const out: Marker[] = [];
    for (const block of text.split(/\r?\n\s*\r?\n/)) {
      const lines = block
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const tcIdx = lines.findIndex((l) => l.includes("-->"));
      if (tcIdx < 0) continue;
      const start = parseTimecode(lines[tcIdx]!.split("-->")[0]!);
      const label = lines.slice(tcIdx + 1).join(" ");
      out.push({ time: start, label });
    }
    markers.value = out;
  } catch {
    markers.value = [];
  }
}

// --- focus-trap escape (mirrors AsciinemaCast) ------------------------------
// A <video controls> grabs space/arrows when focused, swallowing deck nav.
// Esc or a pointerdown outside the player blurs it; clicks on the video's own
// controls (inside `container`) are left alone.
function focusInPlayer(): boolean {
  const c = container.value;
  return !!c && c.contains(document.activeElement);
}
function blurActive() {
  (document.activeElement as HTMLElement | null)?.blur?.();
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === "Escape" && focusInPlayer()) {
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
  document.addEventListener("keydown", onKeydown, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  const v = videoEl.value;
  if (v) {
    v.addEventListener("timeupdate", onTimeUpdate);
    v.addEventListener("ended", onEnded);
  }
  if (chaptersOn.value && props.chapters) {
    await loadCues(props.chapters);
    registerClicks(markers.value.length);
    if (isActive.value && !isPrintMode.value) goToChapter(navClicks.value);
  }
});

onSlideEnter(() => {
  const v = videoEl.value;
  if (isPrintMode.value || !v) return;
  if (chaptersOn.value) {
    goToChapter(navClicks.value);
  } else {
    v.currentTime = 0;
    void v.play().catch(() => {});
  }
});

onSlideLeave(() => {
  const v = videoEl.value;
  if (!v) return;
  stopPoll();
  v.pause();
  if (props.autoreset !== "none") v.currentTime = 0;
});

onBeforeUnmount(() => {
  stopPoll();
  const v = videoEl.value;
  if (v) {
    v.removeEventListener("timeupdate", onTimeUpdate);
    v.removeEventListener("ended", onEnded);
  }
  if (container.value) $clicksContext.unregister(container.value);
  document.removeEventListener("keydown", onKeydown, true);
  document.removeEventListener("pointerdown", onPointerDown, true);
});
</script>

<style>
/* Content-sized: the video caps at its max-height and the pills sit
   directly beneath it. No flex-grow — otherwise the video box stretches to
   fill the slide, leaving whitespace under the (object-fit: contain) frame
   and pushing the pills off the bottom of the slide. */
.browser-cast-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}
.browser-cast {
  min-height: 0;
}
.bc-click-step {
  display: none;
}
.browser-cast-video {
  display: block;
  margin: 0 auto;
  max-height: 360px;
  object-fit: contain;
  background: #000;
  transition: outline-color 0.12s;
}
/* Focused state: ring around the player + reveal the exit hint. */
.browser-cast-wrap:focus-within .browser-cast-video {
  outline: 2px solid var(--bc-focus-ring, #6d8bd0);
  outline-offset: 3px;
  border-radius: 4px;
}
.bc-focus-hint {
  /* visibility (not display) so the line's space is reserved — focusing
     the player must not shift the layout. */
  visibility: hidden;
  flex: 0 0 auto;
  font-size: 0.7em;
  line-height: 1.4;
  opacity: 0.75;
}
.browser-cast-wrap:focus-within .bc-focus-hint {
  visibility: visible;
}
.bc-focus-hint kbd {
  font-family: inherit;
  font-size: 0.92em;
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: 3px;
  opacity: 0.8;
}
.bc-chapters {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  flex: 0 0 auto;
}
.bc-chapter {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  font-size: 0.72em;
  line-height: 1.4;
  border: 1px solid var(--bc-chapter-border, #3a3f4b);
  border-radius: 999px;
  background: var(--bc-chapter-bg, #21252e);
  color: var(--bc-chapter-fg, #c5ccd6);
  cursor: pointer;
  transition:
    background 0.12s,
    border-color 0.12s,
    color 0.12s;
}
.bc-chapter:hover {
  border-color: #6b7280;
}
.bc-chapter.active {
  background: var(--bc-chapter-active-bg, #6d8bd0);
  border-color: var(--bc-chapter-active-bg, #6d8bd0);
  color: #0b0e14;
}
.bc-chapter-n {
  font-variant-numeric: tabular-nums;
  opacity: 0.7;
}
.bc-chapter.active .bc-chapter-n {
  opacity: 0.85;
}
</style>
