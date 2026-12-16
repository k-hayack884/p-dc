import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScreenWakeLock, WAKE_LOCK_IDLE_MS } from "./screenWakeLock";

type FakeSentinel = { released: boolean; release: () => Promise<void> };

describe("ScreenWakeLock", () => {
  let sentinels: FakeSentinel[];
  const request = vi.fn<() => Promise<FakeSentinel>>();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  beforeEach(() => {
    sentinels = [];
    request.mockReset();
    request.mockImplementation(async () => {
      const sentinel: FakeSentinel = {
        released: false,
        release: async () => {
          sentinel.released = true;
        },
      };
      sentinels.push(sentinel);
      return sentinel;
    });
    Object.defineProperty(navigator, "wakeLock", {
      value: { request },
      configurable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "wakeLock");
  });

  it("走り出すまで取らず、走行中は1回だけ取る", async () => {
    const lock = new ScreenWakeLock();
    lock.update(false, 0);
    expect(request).not.toHaveBeenCalled();
    lock.update(true, 16);
    lock.update(true, 32);
    await settle();
    lock.update(true, 48);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("短い休憩では保ち、長く止まったら解除する", async () => {
    const lock = new ScreenWakeLock();
    lock.update(true, 0);
    await settle();
    lock.update(false, WAKE_LOCK_IDLE_MS - 1);
    expect(sentinels[0].released).toBe(false);
    lock.update(false, WAKE_LOCK_IDLE_MS);
    expect(sentinels[0].released).toBe(true);
  });

  it("ブラウザに解除されたら取り直す", async () => {
    const lock = new ScreenWakeLock();
    lock.update(true, 0);
    await settle();
    sentinels[0].released = true;
    lock.update(true, 16);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("取得できなければ、間隔をあけて試す", async () => {
    request.mockRejectedValue(new DOMException("", "NotAllowedError"));
    const lock = new ScreenWakeLock();
    lock.update(true, 0);
    await settle();
    lock.update(true, 1000);
    expect(request).toHaveBeenCalledTimes(1);
    lock.update(true, 30000);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("取得を待つ間にルートを離れても、点けっぱなしにしない", async () => {
    const lock = new ScreenWakeLock();
    lock.update(true, 0);
    lock.destroy();
    await settle();
    expect(sentinels[0].released).toBe(true);
  });
});
