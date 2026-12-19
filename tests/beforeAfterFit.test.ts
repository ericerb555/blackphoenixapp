/**
 * Zooming OUT: fitting a whole photograph inside its pane.
 *
 * Eric, 2026-12-19: *"the before and after section needs an agent to build out
 * the two pictures so they work with the layout right now they are to zoomed in
 * and i cant change it"*.
 *
 * He was describing the arithmetic exactly. Zoom 1 meant `coverCrop` — the
 * largest centred crop that FILLS the pane — and the slider was `min={1}`, so
 * every value it could reach cropped in harder. On a side-by-side square the
 * panes are about 530×1080, and a 4:3 photograph off a phone keeps roughly 37%
 * of its width through that crop. Two thirds of the picture was gone before
 * anybody touched a control, and nothing in the tool could bring it back.
 *
 * What these pin is the part that would be invisible if it broke:
 *
 *   a photograph is never stretched, at any zoom — only cropped or matted
 *   the drawn picture never leaves its pane
 *   zoom 1 draws exactly what it drew before this existed
 *   the pair gets the same zoom, so the comparison is honest
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  containZoom,
  coverCrop,
  fitInPane,
  framedCrop,
  matchedFitFraming,
  MAX_ZOOM,
  NO_FRAMING,
} from '../src/app/lib/beforeAfterLayout.ts';

/** A side-by-side pane on a 1080 square, near enough. */
const PANE = { x: 24, y: 24, width: 516, height: 1032 };
const PHONE = { width: 4032, height: 3024 };   // 4:3 landscape
const UPRIGHT = { width: 3024, height: 4032 }; // 3:4 portrait

const aspect = (r: { width: number; height: number }) => r.width / r.height;

test('a photograph already the pane shape is already fitted', () => {
  assert.equal(containZoom({ width: 1000, height: 2000 }, { width: 500, height: 1000 }), 1);
});

test('the fit zoom says how much of a phone photo the fill crop was discarding', () => {
  const z = containZoom(PHONE, { width: PANE.width, height: PANE.height });
  /* cover keeps a full-height slice ~37% of the width; so does this number. */
  assert.ok(z > 0.3 && z < 0.4, `expected about 0.37, got ${z}`);
  const cover = coverCrop(PHONE, { width: PANE.width, height: PANE.height });
  assert.ok(Math.abs(cover.width / PHONE.width - z) < 0.01);
});

test('the fit zoom is never above 1 — there is no zooming out past the whole frame', () => {
  for (const src of [PHONE, UPRIGHT, { width: 1, height: 9000 }, { width: 9000, height: 1 }]) {
    const z = containZoom(src, { width: PANE.width, height: PANE.height });
    assert.ok(z > 0 && z <= 1, `${JSON.stringify(src)} gave ${z}`);
  }
});

test('at zoom 1 nothing changed: same crop, whole pane', () => {
  const fitted = fitInPane(PHONE, PANE, NO_FRAMING);
  assert.deepEqual(fitted.source, framedCrop(PHONE, { width: PANE.width, height: PANE.height }, NO_FRAMING));
  assert.deepEqual(fitted.dest, PANE);
});

test('at zoom 1 with no framing at all nothing changed either', () => {
  const fitted = fitInPane(PHONE, PANE, null);
  assert.deepEqual(fitted.dest, PANE);
  assert.deepEqual(fitted.source, coverCrop(PHONE, { width: PANE.width, height: PANE.height }));
});

test('zooming in still crops rather than shrinking', () => {
  const fitted = fitInPane(PHONE, PANE, { zoom: 3, offsetX: 0, offsetY: 0 });
  assert.deepEqual(fitted.dest, PANE);
  assert.ok(fitted.source.width < PHONE.width);
});

test('at the fit zoom the whole photograph is read', () => {
  const z = containZoom(PHONE, { width: PANE.width, height: PANE.height });
  const fitted = fitInPane(PHONE, PANE, { zoom: z, offsetX: 0, offsetY: 0 });
  assert.equal(fitted.source.x, 0);
  assert.equal(fitted.source.y, 0);
  assert.equal(fitted.source.width, PHONE.width);
  assert.equal(fitted.source.height, PHONE.height);
});

