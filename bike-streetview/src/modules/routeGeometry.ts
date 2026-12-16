import type { Route, RoutePoint } from "../types";

export type RouteCoordinate = {
  lat: number;
  lng: number;
  elevation?: number;
};

const EARTH_RADIUS_METERS = 6_371_000;
const METERS_PER_DEGREE_LAT = 111_320;
/** 標高の平滑化: この間隔で前後を見て重み付き平均する [m] */
const ELEVATION_SMOOTHING_STEP_METERS = 50;
/** 標高の平滑化: 前後に見るステップ数 */
const ELEVATION_SMOOTHING_RADIUS = 2;
/** 元の線からこの距離以上ずれる頂点は必ず残す [m] */
const VERTEX_TOLERANCE_METERS = 0.5;
/** これ以上向きが変わる頂点は、直前まで手前の道の向きを保つ [deg] */
const CORNER_HEADING_DEGREES = 15;
/** 曲がり角の手前で、向きが変わり始める位置 [m] */
const CORNER_LEAD_METERS = 5;
/** 残した頂点にこれより近い等間隔の点は省く [m] */
const MIN_POINT_SPACING_METERS = 1;
const MAX_ABSOLUTE_GRADE = 12;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

function elevationOf(coordinate: RouteCoordinate): number {
  return coordinate.elevation ?? 0;
}

function distanceBetween(a: RouteCoordinate, b: RouteCoordinate): number {
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = toRadians(b.lng - a.lng);
  const sinLat = Math.sin(deltaLat / 2);
  const sinLng = Math.sin(deltaLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(h));
}

function headingBetween(a: RouteCoordinate, b: RouteCoordinate): number {
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const deltaLng = toRadians(b.lng - a.lng);
  const y = Math.sin(deltaLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);
  return (toDegrees(Math.atan2(y, x)) + 360) % 360;
}

function interpolate(
  a: RouteCoordinate,
  b: RouteCoordinate,
  ratio: number
): Required<RouteCoordinate> {
  return {
    lat: a.lat + (b.lat - a.lat) * ratio,
    lng: a.lng + (b.lng - a.lng) * ratio,
    elevation:
      elevationOf(a) + (elevationOf(b) - elevationOf(a)) * ratio,
  };
}

function headingChange(a: number, b: number): number {
  return Math.abs(((b - a + 540) % 360) - 180);
}

/** 点pから線分abまでの距離 [m]（近距離用の平面近似） */
function distanceToSegment(
  p: RouteCoordinate,
  a: RouteCoordinate,
  b: RouteCoordinate
): number {
  const lngScale = METERS_PER_DEGREE_LAT * Math.cos(toRadians(p.lat));
  const ax = (a.lng - p.lng) * lngScale;
  const ay = (a.lat - p.lat) * METERS_PER_DEGREE_LAT;
  const dx = (b.lng - a.lng) * lngScale;
  const dy = (b.lat - a.lat) * METERS_PER_DEGREE_LAT;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq > 0 ? Math.min(Math.max(-(ax * dx + ay * dy) / lengthSq, 0), 1) : 0;
  return Math.hypot(ax + dx * t, ay + dy * t);
}

/**
 * 線の形を保つのに必要な頂点の添字を返す（Douglas-Peucker法）。
 * 細かな揺れは省き、曲がり角は残す。
 */
function shapeVertexIndexes(coordinates: RouteCoordinate[]): number[] {
  const keep = new Set([0, coordinates.length - 1]);
  const stack: Array<[number, number]> = [[0, coordinates.length - 1]];
  for (let range = stack.pop(); range; range = stack.pop()) {
    const [start, end] = range;
    let farthest = -1;
    let maxOffset = VERTEX_TOLERANCE_METERS;
    for (let index = start + 1; index < end; index++) {
      const offset = distanceToSegment(
        coordinates[index],
        coordinates[start],
        coordinates[end]
      );
      if (offset > maxOffset) {
        maxOffset = offset;
        farthest = index;
      }
    }
    if (farthest < 0) continue;
    keep.add(farthest);
    stack.push([start, farthest], [farthest, end]);
  }
  return [...keep].sort((a, b) => a - b);
}

/** 昇順のvaluesで、value以下となる最後の添字（区間の始点）を返す */
function segmentIndexAt(values: number[], value: number): number {
  let low = 0;
  let high = values.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (values[middle] <= value) low = middle;
    else high = middle;
  }
  return low;
}

