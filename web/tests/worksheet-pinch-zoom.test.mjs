import assert from "node:assert/strict";
import test from "node:test";
import {
  clampWorksheetZoom,
  getAnchorScrollDelta,
  getBoardAnchor,
  getGestureZoom,
  getPinchGeometry,
  getPinchZoom,
  getWheelZoom,
} from "../lib/worksheet-pinch-zoom.ts";

test("two touches provide a midpoint and distance", () => {
  assert.deepEqual(getPinchGeometry({ x: 10, y: 20 }, { x: 40, y: 60 }), {
    center: { x: 25, y: 40 },
    distance: 50,
  });
});

test("trackpad pinch and Ctrl+wheel zoom smoothly in both directions", () => {
  const zoomIn = getWheelZoom(1, -10, 0, 600);
  assert.ok(zoomIn > 1);
  assert.ok(Math.abs(getWheelZoom(zoomIn, 10, 0, 600) - 1) < 1e-10);
  assert.ok(getWheelZoom(1, 0.1, 0, 600) < 1);
  assert.equal(getWheelZoom(1, -2, 1, 600), getWheelZoom(1, -32, 0, 600));
  assert.equal(getWheelZoom(1, -1, 2, 600), getWheelZoom(1, -100, 0, 600));
  assert.equal(getGestureZoom(2, 2), 3);
  assert.equal(getGestureZoom(1, 0.1), 0.5);
});

test("pinch zoom scales from the gesture start and respects board limits", () => {
  assert.equal(getPinchZoom(1.5, 100, 150), 2.25);
  assert.equal(getPinchZoom(1.5, 100, 50), 0.75);
  assert.equal(getPinchZoom(2, 100, 300), 3);
  assert.equal(getPinchZoom(1, 100, 10), 0.5);
  assert.equal(clampWorksheetZoom(1.234), 1.23);
});

test("zoom and moving both fingers preserve the touched board location", () => {
  const anchor = getBoardAnchor({ x: 150, y: 100 }, {
    left: 50, top: 0, width: 400, height: 400,
  });
  assert.deepEqual(anchor, { x: 0.25, y: 0.25 });
  assert.deepEqual(getAnchorScrollDelta(anchor, { x: 170, y: 120 }, {
    left: 50, top: 0, width: 800, height: 800,
  }), { x: 80, y: 80 });
});
