<!--
@component StatsRing
@kind primitive
@category display
@description A hand-built SVG ring: segments share one circle in the ink ramp, on a neutral track, with an optional tick for the usual value. No chart library.
@usage
- `<StatsRing :segments="segments" :label="label" :size="150" :thickness="14">{{ centre }}</StatsRing>`
- Verdict (in-timebox share), the Q3 estimate ring and the Q4 time donut on the Statistik page
@avoid
- Not a chart library; topic hues never go into charts
@responsibility
- Draw up to six segments (percent of the circle, ramp step) separated by a small gap
- `placeholder`: only the track, one step darker (`--ui-border-accented`, so it reads on the primary wash too) and hidden from assistive tech: the empty outline of a chart that has no data yet (kd#106, StatsVerdict)
- Carry the numbers as a text alternative (`role="img"` + `aria-label`); the centre slot is decoration and hidden from assistive tech
-->
<template>
  <div class="relative shrink-0" :style="{ width: `${size}px`, height: `${size}px` }">
    <svg
      :viewBox="`0 0 ${size} ${size}`"
      :width="size"
      :height="size"
      :role="placeholder ? undefined : 'img'"
      :aria-label="placeholder ? undefined : label"
      :aria-hidden="placeholder ? 'true' : undefined"
      class="-rotate-90"
    >
      <circle :cx="center" :cy="center" :r="radius" fill="none" :stroke-width="thickness" :stroke="placeholder ? 'var(--ui-border-accented)' : 'var(--ui-bg-accented)'" />
      <circle
        v-for="arc in arcs"
        :key="arc.step"
        :cx="center"
        :cy="center"
        :r="radius"
        fill="none"
        :stroke-width="thickness"
        pathLength="100"
        :stroke="arc.color"
        :stroke-dasharray="`${arc.length} ${100 - arc.length}`"
        :stroke-dashoffset="-arc.start"
      />
      <g v-if="tick !== null" :transform="`rotate(${(tick / 100) * 360} ${center} ${center})`">
        <line
          :x1="center + radius - thickness / 2 - 3"
          :x2="center + radius + thickness / 2 + 3"
          :y1="center"
          :y2="center"
          stroke-width="3"
          stroke-linecap="round"
          stroke="var(--ui-text-highlighted)"
        />
      </g>
    </svg>
    <div class="absolute inset-0 flex flex-col items-center justify-center text-center" aria-hidden="true">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { inkColor } from '~/lib/inkRamp'

defineOptions({ name: 'StatsRing' })

export interface RingSegment {
  /** Share of the circle, percent (0-100). */
  value: number
  /** Step of the ink ramp (0 = darkest). */
  step: number
}

const props = withDefaults(defineProps<{
  segments?: RingSegment[]
  /** Text alternative that states the numbers; not needed for a `placeholder`. */
  label?: string
  /** The chart's empty outline (kd#106): the bare track one step darker, decorative, no text alternative. */
  placeholder?: boolean
  size?: number
  thickness?: number
  /** Position of the user's usual value on the circle, percent; `null` = no tick. */
  tick?: number | null
}>(), { segments: () => [], label: undefined, placeholder: false, size: 120, thickness: 14, tick: null })

const center = computed(() => props.size / 2)
const radius = computed(() => (props.size - props.thickness) / 2 - (props.tick !== null ? 4 : 0))
const GAP = 0.8

const arcs = computed(() => {
  const shown = props.segments.filter(s => s.value > 0)
  const gap = shown.length > 1 ? GAP : 0
  let at = 0
  return shown.map((s) => {
    const arc = { step: s.step, color: inkColor(s.step), start: at + gap / 2, length: Math.max(0.5, Math.min(100, s.value) - gap) }
    at += s.value
    return arc
  })
})
</script>
