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

<template>
  <div v-if="upload.queue.length || upload.interrupted.length" class="tray">
    <template v-if="upload.queue.length">
      <div class="tray-head">
        <span>
          Uploads
          <span v-if="upload.isUploading">· {{ upload.overallProgress }}%</span>
        </span>
        <button class="link" @click="upload.clearFinished()">Clear finished</button>
      </div>
      <div v-if="upload.isUploading" class="bar overall"><span :style="{ width: upload.overallProgress + '%' }" /></div>
      <ul class="items">
        <li v-for="u in upload.queue" :key="u.id">
          <div class="row">
            <span class="name" :title="u.name">{{ u.name }}</span>
            <span class="status" :class="u.status">
              {{ statusLabel(u) }}
            </span>
            <button
              v-if="u.status === 'uploading'"
              class="link"
              data-test="cancel-upload"
              :aria-label="`Cancel uploading ${u.name}`"
              @click="upload.cancel(u.id)"
            >
              Cancel
            </button>
          </div>
          <div class="bar"><span :class="u.status" :style="{ width: u.progress + '%' }" /></div>
          <p v-if="u.error" class="err">{{ u.error }}</p>
        </li>
      </ul>
    </template>

    <section v-if="upload.interrupted.length" class="interrupted" aria-label="Interrupted uploads">
      <div class="tray-head"><span>Interrupted uploads</span></div>
      <p class="hint">To resume, select the same file again in the same folder. Only the missing parts are sent.</p>
      <ul class="items">
        <li v-for="r in upload.interrupted" :key="r.uploadId" class="row">
          <span class="name" :title="r.name">{{ r.name }} <span class="size">({{ formatSize(r.size) }})</span></span>
          <button
            class="link"
            data-test="discard-interrupted"
            :aria-label="`Discard the interrupted upload of ${r.name}`"
            @click="upload.discardInterrupted(r.uploadId)"
          >
            Discard
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'
import { useUploadStore, type UploadItem } from '@/stores/upload'
const upload = useUploadStore()

onMounted(() => upload.loadInterrupted())

function statusLabel(u: UploadItem): string {
  switch (u.status) {
    case 'uploading':
      return u.progress + '%'
    case 'completed':
      return 'Done'
    case 'failed':
      return 'Failed'
    case 'cancelled':
      return 'Cancelled'
  }
}

function formatSize(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}
</script>

<style scoped>
.tray {
  position: fixed;
  right: 20px;
  bottom: 20px;
  width: 320px;
  max-height: 50vh;
  overflow: auto;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.15);
  padding: 12px;
  z-index: 30;
}

.tray-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-weight: 600;
  font-size: 13px;
  margin-bottom: 8px;
}

.link {
  border: none;
  background: none;
  color: var(--primary);
  font-size: 12px;
}

.items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.row {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  gap: 8px;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status.completed {
  color: #16a34a;
}

.status.failed {
  color: var(--danger);
}

.bar {
  height: 6px;
  background: var(--border);
  border-radius: 4px;
  overflow: hidden;
  margin-top: 4px;
}

.bar.overall {
  margin: 0 0 10px;
  height: 8px;
}

.bar > span {
  display: block;
  height: 100%;
  background: var(--primary);
  transition: width 0.15s ease;
}

.bar > span.completed {
  background: #16a34a;
}

.bar > span.failed {
  background: var(--danger);
}

.status.cancelled {
  color: var(--muted, #6b7280);
}

.bar > span.cancelled {
  background: var(--muted, #9ca3af);
}

.interrupted {
  margin-top: 12px;
}

.hint {
  font-size: 12px;
  margin: 0 0 8px;
  color: var(--muted, #6b7280);
}

.size {
  color: var(--muted, #6b7280);
}

.err {
  color: var(--danger);
  font-size: 12px;
  margin: 4px 0 0;
}
</style>
