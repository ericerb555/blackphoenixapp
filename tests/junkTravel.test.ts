/**
 * Reading a postcode, and measuring the drive.
 *
 * The network half of `junkTravel.ts` is not tested here — it calls a geocoder,
 * and a test that needs Nominatim to be up is a test that fails for reasons
 * that have nothing to do with this code. What is pinned is the part that
 * decides money: whether a postcode is accepted at all, and the distance
 * arithmetic the travel charge multiplies.
 *
 * `readZip` is the gate. It returning something for input that is not a
 * postcode is how a typo becomes a charge for a drive to the wrong state.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readZip, milesBetween } from '../supabase/functions/server/junkTravel.ts';

test('five digits is a postcode', () => {
  assert.equal(readZip('03079'), '03079');
  assert.equal(readZip(' 03079 '), '03079');
  assert.equal(readZip(3079), null, 'a number drops the leading zero before we ever see it');
});

test('ZIP+4 is trimmed to the five that name the postcode', () => {
  assert.equal(readZip('03079-1234'), '03079');
  assert.equal(readZip('030791234'), '03079');
});

test('anything that is not a postcode is nothing, not a guess', () => {
  for (const bad of ['', '   ', 'NH', '0307', '030', '1234567', 'abcde', null, undefined, {}]) {
    assert.equal(readZip(bad as any), null, `${JSON.stringify(bad)} should not read as a postcode`);
  }
});

/*
 * A degree of latitude is 69.0 miles anywhere on earth — an external fact, not
 * a number read back out of the implementation, which is the only kind worth
 * asserting about a distance function.
 */
test('a degree of latitude is sixty-nine miles', () => {
  const miles = milesBetween({ lat: 42, lon: -71 }, { lat: 43, lon: -71 });
  assert.ok(Math.abs(miles - 69) < 0.2, `got ${miles}`);
});

test('a postcode is no distance from itself', () => {
  assert.equal(milesBetween({ lat: 42.779, lon: -71.263 }, { lat: 42.779, lon: -71.263 }), 0);
});

test('distance does not care which way round it is asked', () => {
  const yard = { lat: 42.7791658, lon: -71.2631078 };
  const boston = { lat: 42.3601, lon: -71.0589 };
  assert.equal(milesBetween(yard, boston), milesBetween(boston, yard));
});

/*
 * Salem, New Hampshire to Boston is a drive everybody in the office knows: a
 * little over 30 miles of road. Great-circle is shorter, so anything outside
 * this band means the formula or the units are wrong.
 */
test('the yard to Boston comes out around thirty miles', () => {
  const miles = milesBetween(
    { lat: 42.7791658, lon: -71.2631078 },
    { lat: 42.3601, lon: -71.0589 },
  );
  assert.ok(miles > 28 && miles < 33, `got ${miles}`);
});
