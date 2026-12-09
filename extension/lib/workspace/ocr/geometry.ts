// Plane geometry for the text detector: convex hulls and minimum-area rectangles.

export interface Pt {
  x: number;
  y: number;
}

/** A rotated rectangle scaled into image space, so a parallelogram in general: full side vectors u and v around a center. */
export interface Quad {
  center: Pt;
  u: Pt;
  v: Pt;
}

export interface Rect {
  center: Pt;
  /** Unit axes. */
  e1: Pt;
  e2: Pt;
  /** Half extents along e1 and e2. */
  h1: number;
  h2: number;
}

export function quadCorners({ center: c, u, v }: Quad): [Pt, Pt, Pt, Pt] {
  const at = (su: number, sv: number): Pt => ({ x: c.x + (su * u.x) / 2 + (sv * v.x) / 2, y: c.y + (su * u.y) / 2 + (sv * v.y) / 2 });
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
}

export function quadBounds(quad: Quad): { x0: number; y0: number; x1: number; y1: number } {
  const corners = quadCorners(quad);
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Andrew's monotone chain; the hull comes out without repeating its first point. */
export function convexHull(input: readonly Pt[]): Pt[] {
  const sorted = [...input].sort((a, b) => a.x - b.x || a.y - b.y);
  const pts = sorted.filter((p, i) => i === 0 || p.x !== sorted[i - 1]!.x || p.y !== sorted[i - 1]!.y);
  if (pts.length < 3) return pts;
  const hull: Pt[] = [];
  for (const p of pts) {
    while (hull.length >= 2 && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, p) <= 0) hull.pop();
    hull.push(p);
  }
  const lower = hull.length + 1;
  for (let i = pts.length - 2; i >= 0; i -= 1) {
    const p = pts[i]!;
    while (hull.length >= lower && cross(hull[hull.length - 2]!, hull[hull.length - 1]!, p) <= 0) hull.pop();
    hull.push(p);
  }
  hull.pop();
  return hull;
}

/** The rectangle of least area that holds every point; null for no points. */
export function minAreaRect(points: readonly Pt[]): Rect | null {
  const hull = convexHull(points);
  if (hull.length === 0) return null;
  const axes: Pt[] = [];
  if (hull.length >= 3) {
    hull.forEach((a, i) => {
      const b = hull[(i + 1) % hull.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (length > 0) axes.push({ x: dx / length, y: dy / length });
    });
  }
  if (axes.length === 0) axes.push({ x: 1, y: 0 });
  let best: { area: number; e1: Pt; e2: Pt; a0: number; a1: number; b0: number; b1: number } | null = null;
  for (const e1 of axes) {
    const e2 = { x: -e1.y, y: e1.x };
    let a0 = Infinity;
    let a1 = -Infinity;
    let b0 = Infinity;
    let b1 = -Infinity;
    for (const p of hull) {
      const s = p.x * e1.x + p.y * e1.y;
      const t = p.x * e2.x + p.y * e2.y;
      a0 = Math.min(a0, s);
      a1 = Math.max(a1, s);
      b0 = Math.min(b0, t);
      b1 = Math.max(b1, t);
    }
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area) best = { area, e1, e2, a0, a1, b0, b1 };
  }
  if (!best) return null;
  const { e1, e2, a0, a1, b0, b1 } = best;
  const ma = (a0 + a1) / 2;
  const mb = (b0 + b1) / 2;
  return {
    center: { x: ma * e1.x + mb * e2.x, y: ma * e1.y + mb * e2.y },
    e1, e2, h1: (a1 - a0) / 2, h2: (b1 - b0) / 2,
  };
}
