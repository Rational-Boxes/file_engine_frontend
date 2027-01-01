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

<!-- Profile → "Remembered devices" (ldap_manager SPEC_remember_device.md §10):
     the browsers where this user skips the second factor, in every workspace.
     This browser's own entry cannot be singled out from here (the cookie is
     HttpOnly and never sent to ldap_manager), so "Forget this device" goes
     through the bridge, which can see it. -->
<template>
  <section v-if="loaded" class="card">
    <div class="head"><h2>Remembered devices</h2></div>
    <p class="muted">
      Browsers where you ticked “Remember this device”. They still ask for your password,
      but not your second factor, until the date shown.
    </p>
    <p v-if="error" class="err">{{ error }}</p>
    <p v-if="note" class="ok">{{ note }}</p>

    <ul v-if="devices.length" class="list">
      <li v-for="d in devices" :key="d.id">
        <div class="grow">
          <strong>{{ d.label }}</strong>
          <span class="muted"> · {{ d.tenant }}</span>
          <div class="muted small">
            Remembered {{ when(d.remembered_at) }} ·
            last used {{ d.last_used_at ? when(d.last_used_at) : 'never' }} ·
            until {{ when(d.expires_at) }}
          </div>
        </div>
        <button class="btn ghost" :disabled="busy" @click="forgetOne(d.id)">Forget</button>
      </li>
    </ul>
    <p v-else class="muted">No device is remembered.</p>

    <div class="row">
      <button v-if="devices.length" class="btn ghost" :disabled="busy" @click="forgetAll">Forget all</button>
      <button class="btn ghost" :disabled="busy" @click="forgetThis">Forget this device</button>
      <button class="btn ghost" :disabled="busy" @click="signOutAndForget">Sign out and forget this device</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ldapAdminService, type RememberedDevice } from '@/services/ldapAdminService'
import { authService } from '@/services/authService'
import { errorMessage } from '@/services/apiClient'
import { useSignOut } from '@/composables/useSignOut'

const devices = ref<RememberedDevice[]>([])
const loaded = ref(false)
const busy = ref(false)
const error = ref('')
const note = ref('')
const { signOut } = useSignOut()

function when(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString()
}

async function load() {
  try {
    devices.value = await ldapAdminService.myDevices()
    loaded.value = true
  } catch {
    // An ldap_manager without this route: the section simply does not appear.
    loaded.value = false
  }
}
onMounted(load)

async function run(fn: () => Promise<void>, fallback: string) {
  busy.value = true
  error.value = ''
  note.value = ''
  try {
    await fn()
  } catch (e) {
    error.value = errorMessage(e, fallback)
  } finally {
    busy.value = false
  }
}

const forgetOne = (id: string) => run(async () => {
  await ldapAdminService.forgetMyDevice(id)
  await load()
}, 'Could not forget that device')

const forgetAll = () => run(async () => {
  await ldapAdminService.forgetAllMyDevices()
  await load()
  note.value = 'Every remembered device was forgotten.'
}, 'Could not forget your devices')

const forgetThis = () => run(async () => {
  const removed = await authService.forgetThisDevice()
  await load()
  note.value = removed
    ? 'This browser will ask for your second factor next time.'
    : 'This browser was not remembered.'
}, 'Could not forget this device')

const signOutAndForget = () => run(() => signOut(true), 'Could not sign out')
</script>

<style scoped>
.card { border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 16px; display: flex; flex-direction: column; gap: 10px; }
.head h2 { margin: 0; font-size: 16px; }
.muted { color: var(--muted); font-size: 13px; margin: 0; }
.muted.small { font-size: 12px; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.list li { display: flex; align-items: center; gap: 10px; border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
.grow { flex: 1; min-width: 0; }
.row { display: flex; gap: 8px; flex-wrap: wrap; }
.btn { padding: 7px 14px; border: 1px solid var(--border); border-radius: 8px; font-size: 13px; cursor: pointer; }
.btn.ghost { background: var(--card); color: var(--text, inherit); }
.btn:disabled { opacity: 0.5; cursor: not-allowed; }
.err { color: var(--danger, #b00020); font-size: 13px; margin: 0; }
.ok { color: #15803d; font-size: 13px; margin: 0; }
</style>
