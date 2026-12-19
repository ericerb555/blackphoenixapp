/**
 * A saved before-and-after design comes back as the design that was saved.
 *
 * Eric, 2026-12-15, on the creator keeping only a flattened PNG: *"build
 * that"*. The spec is now stored beside the picture, and the thing that can go
 * wrong is specific: `cleanDesign` whitelists what survives, so any field it
 * does not know about is a field the creator silently does not get back. A
 * design that half-restores is worse than one that refuses, because nothing on
 * screen says which half is missing.
 *
 * THE DRIFT TEST IS THE POINT. The server's allowed layouts, sizes and anchors
 * are a copy of the client's types — they have to be, because one runs in Deno
 * on the edge and the other is a browser module. The first draft of that copy,
 * written from memory, invented three layouts and a size and dropped `anchor`
 * altogether, which would have put every logo back in the default corner. So
 * the first assertions here read both sides and compare them: add a layout to
 * `beforeAfterLayout.ts` and this fails until the server learns it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { ANCHORS } from '../src/app/lib/beforeAfterPlacement.ts';
import {
  DESIGN_ANCHORS,
  DESIGN_LAYOUTS,
  DESIGN_SIZES,
  cleanDesign,
  cleanPlacement,
  cleanFraming,
  cleanSrc,
} from '../supabase/functions/server/beforeAfterDesign.ts';

/* The layout and size unions are types, so they are read from the source. The
   anchors are a real exported array, so those are compared directly. */
function unionValues(name: string): string[] {
  const src = readFileSync('src/app/lib/beforeAfterLayout.ts', 'utf8');
  const start = src.indexOf(`export type ${name} =`);
  assert.notEqual(start, -1, `${name} is not exported from beforeAfterLayout.ts`);
  const body = src.slice(start, src.indexOf(';', start));
  return [...body.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
}

test('the server knows every layout the client can produce', () => {
  assert.deepEqual([...DESIGN_LAYOUTS].sort(), unionValues('BeforeAfterLayout').sort());
});

test('the server knows every export size the client can produce', () => {
  assert.deepEqual([...DESIGN_SIZES].sort(), unionValues('BeforeAfterSize').sort());
});

test('the server knows every anchor the placement controls can set', () => {
  assert.deepEqual([...DESIGN_ANCHORS].sort(), [...ANCHORS].sort());
});

test('a complete design survives the round trip unchanged', () => {
  const saved = {
    layout: 'luxury',
    size: 'story',
    beforeSrc: 'https://example.supabase.co/storage/before.jpg?token=abc',
    afterSrc: 'https://example.supabase.co/storage/after.jpg?token=def',
    beforeFraming: { zoom: 1.8, offsetX: -0.3, offsetY: 0.2 },
    afterFraming: { zoom: 2.4, offsetX: 0.1, offsetY: -0.4 },
    beforeLabel: 'BEFORE',
    afterLabel: 'AFTER THE REBUILD',
    showLabels: true,
    showBrand: false,
    freeLogo: true,
    overlayText: 'Bathroom rebuilt in nine days',
    projectNote: 'Shower valve moved to the left wall; homeowner supplied tile.',
    logoPlacement: { anchor: 'bottom-right', scale: 0.18, offsetX: -0.02, offsetY: -0.03 },
    textPlacement: { anchor: 'bottom-center', scale: 0.8, offsetX: 0, offsetY: -0.08 },
    bannerPlacement: { anchor: 'top-center', scale: 0.6, offsetX: 0, offsetY: 0.04 },
    bannerName: 'winter-offer.png',
  };
  assert.deepEqual(cleanDesign(saved), saved);
});

test('an unknown layout or size falls back instead of reaching the renderer', () => {
  const d = cleanDesign({ layout: 'stacked', size: 'landscape' });
  assert.equal(d.layout, 'side-by-side');
  assert.equal(d.size, 'square');
});

test('a placement without a usable anchor is dropped, not half-kept', () => {
  assert.equal(cleanPlacement({ scale: 0.2, offsetX: 0, offsetY: 0 }), null);
  assert.equal(cleanPlacement({ anchor: 'middle-nowhere', scale: 0.2 }), null);
  assert.equal(cleanPlacement(null), null);
});

test('a placement scale never reaches zero, which would draw nothing', () => {
  assert.equal(cleanPlacement({ anchor: 'top-left', scale: 0 })!.scale, 0.01);
  assert.equal(cleanPlacement({ anchor: 'top-left', scale: 9 })!.scale, 1);
  assert.equal(cleanPlacement({ anchor: 'top-left', scale: 'wide' })!.scale, 0.2);
});

test('a fitted framing survives the save that was built for it', () => {
  /* The floor here was 1 until 2026-12-19, which would have stored every
     zoomed-out design as a filled one and handed it back cropped. */
  assert.equal(cleanFraming({ zoom: 0.37 })!.zoom, 0.37);
  assert.equal(cleanFraming({ zoom: 0.05 })!.zoom, 0.05);
});

test('a framing zoom still refuses values that would draw nothing', () => {
  assert.equal(cleanFraming({ zoom: 0 })!.zoom, 0.05);
  assert.equal(cleanFraming({ zoom: -4 })!.zoom, 0.05);
  assert.equal(cleanFraming({ zoom: 99 })!.zoom, 8);
  assert.equal(cleanFraming({})!.zoom, 1);
});

test('an offset dragged off the picture is pulled back, not discarded', () => {
  const f = cleanFraming({ zoom: 2, offsetX: 3, offsetY: -3 })!;
  assert.equal(f.offsetX, 1);
  assert.equal(f.offsetY, -1);
});

test('only https photograph addresses are stored', () => {
  assert.equal(cleanSrc('https://example.supabase.co/x.jpg'), 'https://example.supabase.co/x.jpg');
  assert.equal(cleanSrc('http://example.com/x.jpg'), '');
  assert.equal(cleanSrc('data:image/png;base64,AAAA'), '');
  assert.equal(cleanSrc('javascript:alert(1)'), '');
  assert.equal(cleanSrc(`https://example.com/${'a'.repeat(2100)}.jpg`), '');
  assert.equal(cleanSrc(undefined), '');
});

test('the labels and notes are capped and flattened to one line', () => {
  const d = cleanDesign({
    beforeLabel: 'B'.repeat(80),
    overlayText: 'two\nlines   with    space',
    projectNote: 'n'.repeat(3000),
  });
  assert.equal(d.beforeLabel.length, 40);
  assert.equal(d.overlayText, 'two lines with space');
  assert.equal(d.projectNote.length, 2000);
});

test('the toggles default to on, because that is what the creator opens with', () => {
  const d = cleanDesign({});
  assert.equal(d.showLabels, true);
  assert.equal(d.showBrand, true);
  assert.equal(d.freeLogo, false);
});

test('a design with no photographs is still a shape, so the route can refuse it', () => {
  const d = cleanDesign({ layout: 'collage' });
  assert.equal(d.beforeSrc, '');
  assert.equal(d.afterSrc, '');
  assert.equal(d.layout, 'collage');
});
