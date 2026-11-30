// GroupTaste tests: the movie night rules, with no database, AI or network.
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GroupTaste } from '../services/groupTaste.js';

test('genres liked by the most people come first, the rest are the fallback', () => {
  const plan = GroupTaste.combine([
    { liked: ['comedy', 'animation'], avoided: [] },
    { liked: ['comedy'], avoided: [] },
    { liked: ['action'], avoided: [] },
  ]);
  assert.deepEqual(plan, { vetoed: [], top: ['comedy'], rest: ['action', 'animation'] });
});

test('a tie for the most votes keeps every tied genre in the top group, in a fixed order', () => {
  const plan = GroupTaste.combine([
    { liked: ['drama'], avoided: [] },
    { liked: ['comedy'], avoided: [] },
  ]);
  assert.deepEqual(plan.top, ['comedy', 'drama']);
  assert.deepEqual(plan.rest, []);
});

test("one person's avoid vetoes a genre for everyone, even if everyone else likes it", () => {
  const plan = GroupTaste.combine([
    { liked: ['horror', 'comedy'], avoided: [] },
    { liked: ['horror'], avoided: [] },
    { liked: ['comedy'], avoided: ['horror'] },
  ]);
  assert.deepEqual(plan.vetoed, ['horror']);
  assert.deepEqual(plan.top, ['comedy']);
  assert.ok(![...plan.top, ...plan.rest].includes('horror'));
});

test('a person counts once per genre, and people with no taste do not change the result', () => {
  const plan = GroupTaste.combine([
    { liked: ['comedy', 'comedy'], avoided: [] },
    { liked: [], avoided: [] },
  ]);
  assert.deepEqual(plan, { vetoed: [], top: ['comedy'], rest: [] });
});

test('when everything liked is vetoed, nothing is left to search for', () => {
  const plan = GroupTaste.combine([
    { liked: ['horror'], avoided: [] },
    { liked: ['comedy'], avoided: ['horror', 'comedy'] },
  ]);
  assert.deepEqual(plan, { vetoed: ['comedy', 'horror'], top: [], rest: [] });
});
