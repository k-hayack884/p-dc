import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteCustomRoute,
  loadCustomRoutes,
  saveCustomRoute,
} from "./customRoutes";
import type { CreateGoogleRouteRequest } from "./googleRoutesLoader";

const request: CreateGoogleRouteRequest = {
  name: "大阪駅 → 京都駅",
  origin: "大阪駅",
  destination: "京都駅",
  intermediates: [],
  travelMode: "AUTO",
  includeElevation: true,
};

const result = {
  routeType: "自転車ルート" as const,
  route: {
    name: request.name,
    intervalMeters: 50,
    points: [
      {
        lat: 34.7,
        lng: 135.5,
        distance: 0,
        elevation: 10,
        grade: 0,
        heading: 0,
      },
      {
        lat: 35,
        lng: 135.7,
        distance: 100,
        elevation: 12,
        grade: 2,
        heading: 30,
      },
    ],
  },
};

/** /api/custom-routesをファイルの代わりにメモリ上の配列で模擬する */
function stubCustomRoutesApi(initial: Array<{ id: string }> = []) {
  const api = { stored: initial, failGet: false, failWrite: false, writes: 0 };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const fail = () =>
      new Response(JSON.stringify({ error: "故障" }), { status: 500 });
    if (!init?.method) {
      return api.failGet ? fail() : new Response(JSON.stringify(api.stored));
    }
    api.writes += 1;
    if (api.failWrite) return fail();
    const id = String(input).split("/").at(-1)!;
    const rest = api.stored.filter((route) => route.id !== id);
    api.stored =
      init.method === "PUT"
        ? [JSON.parse(init.body as string), ...rest]
        : rest;
    return new Response(JSON.stringify({ ok: true }));
  });
  return api;
}

function legacyRoute(id: string) {
  return {
    id,
    createdAt: "2026-01-01T00:00:00.000Z",
    request,
    route: result.route,
    routeType: result.routeType,
  };
}

const LEGACY_KEY = "bike-streetview:custom-routes";

describe("customRoutes", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    vi.spyOn(Math, "random").mockReturnValue(0.5);
  });

  it("作成したルートを保存して読み込める", async () => {
    stubCustomRoutesApi();
    const saved = await saveCustomRoute(request, result);

    expect(saved.id).toMatch(/^custom-1000-/);
    expect(await loadCustomRoutes()).toEqual([saved]);
  });

  it("指定したルートだけ削除する", async () => {
    stubCustomRoutesApi();
    const first = await saveCustomRoute(request, result);
    vi.spyOn(Date, "now").mockReturnValue(2_000);
    const second = await saveCustomRoute(
      { ...request, name: "大阪駅 → 奈良駅" },
      { ...result, route: { ...result.route, name: "大阪駅 → 奈良駅" } }
    );

    await deleteCustomRoute(first.id);

    expect(await loadCustomRoutes()).toEqual([second]);
  });

  it("壊れたレスポンスは0件とみなさず例外にする", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{broken", { status: 200 })
    );

    await expect(loadCustomRoutes()).rejects.toThrow("読み込みに失敗");
  });

  it("読み込みが失敗する状態で保存・削除しても既存ルートを消さない", async () => {
    const api = stubCustomRoutesApi(["r1", "r2", "r3"].map(legacyRoute));
    api.failGet = true;

    await expect(loadCustomRoutes()).rejects.toThrow("故障");
    const saved = await saveCustomRoute(request, result);
    await deleteCustomRoute("r1");

    expect(api.stored.map((route) => route.id)).toEqual([saved.id, "r2", "r3"]);
  });

  it("保存・削除の失敗を呼び出し側へ伝える", async () => {
    const api = stubCustomRoutesApi([legacyRoute("r1")]);
    api.failWrite = true;

    await expect(saveCustomRoute(request, result)).rejects.toThrow("故障");
    await expect(deleteCustomRoute("r1")).rejects.toThrow("故障");
  });

  it("旧localStorageのルートを並びを保って一度だけ移行する", async () => {
    const api = stubCustomRoutesApi([legacyRoute("server")]);
    window.localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify(["old-1", "old-2", "server"].map(legacyRoute))
    );

    const routes = await loadCustomRoutes();

    expect(routes.map((route) => route.id)).toEqual([
      "old-1",
      "old-2",
      "server",
    ]);
    expect(window.localStorage.getItem(LEGACY_KEY)).toBeNull();
    expect(api.writes).toBe(2);
    await loadCustomRoutes();
    expect(api.writes).toBe(2);
  });

  it("移行の保存に失敗したら旧データを残し、次回やり直せる", async () => {
    const api = stubCustomRoutesApi();
    window.localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify([legacyRoute("old")])
    );
    api.failWrite = true;

    await expect(loadCustomRoutes()).rejects.toThrow("故障");
    expect(window.localStorage.getItem(LEGACY_KEY)).not.toBeNull();

    api.failWrite = false;
    expect(await loadCustomRoutes()).toEqual([legacyRoute("old")]);
  });
});
