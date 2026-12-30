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