/** 点の密度に左右されないよう、距離を基準に標高を平滑化する */
function smoothedElevationAt(
  elevationAt: (distance: number) => number,
  distance: number,
  totalDistance: number
): number {
  let weightedElevation = 0;
  let totalWeight = 0;
  for (
    let offset = -ELEVATION_SMOOTHING_RADIUS;
    offset <= ELEVATION_SMOOTHING_RADIUS;
    offset++
  ) {
    // 端では範囲外を省かず端の値を使う（省くと重みが急に変わり、標高が段になる）
    const target = Math.min(
      Math.max(distance + offset * ELEVATION_SMOOTHING_STEP_METERS, 0),
      totalDistance
    );
    const weight = ELEVATION_SMOOTHING_RADIUS + 1 - Math.abs(offset);
    weightedElevation += elevationAt(target) * weight;
    totalWeight += weight;
  }
  return weightedElevation / totalWeight;
}

function sampleRoute(
  coordinates: RouteCoordinate[],
  intervalMeters: number
): RoutePoint[] {
  const cumulativeDistances = [0];
  for (let index = 1; index < coordinates.length; index++) {
    cumulativeDistances.push(
      cumulativeDistances[index - 1] +
        distanceBetween(coordinates[index - 1], coordinates[index])
    );
  }
  const totalDistance = cumulativeDistances[cumulativeDistances.length - 1];

  const vertexIndexes = shapeVertexIndexes(coordinates);
  const vertexDistances = vertexIndexes.map(
    (index) => cumulativeDistances[index]
  );
  const segmentHeadings = vertexIndexes
    .slice(1)
    .map((vertex, index) =>
      headingBetween(coordinates[vertexIndexes[index]], coordinates[vertex])
    );

  // 形を決める点: 頂点と、曲がり角の少し手前
  const shapeDistances = [0];
  for (let index = 1; index < vertexDistances.length; index++) {
    const distance = vertexDistances[index];
    const isCorner =
      index < segmentHeadings.length &&
      headingChange(segmentHeadings[index - 1], segmentHeadings[index]) >=
        CORNER_HEADING_DEGREES;
    if (isCorner) {
      const segmentLength = distance - vertexDistances[index - 1];
      shapeDistances.push(
        distance - Math.min(CORNER_LEAD_METERS, segmentLength / 2)
      );
    }
    shapeDistances.push(distance);
  }

  // 形を決める点の間を、等間隔の点で埋める
  const targetDistances: number[] = [];
  let nextGrid = intervalMeters;
  for (const shapeDistance of shapeDistances) {
    while (nextGrid < shapeDistance - MIN_POINT_SPACING_METERS) {
      if (
        nextGrid - targetDistances[targetDistances.length - 1] >=
        MIN_POINT_SPACING_METERS
      ) {
        targetDistances.push(nextGrid);
      }
      nextGrid += intervalMeters;
    }
    if (
      targetDistances.length === 0 ||
      shapeDistance > targetDistances[targetDistances.length - 1]
    ) {
      targetDistances.push(shapeDistance);
    }
  }

  const positionAt = (distance: number) => {
    const index = segmentIndexAt(cumulativeDistances, distance);
    const start = cumulativeDistances[index];
    const length = cumulativeDistances[index + 1] - start;
    return interpolate(
      coordinates[index],
      coordinates[index + 1],
      length > 0 ? (distance - start) / length : 0
    );
  };
  const elevationAt = (distance: number) =>
    smoothedElevationAt(
      (target) => positionAt(target).elevation,
      distance,
      totalDistance
    );
  const gradeSpan = ELEVATION_SMOOTHING_RADIUS * ELEVATION_SMOOTHING_STEP_METERS;

  return targetDistances.map((distance) => {
    const gradeStart = Math.max(0, distance - gradeSpan);
    const gradeEnd = Math.min(totalDistance, distance + gradeSpan);
    const rawGrade =
      gradeEnd > gradeStart
        ? ((elevationAt(gradeEnd) - elevationAt(gradeStart)) /
            (gradeEnd - gradeStart)) *
          100
        : 0;
    return {
      ...positionAt(distance),
      elevation: elevationAt(distance),
      distance,
      grade: Math.max(
        -MAX_ABSOLUTE_GRADE,
        Math.min(MAX_ABSOLUTE_GRADE, rawGrade)
      ),
      // 頂点では、曲がった先の道の向きにする
      heading: segmentHeadings[segmentIndexAt(vertexDistances, distance)],
    };
  });
}

/**
 * 座標列からルートを作る。intervalMetersごとの点に加えて、
 * 元の線の曲がり角を残す（等間隔の点だけでは角が削れ、道路から外れるため）。
 */
export function buildRouteFromCoordinates(
  name: string,
  coordinates: RouteCoordinate[],
  intervalMeters = 50
): Route {
  if (coordinates.length < 2) {
    throw new Error("ルート座標が2点未満です");
  }

  return {
    name,
    intervalMeters,
    points: sampleRoute(coordinates, intervalMeters),
  };
}
