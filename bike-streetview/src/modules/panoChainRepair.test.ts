import { describe, expect, it } from "vitest";
import type { Route } from "../types";
import type { PanoChain } from "./panoChain";
import type { PanoChainBuilder } from "./panoChainBuilder";
import { repairPanoChain } from "./panoChainRepair";

describe("repairPanoChain", () => {
  it("除外した画像のIDに加えて、距離と左右の位置も控える", async () => {
    const entry = (pano: string, distanceM: number, sideM: number) => ({
      pano,
      lat: 34.7,
      lng: 135.5,
      distanceM,
      sideM,
      source: "link" as const,
      flags: [],
    });
    const chain: PanoChain = {
      version: 1,
      routeId: "r",
      builtAt: "",
      routeDistanceM: 30,
      routePointCount: 2,
      entries: [entry("a", 0, 0), entry("bad", 10, 4.5), entry("c", 20, 0)],
      excluded: ["before"],
      excludedSpots: [{ pano: "before", distanceM: 5, sideM: 1 }],
    };
    const builder = {
      build: async () => ({ ...chain, entries: [entry("a", 0, 0)] }),
    } as unknown as PanoChainBuilder;
    const point = { lat: 34.7, lng: 135.5, elevation: 0, grade: 0, heading: 0 };
    const route: Route = {
      name: "r",
      intervalMeters: 30,
      points: [
        { ...point, distance: 0 },
        { ...point, distance: 30 },
      ],
    };

    const result = await repairPanoChain({
      builder,
      chain,
      route,
      marked: new Set(["bad"]),
    });

    expect(result.excluded).toEqual(["before", "bad"]);
    expect(result.excludedSpots).toEqual([
      { pano: "before", distanceM: 5, sideM: 1 },
      { pano: "bad", distanceM: 10, sideM: 4.5 },
    ]);
  });
});
