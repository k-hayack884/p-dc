import { describe, expect, it } from "vitest";
import { buildRouteFromCoordinates } from "./routeGeometry";
import { getPointAtDistance } from "./routeSampler";
import { isNearTurn, projectOntoRoute } from "./streetViewController";

/** ローカル座標（東x[m]・北y[m]）→ 緯度経度 */
function local(x: number, y: number, elevation = 0) {
  const lngScale = 111_320 * Math.cos((34.7 * Math.PI) / 180);
  return { lat: 34.7 + y / 111_320, lng: 135.5 + x / lngScale, elevation };
}

describe("buildRouteFromCoordinates", () => {
  it("指定間隔で再サンプリングする", () => {
    const route = buildRouteFromCoordinates(
      "test",
      [
        { lat: 34, lng: 135, elevation: 10 },
        { lat: 34.01, lng: 135, elevation: 20 },
      ],
      100
    );

    expect(route.points.length).toBeGreaterThan(10);
    expect(route.points[0].distance).toBe(0);
    expect(route.points.at(-1)?.distance).toBeGreaterThan(1_100);
  });

  it("標高ノイズを平滑化して勾配を制限する", () => {
    const route = buildRouteFromCoordinates(
      "test",
      [
        { lat: 34, lng: 135, elevation: 0 },
        { lat: 34.001, lng: 135, elevation: 100 },
        { lat: 34.002, lng: 135, elevation: 0 },
      ],
      25
    );

    expect(route.points.every((point) => Math.abs(point.grade) <= 12)).toBe(
      true
    );
    expect(Math.max(...route.points.map((point) => point.elevation))).toBeLessThan(
      100
    );
  });

  it.each([110, 120, 130, 140])(
    "50m間隔に合わない%dmの曲がり角も削らない",
    (corner) => {
      const route = buildRouteFromCoordinates("corner", [
        local(0, 0),
        local(0, corner),
        local(200, corner),
      ]);

      for (let d = 0; d <= corner + 200; d += 5) {
        const position =
          d <= corner ? local(0, d) : local(d - corner, corner);
        expect(projectOntoRoute(route, position, d).offsetM).toBeLessThan(0.5);
      }
      const total = route.points.at(-1)!.distance;
      expect(getPointAtDistance(route, corner - 10).heading).toBeCloseTo(0, 0);
      expect(getPointAtDistance(route, corner + 5).heading).toBeCloseTo(90, 0);
      expect(isNearTurn(route, corner - 20)).toBe(true);
      expect(isNearTurn(route, corner + 5)).toBe(false);
      expect(total).toBeGreaterThan(corner + 199);
    }
  );

  it("細かな揺れを曲がり角として残さない", () => {
    const route = buildRouteFromCoordinates(
      "jitter",
      Array.from({ length: 201 }, (_, index) =>
        local(index % 2 === 0 ? 0 : 0.2, index * 2)
      )
    );
    expect(route.points.length).toBeLessThanOrEqual(10);
    expect(isNearTurn(route, 100)).toBe(false);
  });

  it("距離は必ず増え、重複した座標や折り返しでも壊れない", () => {
    const route = buildRouteFromCoordinates("uturn", [
      local(0, 0),
      local(0, 0),
      local(0, 100.5),
      local(0, 100.5),
      local(0, 0),
    ]);
    route.points.slice(1).forEach((point, index) => {
      expect(point.distance).toBeGreaterThan(route.points[index].distance);
    });
    expect(
      route.points.every((point) =>
        [point.lat, point.lng, point.heading, point.grade].every(Number.isFinite)
      )
    ).toBe(true);
    expect(route.points.some((point) => Math.abs(point.distance - 100.5) < 0.5)).toBe(true);
  });

  it("勾配は曲がり角の点の多さに左右されない", () => {
    const straight = buildRouteFromCoordinates("a", [
      local(0, 0, 0),
      local(0, 600, 30),
    ]);
    const winding = buildRouteFromCoordinates(
      "b",
      Array.from({ length: 31 }, (_, index) =>
        local(index % 2 === 0 ? 0 : 3, index * 20, index)
      )
    );
    expect(winding.points.length).toBeGreaterThan(straight.points.length * 2);
    expect(getPointAtDistance(straight, 300).grade).toBeCloseTo(5, 1);
    expect(Math.abs(getPointAtDistance(winding, 300).grade - 5)).toBeLessThan(0.3);
  });

  it("出発直後と終点付近で標高が段にならない", () => {
    const route = buildRouteFromCoordinates("steps", [
      local(0, 0, 6),
      local(0, 49, 2),
      local(3, 51, 2),
      local(3, 250, 3),
      local(0, 252, 3),
      local(0, 300, 8),
    ]);
    route.points.slice(1).forEach((point, index) => {
      const previous = route.points[index];
      const rise = Math.abs(point.elevation - previous.elevation);
      // 元の最大勾配（約10%）より急な段を作らない
      expect(rise).toBeLessThan((point.distance - previous.distance) * 0.11 + 0.01);
    });
  });

  it("座標が2点未満なら失敗する", () => {
    expect(() =>
      buildRouteFromCoordinates("invalid", [{ lat: 34, lng: 135 }])
    ).toThrow("ルート座標が2点未満です");
  });
});
