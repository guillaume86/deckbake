<template>
  <RenderWhen context="main">
    <SlidevVideo
      :autoplay="autoplay"
      :autoreset="autoreset"
      :controls="controls"
      class="browser-cast"
    >
      <source :src="src" type="video/webm" />
      <track
        v-if="chapters"
        kind="chapters"
        :src="chapters"
        default
        srclang="en"
      />
    </SlidevVideo>
  </RenderWhen>
</template>

<script setup lang="ts">
import SlidevVideo from '@slidev/client/builtin/SlidevVideo.vue';
import RenderWhen from '@slidev/client/builtin/RenderWhen.vue';

withDefaults(
  defineProps<{
    src: string;
    chapters?: string;
    autoplay?: boolean | 'once';
    autoreset?: 'slide' | 'click';
    controls?: boolean;
  }>(),
  { autoplay: true, autoreset: 'slide', controls: true },
);
</script>

<style>
.browser-cast {
  width: 100%;
  max-height: 360px;
  object-fit: contain;
  background: #000;
}
</style>