test('THE PHOTOGRAPH IS NEVER STRETCHED, at any zoom', () => {
  const z = containZoom(PHONE, { width: PANE.width, height: PANE.height });
  for (const zoom of [z, z + 0.05, 0.5, 0.75, 0.999, 1, 2, MAX_ZOOM]) {
    const fitted = fitInPane(PHONE, PANE, { zoom, offsetX: 0, offsetY: 0 });
    assert.ok(
      Math.abs(aspect(fitted.source) - aspect(fitted.dest)) < 0.02,
      `zoom ${zoom}: source ${aspect(fitted.source).toFixed(3)} vs dest ${aspect(fitted.dest).toFixed(3)}`,
    );
  }
});

test('the drawn picture never leaves its pane, at any zoom or offset', () => {
  const z = containZoom(UPRIGHT, { width: PANE.width, height: PANE.height });
  for (const zoom of [z, 0.6, 0.9, 1, 4]) {
    for (const offsetX of [-1, -0.4, 0, 0.4, 1]) {
      for (const offsetY of [-1, 0, 1]) {
        const { dest } = fitInPane(UPRIGHT, PANE, { zoom, offsetX, offsetY });
        assert.ok(dest.x >= PANE.x - 0.51, `x ${dest.x} < ${PANE.x}`);
        assert.ok(dest.y >= PANE.y - 0.51, `y ${dest.y} < ${PANE.y}`);
        assert.ok(dest.x + dest.width <= PANE.x + PANE.width + 0.51, 'runs off the right');
        assert.ok(dest.y + dest.height <= PANE.y + PANE.height + 0.51, 'runs off the bottom');
      }
    }
  }
});

test('a zoom below the fit point is pulled up to it rather than drawing a speck', () => {
  const z = containZoom(PHONE, { width: PANE.width, height: PANE.height });
  const silly = fitInPane(PHONE, PANE, { zoom: 0.001, offsetX: 0, offsetY: 0 });
  const floored = fitInPane(PHONE, PANE, { zoom: z, offsetX: 0, offsetY: 0 });
  assert.deepEqual(silly.dest, floored.dest);
});

test('the cell comes back untouched so the renderer knows what to matte', () => {
  const z = containZoom(PHONE, { width: PANE.width, height: PANE.height });
  for (const zoom of [z, 1, 5]) {
    assert.deepEqual(fitInPane(PHONE, PANE, { zoom, offsetX: 0, offsetY: 0 }).cell, PANE);
  }
});

test('a fitted pane really does leave space — this is the whole point', () => {
  const z = containZoom(PHONE, { width: PANE.width, height: PANE.height });
  const { dest } = fitInPane(PHONE, PANE, { zoom: z, offsetX: 0, offsetY: 0 });
  assert.ok(dest.height < PANE.height, 'a landscape photo in a tall pane must leave bands');
  assert.ok(Math.abs(dest.width - PANE.width) < 1, 'and should touch the sides');
});

test('both photographs get the same zoom, and the smaller of the two fits', () => {
  const pane = { width: PANE.width, height: PANE.height };
  const { before, after } = matchedFitFraming(PHONE, UPRIGHT, pane, pane);
  assert.equal(before.zoom, after.zoom);
  assert.equal(
    before.zoom,
    Math.min(containZoom(PHONE, pane), containZoom(UPRIGHT, pane)),
  );
  /* At that shared zoom neither is cut off. */
  for (const [src, framing] of [[PHONE, before], [UPRIGHT, after]] as const) {
    const fitted = fitInPane(src, PANE, framing);
    assert.equal(fitted.source.width, src.width);
    assert.equal(fitted.source.height, src.height);
  }
});

test('matched framing centres rather than guessing a position', () => {
  const pane = { width: PANE.width, height: PANE.height };
  const { before, after } = matchedFitFraming(PHONE, PHONE, pane, pane);
  assert.equal(before.offsetX, 0);
  assert.equal(before.offsetY, 0);
  assert.equal(after.offsetX, 0);
  assert.equal(after.offsetY, 0);
});

test('two identical photographs in identical panes need no matting', () => {
  const square = { x: 0, y: 0, width: 1080, height: 1080 };
  const z = containZoom({ width: 2000, height: 2000 }, { width: 1080, height: 1080 });
  assert.equal(z, 1);
  const fitted = fitInPane({ width: 2000, height: 2000 }, square, { zoom: z, offsetX: 0, offsetY: 0 });
  assert.deepEqual(fitted.dest, square);
});
