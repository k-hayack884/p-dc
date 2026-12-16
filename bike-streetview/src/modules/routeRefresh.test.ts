import { describe, expect, it, vi } from "vitest";
import type { CustomRoute } from "./customRoutes";
import { buildRouteFromCoordinates } from "./routeGeometry";
import {
  needsRouteRefresh,
  refetchCustomRoute,
  remapProgress,
} from "./routeRefresh";

function line(...points: Array<[number, number]>) {
  const lngScale = 111_320 * Math.cos((34.7 * Math.PI) / 180);
  return buildRouteFromCoordinates(
    "line",
    points.map(([x, y]) => ({ lat: 34.7 + y / 111_320, lng: 135.5 + x / lngScale }))
  );
}

const saved: CustomRoute = {
  id: "custom-1",
  createdAt: "2026-07-01T00:00:00.000Z",
  request: {
    name: "n",
    origin: "a",
    destination: "b",
    intermediates: [],
    travelMode: "MAIN_ROAD",
    includeElevation: true,
  },
  route: line([0, 0], [0, 1000]),
  routeType: "幹線道路優先ルート",
  panoSegments: [false],
};

describe("routeRefresh", () => {
  it("取得日が無いか30日を過ぎたら取得し直しを勧める", () => {
    const now = Date.parse("2026-12-31T00:00:00.000Z");
    const at = (fetchedAt?: string) =>
      needsRouteRefresh({ ...saved, fetchedAt }, now);
    expect(at()).toBe(true);
    expect(at("2026-12-01T00:00:00.000Z")).toBe(true);
    expect(at("2026-12-02T00:00:00.000Z")).toBe(false);
  });

  it("保存した条件で取得し、IDや区間の設定を保つ", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          travelMode: "DRIVE",
          routeType: "幹線道路優先ルート",
          coordinates: [
            { lat: 34.7, lng: 135.5, elevation: 0 },
            { lat: 34.71, lng: 135.5, elevation: 0 },
          ],
        })
      )
    );
    const { customRoute } = await refetchCustomRoute(saved);

    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual(
      saved.request
    );
    expect(customRoute).toMatchObject({
      id: saved.id,
      createdAt: saved.createdAt,
      panoSegments: [false],
    });
    expect(customRoute.fetchedAt).toBeDefined();
    expect(customRoute.route).not.toEqual(saved.route);
  });

  it("進捗を新しい経路の最寄り地点へ合わせる", () => {
    // 途中に100mの寄り道が増えた経路
    const detour = line([0, 0], [0, 300], [50, 300], [50, 400], [0, 400], [0, 1000]);
    expect(remapProgress(saved.route, saved.route, 600)).toBeCloseTo(600, 0);
    expect(remapProgress(saved.route, detour, 600)).toBeCloseTo(700, 0);
    expect(remapProgress(saved.route, detour, 0)).toBe(0);
    expect(remapProgress(saved.route, detour, 1001)).toBeCloseTo(1100, -1);
  });

  it("往復ルートで復路の進捗を往路へ戻さない", () => {
    const roundTrip = line([0, 0], [0, 3000], [0, 0]);
    expect(remapProgress(roundTrip, roundTrip, 5000)).toBeCloseTo(5000, -1);
  });
});
