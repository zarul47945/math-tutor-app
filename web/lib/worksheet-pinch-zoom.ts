export type PinchPoint = { x: number; y: number };

type BoardBounds = { left: number; top: number; width: number; height: number };

export function getPinchGeometry(first: PinchPoint, second: PinchPoint) {
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(second.x - first.x, second.y - first.y),
  };
}

export function clampWorksheetZoom(zoom: number) {
  return Math.min(3, Math.max(0.5, Number(zoom.toFixed(2))));
}

export function getPinchZoom(startZoom: number, startDistance: number, distance: number) {
  return clampWorksheetZoom(startZoom * distance / Math.max(8, startDistance));
}

export function getWheelZoom(zoom: number, deltaY: number, deltaMode: number, pageHeight: number) {
  const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? pageHeight : 1);
  const boundedPixels = Math.max(-100, Math.min(100, pixels));
  // Keep sub-percent changes between wheel events instead of rounding them away.
  return getGestureZoom(zoom, Math.exp(-boundedPixels * 0.0025));
}

export function getGestureZoom(zoom: number, scale: number) {
  return Math.min(3, Math.max(0.5, zoom * scale));
}

export function getBoardAnchor(center: PinchPoint, bounds: BoardBounds): PinchPoint {
  return {
    x: (center.x - bounds.left) / bounds.width,
    y: (center.y - bounds.top) / bounds.height,
  };
}

export function getAnchorScrollDelta(
  anchor: PinchPoint,
  center: PinchPoint,
  bounds: BoardBounds,
): PinchPoint {
  return {
    x: bounds.left + anchor.x * bounds.width - center.x,
    y: bounds.top + anchor.y * bounds.height - center.y,
  };
}
