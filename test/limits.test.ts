import { describe, expect, it } from 'vitest'
import { backAt, dailyLimit, nextDay } from '../src/lib/gemini'

const at = (iso: string) => Date.parse(iso)
const now = at('2027-01-01T20:00:00Z')
describe('the daily limit', () => {
  const quota = (...all: [string, string][]) => JSON.stringify({ error: { code: 429, details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: all.map(([quotaId, quotaValue]) => ({ quotaMetric: 'generate_content_free_tier_requests', quotaId, quotaDimensions: { model: 'x' }, quotaValue })) }] } })
  it('is read from what Google says, and not mixed up with the others', () => {
    expect(dailyLimit(quota(['GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '5'], ['GenerateRequestsPerDayPerProjectPerModel-FreeTier', '20']))).toBe(20)
    expect(dailyLimit(quota(['GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '5']))).toBeUndefined()
    expect(dailyLimit(quota(['GenerateContentInputTokensPerDay-FreeTier', '250000']))).toBeUndefined()
    expect(dailyLimit('Quota exceeded')).toBeUndefined()
    // Word for word what Google answered in January 2027, apart from the numbers.
    const said = (what: string) => `{"error":{"message":"Rate limit exceeded for model gemini-3.5-flash-lite (limit: ${what} on Free Tier). Please retry in 25s or upgrade your tier at https://aistudio.google.com/rate-limit.","code":"too_many_requests"}}`
    expect(dailyLimit(said('250000 input tokens per minute'))).toBeUndefined()
    expect(backAt(said('250000 input tokens per minute'), 0, now)).toBe(now + 26_000)
    expect(dailyLimit(said('500 requests per day'))).toBe(500)
    expect(backAt(said('500 requests per day'), 0, now)).toBe(nextDay(now))
  })
})
describe('when a limit comes back', () => {
  it('is midnight in California for the daily one, in winter and summer', () => {
    expect(nextDay(now)).toBe(at('2027-01-02T08:02:00Z'))
    expect(nextDay(at('2027-07-01T06:59:00Z'))).toBe(at('2027-07-01T07:02:00Z'))
    expect(backAt('"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier", "retryDelay": "34s"', 0, now)).toBe(nextDay(now))
  })
  it('is the time Google gives for the short ones', () => {
    expect(backAt('"retryDelay": "34s"', 0, now)).toBe(now + 35_000)
    expect(backAt('Please retry in 1h2m3.5s.', 0, now)).toBe(now + 1000 + 3_723_500)
    expect(backAt('Please retry in 250ms', 0, now)).toBe(now + 1250)
  })
  it('is tried less and less often when Google gives no time', () => {
    expect([0, 1, 2, 3, 9].map((n) => (backAt('Resource has been exhausted', n, now) - now) / 60_000)).toEqual([1, 5, 30, 60, 60])
    expect(backAt('', 9, at('2027-01-02T07:50:00Z'))).toBe(at('2027-01-02T08:02:00Z'))
  })
})
