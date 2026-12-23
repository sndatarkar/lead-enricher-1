import { test } from 'node:test';
import assert from 'node:assert';
import { dailyCap } from '../outreach/policy.mjs';

test('dailyCap follows 20/40/70/100 by days sent', () => {
  assert.deepEqual([0, 2, 3, 6, 7, 10, 11, 99].map(dailyCap), [20, 20, 40, 40, 70, 70, 100, 100]);
});
