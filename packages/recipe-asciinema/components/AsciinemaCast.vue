<template>
  <div ref="container" class="asciinema-cast"></div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import * as AsciinemaPlayer from 'asciinema-player';
import 'asciinema-player/dist/bundle/asciinema-player.css';

const props = withDefaults(
  defineProps<{
    src: string;
    cols?: number;
    rows?: number;
    autoPlay?: boolean;
    loop?: boolean;
    speed?: number;
    idleTimeLimit?: number;
    theme?: string;
    fit?: 'width' | 'height' | 'both' | 'none' | false;
  }>(),
  {
    autoPlay: true,
    loop: false,
    speed: 1,
    idleTimeLimit: 1.5,
    theme: 'dracula',
    fit: 'both',
  },
);

const container = ref<HTMLElement | null>(null);
let player: { dispose?: () => void } | null = null;

onMounted(() => {
  if (!container.value) return;
  player = AsciinemaPlayer.create(props.src, container.value, {
    cols: props.cols,
    rows: props.rows,
    autoPlay: props.autoPlay,
    loop: props.loop,
    speed: props.speed,
    idleTimeLimit: props.idleTimeLimit,
    theme: props.theme,
    fit: props.fit,
  });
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
</style>
