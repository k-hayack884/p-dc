import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LookupCache,
  TEMPORARY_FAILURE_MS,
  isNotFoundError,
  retryOnce,
} from "./lookupCache";

const mapsError = (code: string) =>
  Object.assign(new Error(`STREETVIEW_GET_PANORAMA: ${code}: ...`), { code });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("LookupCache", () => {
  it("画像がないという応答は覚え続ける", () => {
    const cache = new LookupCache<string | null>();
    cache.setFailure("a", null, mapsError("ZERO_RESULTS"));
    vi.advanceTimersByTime(TEMPORARY_FAILURE_MS * 100);
    expect(cache.get("a")).toBeNull();
    expect(cache.isTemporary("a")).toBe(false);
  });

  it("通信失敗は短時間だけ覚え、あとで問い合わせ直せる", () => {
    const cache = new LookupCache<string | null>();
    cache.setFailure("a", null, mapsError("UNKNOWN_ERROR"));
    expect(cache.get("a")).toBeNull();
    expect(cache.isTemporary("a")).toBe(true);
    vi.advanceTimersByTime(TEMPORARY_FAILURE_MS);
    expect(cache.get("a")).toBeUndefined();
  });
});

describe("retryOnce", () => {
  it("一時的な失敗は1回だけやり直す", async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(mapsError("OVER_QUERY_LIMIT"))
      .mockResolvedValue("ok");
    const result = retryOnce(request);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe("ok");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("画像がない場合はやり直さない", async () => {
    const request = vi.fn().mockRejectedValue(mapsError("ZERO_RESULTS"));
    await expect(retryOnce(request)).rejects.toThrow("ZERO_RESULTS");
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("isNotFoundError", () => {
  it("文字列やundefinedでも落ちない", () => {
    expect(isNotFoundError(undefined)).toBe(false);
    expect(isNotFoundError("ZERO_RESULTS")).toBe(false);
  });
});
