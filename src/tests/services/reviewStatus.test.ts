// F11: one label map for a review's state.
import { describe, it, expect } from 'vitest'
import { reviewStatusLabel } from '@/services/reviewStatus'

const r = (status: string, outcome: string | null = null) => ({ status, outcome }) as never

describe('reviewStatusLabel', () => {
  it.each([
    [r('requested'), 'Requested'],
    [r('acknowledged'), 'Acknowledged'],
    [r('approved'), 'Approved'],
    [r('rejected', 'changes'), 'Changes requested'],
    [r('rejected', 'rejected'), 'Rejected'],
    [r('rejected'), 'Rejected'],
    [r('declined'), 'Declined'],
    // Older records, from the legacy /complete outcome form.
    [r('completed', 'approved'), 'Approved'],
    [r('completed', 'changes'), 'Changes requested'],
    [r('completed'), 'Completed'],
  ])('%o -> %s', (rev, label) => {
    expect(reviewStatusLabel(rev)).toBe(label)
  })
})
