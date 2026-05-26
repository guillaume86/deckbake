<template>
  <RenderWhen context="main">
    <div ref="container" class="asciinema-cast"></div>
  </RenderWhen>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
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
    clickGate?: boolean;
    chapters?: boolean;
  }>(),
  {
    loop: false,
    speed: 1,
    idleTimeLimit: 1.5,
    theme: 'dracula',
    fit: 'both',
    autoreset: 'slide',
    clickGate: false,
    chapters: false,
  },
);

interface CastPlayer {
  play(): Promise<void> | void;
  pause(): Promise<void> | void;
  seek(time: number): Promise<void> | void;
  dispose?(): void;
  addEventListener(event: string, cb: (...args: unknown[]) => void): void;
}

const container = ref<HTMLElement | null>(null);
let player: CastPlayer | null = null;

const { isPrintMode } = useNav();
const isActive = useIsSlideActive();
const { $slidev } = useSlideContext();

onMounted(() => {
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

  // In chapters mode, asciicast v2 markers in the cast pause playback.
  // The watcher below resumes on $clicks++. Last marker plays to end if
  // no further clicks are issued.
  if (props.chapters) {
    player.addEventListener('marker', () => {
      player?.pause();
    });
  }
});

onSlideEnter(() => {
  if (isPrintMode.value || !player) return;
  player.seek(0);
  if (!props.clickGate) player.play();
});

// $slidev.nav.clicks is the per-slide click counter (0 = "no clicks yet").
// - clickGate: clicks=0 pauses (hidden state); clicks>=1 reveals + plays.
// - chapters: each clicks++ resumes playback to the next marker.
// Combined (A1): the gate consumes click[0]; subsequent clicks advance chapters.
watch(
  () => $slidev?.nav.clicks ?? 0,
  (clicks: number) => {
    if (!isActive.value || !player) return;
    if (props.clickGate && clicks === 0) {
      player.pause();
      return;
    }
    if ((props.clickGate || props.chapters) && clicks >= 1) {
      player.play();
    }
  },
);

onSlideLeave(() => {
  if (!player) return;
  player.pause();
  if (props.autoreset !== 'none') player.seek(0);
});

onBeforeUnmount(() => {
  player?.dispose?.();
  player = null;
});
</script>

<style>
.asciinema-cast,
.asciinema-cast .ap-wrapper,
.asciinema-cast .ap-player {
  width: 100%;
  height: 100%;
}
.asciinema-cast {
  max-height: 360px;
}
</style>
