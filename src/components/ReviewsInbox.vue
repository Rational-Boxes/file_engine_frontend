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
  <section class="ri">
    <h2>Reviews</h2>
    <p v-if="error" class="ri-err">{{ error }}</p>

    <div v-if="assigned.length" class="ri-group">
      <h3>Awaiting your review</h3>
      <ul class="ri-list">
        <li v-for="r in assigned" :key="r.id" class="ri-item">
          <router-link class="ri-link" :to="link(r)" :title="r.fileUid">Review · {{ label(r) }}</router-link>
          <span class="ri-st" :data-st="r.status">{{ reviewStatusLabel(r) }}</span>
          <span class="ri-who">from {{ r.requester }}</span>
          <span class="ri-actions">
            <button v-if="r.status === 'requested'" class="ri-btn" @click="ack(r)">Acknowledge</button>
            <button class="ri-btn ok" @click="complete(r, 'approved')">Approve</button>
            <button class="ri-btn" @click="complete(r, 'changes')">Request changes</button>
          </span>
        </li>
      </ul>
    </div>

    <div class="ri-group">
      <div class="ri-group-head">
        <h3>Requested by you</h3>
        <!-- Open requests by default; finished ones only on request and only
             recent, so the list stops growing forever (F12). -->
        <label class="ri-toggle">
          <input v-model="showFinished" type="checkbox" @change="loadRequested()" />
          Show finished (last {{ FINISHED_DAYS }} days)
        </label>
      </div>
      <ul class="ri-list">
        <li v-for="r in requested" :key="r.id" class="ri-item">
          <router-link class="ri-link" :to="link(r)" :title="r.fileUid">Review · {{ label(r) }}</router-link>
          <span class="ri-who">{{ r.reviewer }}</span>
          <span class="ri-st" :data-st="r.status">{{ reviewStatusLabel(r) }}</span>
        </li>
      </ul>
      <p v-if="requestedTruncated" class="ri-more">Showing the first {{ REQUESTED_LIMIT }}.</p>
      <p v-else-if="showFinished && !requested.length" class="ri-more">
        Nothing open or finished in the last {{ FINISHED_DAYS }} days.
      </p>
    </div>

    <p v-if="!loading && !assigned.length && !requested.length" class="empty">No open reviews.</p>
  </section>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { reviewStatusLabel } from '@/services/reviewStatus'
import { discussionService, type ReviewRequest } from '@/services/discussionService'
import { fileService } from '@/services/fileService'

const assigned = ref<ReviewRequest[]>([])
const requested = ref<ReviewRequest[]>([])
const loading = ref(false)
const error = ref('')
// Resolved file names keyed by uid — reviews carry only the file uid.
const names = ref<Record<string, string>>({})

const OPEN = new Set(['requested', 'acknowledged'])

const REQUESTED_LIMIT = 50
const FINISHED_DAYS = 14
const showFinished = ref(false)
const requestedTruncated = ref(false)

async function loadRequested() {
  const page = await discussionService.listReviewsPage('requester', {
    limit: REQUESTED_LIMIT, finishedWithinDays: showFinished.value ? FINISHED_DAYS : 0,
  })
  requested.value = page.reviews
  requestedTruncated.value = page.truncated
  void resolveNames()
}

// When this panel last loaded, so a poll tick right after a load is skipped.
let loadedAt = 0

/** Reload. With `minAgeMs`, only if the last load is at least that old: the
 *  Dashboard calls this on every refresh tick (F10), including the one that
 *  fires as it opens, right after this panel's own first load. */
async function load(minAgeMs = 0) {
  if (minAgeMs && Date.now() - loadedAt < minAgeMs) return
  loadedAt = Date.now()
  loading.value = true
  error.value = ''
  try {
    const [asReviewer] = await Promise.all([
      // Open only: what is waiting on the caller. Generous limit, since an
      // open review dropped by a cap would be work nobody sees.
      discussionService.listReviews('reviewer', undefined, { finishedWithinDays: 0, limit: 500 }),
      loadRequested(),
    ])
    assigned.value = asReviewer.filter((r) => OPEN.has(r.status))
    void resolveNames()
  } catch {
    error.value = 'Could not load reviews.'
  } finally {
    loading.value = false
  }
}

async function ack(r: ReviewRequest) {
  try {
    await discussionService.acknowledgeReview(r.id)
    await load()
  } catch {
    error.value = 'Could not acknowledge.'
  }
}

async function complete(r: ReviewRequest, outcome: string) {
  try {
    await discussionService.completeReview(r.id, outcome)
    await load()
  } catch {
    error.value = 'Could not complete the review.'
  }
}

// Resolve each review's file uid to its name (best-effort, cached). The caller
// is a reviewer/requester on the file, so they can read it.
async function resolveNames() {
  const uids = [...new Set([...assigned.value, ...requested.value].map((r) => r.fileUid))]
  await Promise.all(
    uids.map(async (uid) => {
      if (names.value[uid]) return
      try {
        names.value[uid] = (await fileService.stat(uid)).name
      } catch {
        /* leave unresolved — falls back to the short uid */
      }
    }),
  )
}

function short(uid: string): string {
  return uid.length > 10 ? uid.slice(0, 8) + '…' : uid
}
// The file name if resolved, else the short uid.
function label(r: ReviewRequest): string {
  return names.value[r.fileUid] || short(r.fileUid)
}
function link(r: ReviewRequest) {
  const query: Record<string, string> = {}
  if (r.threadId) query.thread = r.threadId
  return { path: `/preview/${r.fileUid}`, query }
}

onMounted(() => load())
defineExpose({ load })
</script>

<style scoped>
.ri {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
  padding: 12px;
}
.ri h2 {
  font-size: 0.95rem;
  margin: 0 0 8px;
}
.ri h3 {
  font-size: 0.8rem;
  color: var(--muted);
  margin: 10px 0 4px;
}
.ri-err {
  color: var(--danger);
}
.ri-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.ri-item {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 0.85rem;
}
.ri-link {
  color: var(--fg);
  text-decoration: none;
  font-weight: 600;
}
.ri-who {
  color: var(--muted);
}
.ri-st {
  font-size: 0.7rem;
  text-transform: uppercase;
  border-radius: 999px;
  padding: 1px 7px;
  background: var(--bg);
  color: var(--muted);
}
.ri-st[data-st='requested'] {
  background: #fef3c7;
  color: #92400e;
}
.ri-st[data-st='completed'] {
  background: #dcfce7;
  color: #166534;
}
.ri-group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.ri-toggle { font-size: 12px; color: var(--muted); display: flex; align-items: center; gap: 4px; }
.ri-more { font-size: 12px; color: var(--muted); margin: 4px 0 0; }
.ri-outcome {
  font-style: italic;
  color: var(--muted);
}
.ri-actions {
  margin-left: auto;
  display: flex;
  gap: 6px;
}
.ri-btn {
  border: 1px solid var(--border);
  background: transparent;
  border-radius: 8px;
  padding: 2px 10px;
  cursor: pointer;
  font-size: 0.8rem;
}
.ri-btn.ok {
  border-color: var(--primary);
  color: var(--primary);
}
.empty {
  color: var(--muted);
  font-size: 0.9rem;
}
</style>
