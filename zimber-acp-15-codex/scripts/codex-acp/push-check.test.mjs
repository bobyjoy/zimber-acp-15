import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hitsOf, main, secretsOf } from './push-check.mjs'

const made = (p, n) => p + 'a1'.repeat(n)
test('settings: long secret values are taken, public and short ones are not', () => {
  const s = secretsOf(['A_KEY=' + made('x', 10), 'NEXT_PUBLIC_A_KEY=' + made('y', 10), 'T_SITE_KEY=' + made('w', 10), 'B_KEY=short', 'NAME=' + made('z', 10), 'C_TOKEN="' + made('q', 10) + '"'].join('\n'))
  assert.deepEqual(s.map((x) => x[0]), ['A_KEY', 'C_TOKEN'])
  assert.ok(!s[1][1].includes('"'))
})
test('a file that is only a token counts under its own name', () => assert.equal(secretsOf(made('t', 12) + '\n', 'C:/x/.service-pat')[0][0], '.service-pat'))
test('a stored value and a known pattern are both found, and the value is not in the answer', () => {
  const v = made('v', 12), hits = hitsOf(`x=${v} ${made('sk_' + 'live_', 12)}`, [['B_SECRET', v]])
  assert.deepEqual(hits, ['Stripe live key', 'value of B_SECRET'])
  assert.ok(!hits.join().includes(v))
})
test('ordinary text has no hit', () => assert.deepEqual(hitsOf('sk-test eyJ hello AIza', [['K', made('k', 12)]]), []))
test('nothing between the two ends is no reason to stop', async () => assert.equal(await main(['--from', 'HEAD', '--to', 'HEAD']), 0))
