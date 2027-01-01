<!--
  Copyright (C) 2026 James Hickman

  This program is free software: you can redistribute it and/or modify
  it under the terms of the GNU Affero General Public License as published by
  the Free Software Foundation, either version 3 of the License, or
  (at your option) any later version.

  This program is distributed in the hope that it will be useful,
  but WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
  GNU Affero General Public License for more details.

  You should have received a copy of the GNU Affero General Public License
  along with this program.  If not, see <https://www.gnu.org/licenses/>.
-->

<!-- "Remember this device" on the 2FA challenge (ldap_manager
     SPEC_remember_device.md §10). Unticked by default; the warning sits beside
     it rather than in help, because it matters at the moment of choosing. -->
<template>
  <label class="remember">
    <input type="checkbox" :checked="modelValue" @change="onChange" />
    <span>
      Remember this device for {{ days }} {{ days === 1 ? 'day' : 'days' }}
      <span class="warn">Don't use this on a shared or public computer.</span>
    </span>
  </label>
</template>

<script setup lang="ts">
defineProps<{ modelValue: boolean; days: number }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>()
function onChange(e: Event) {
  emit('update:modelValue', (e.target as HTMLInputElement).checked)
}
</script>

<style scoped>
.remember { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; text-align: left; cursor: pointer; }
.remember input { width: 16px; height: 16px; margin-top: 2px; flex: none; }
.warn { display: block; color: var(--muted); font-size: 12px; margin-top: 2px; }
</style>
