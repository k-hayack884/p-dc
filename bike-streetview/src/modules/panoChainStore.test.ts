import { describe, expect, it, vi } from "vitest";
import type { PanoChain } from "./panoChain";
import { loadPanoChainSettings, savePanoChainSettings } from "./panoChainSettingsStore";
import { loadPanoChains, savePanoChain } from "./panoChainStore";

describe("パノラマ列・区間設定の保存", () => {
  it("読み込み失敗を空とみなさない", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response("x", { status: 500 })
    );
    await expect(loadPanoChains()).rejects.toThrow("HTTP 500");
    await expect(loadPanoChainSettings()).rejects.toThrow("HTTP 500");
  });

  it("対象のルートだけを送り、他のルートを巻き込まない", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("{}"));
    await savePanoChain({ routeId: "a", entries: [] } as unknown as PanoChain);
    await savePanoChainSettings("b", { segments: [], extraRanges: [] });

    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ["/api/pano-chains/a", "PUT"],
      ["/api/pano-chain-settings/b", "PUT"],
    ]);
  });
});
