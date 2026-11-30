// Copyright (C) 2026 James Hickman
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

// F10: Refresh reloaded the feeds but not Reviews or Sharing, which loaded once.
// Reviews now follow every refresh and the 30 s poll; Sharing follows Refresh
// and, on the poll, at most every two minutes (it checks permission per link).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const { attention, activity, listReviews, listReviewsPage, inbox } = vi.hoisted(() => ({
  attention: vi.fn(), activity: vi.fn(), listReviews: vi.fn(), listReviewsPage: vi.fn(), inbox: vi.fn(),
}))
vi.mock('@/services/discussionService', async () => {
  const actual = await vi.importActual<object>('@/services/discussionService')
  const svc = { attention, activity, listReviews, listReviewsPage, markSeen: vi.fn() }
  return { ...actual, discussionService: svc, default: svc }
})
vi.mock('@/services/shareService', async () => {
  const actual = await vi.importActual<object>('@/services/shareService')
  const svc = { inbox }
  return { ...actual, shareService: svc, default: svc }
})
vi.mock('@/services/fileService', () => ({ fileService: { stat: vi.fn().mockResolvedValue({ name: 'x' }) } }))
vi.mock('@/composables/useCapabilities', () => ({ useCapabilities: () => ({ features: { sharing: true } }) }))

import DashboardView from '@/views/DashboardView.vue'

function mountDash() {
  setActivePinia(createPinia())
  return mount(DashboardView, {
    global: {
      stubs: {
        AppNav: { template: '<nav />' },
        RouterLink: { name: 'RouterLink', props: ['to'], template: '<a><slot/></a>' },
      },
    },
  })
}

const refreshButton = (w: ReturnType<typeof mountDash>) =>
  w.findAll('button').find((b) => /Refresh/.test(b.text()))!

beforeEach(() => {
  vi.useFakeTimers()
  for (const f of [attention, activity, listReviews, listReviewsPage, inbox]) f.mockReset()
  listReviewsPage.mockResolvedValue({ reviews: [], truncated: false })
  attention.mockResolvedValue([])
  activity.mockResolvedValue([])
  listReviews.mockResolvedValue([])
  inbox.mockResolvedValue({ needsAttention: [], dropBoxes: [], active: [] })
})
afterEach(() => { vi.useRealTimers() })

describe('Dashboard Refresh (F10)', () => {
  it('loads Reviews and Sharing once when it opens', async () => {
    const w = mountDash()
    await flushPromises()
    expect(listReviews).toHaveBeenCalledTimes(1)      // as reviewer
    expect(listReviewsPage).toHaveBeenCalledTimes(1)  // as requester
    expect(inbox).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('Refresh reloads Reviews and Sharing too', async () => {
    const w = mountDash()
    await flushPromises()
    await refreshButton(w).trigger('click')
    await flushPromises()
    expect(listReviews).toHaveBeenCalledTimes(2)
    expect(listReviewsPage).toHaveBeenCalledTimes(2)
    expect(inbox).toHaveBeenCalledTimes(2)
    w.unmount()
  })

  it('the 30 s poll reloads Reviews but not Sharing', async () => {
    const w = mountDash()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(30_000)
    await flushPromises()
    expect(listReviews).toHaveBeenCalledTimes(2)
    expect(inbox).toHaveBeenCalledTimes(1)
    w.unmount()
  })

  it('the poll reloads Sharing once two minutes have passed', async () => {
    const w = mountDash()
    await flushPromises()
    await vi.advanceTimersByTimeAsync(120_000)
    await flushPromises()
    expect(inbox).toHaveBeenCalledTimes(2)
    w.unmount()
  })
})
