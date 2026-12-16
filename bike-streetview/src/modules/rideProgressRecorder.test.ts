import { beforeEach, describe, expect, it, vi } from "vitest";
import { RideProgressRecorder } from "./rideProgressRecorder";
import { countRouteCompletions } from "./routeCompletions";
import { loadRouteProgress } from "./routeProgress";

describe("RideProgressRecorder", () => {
  beforeEach(() => localStorage.clear());

  it("走行中は5秒ごとに保存する", () => {
    const recorder = new RideProgressRecorder("r", 3000);
    recorder.update(0, true, 0);
    recorder.update(20, true, 4000);
    expect(loadRouteProgress("r")).toBe(0);
    recorder.update(28, true, 5000);
    expect(loadRouteProgress("r")).toBe(28);
  });

  it("停止したときと画面を離れるときはすぐ保存する", () => {
    const recorder = new RideProgressRecorder("r", 3000);
    recorder.update(0, true, 0);
    recorder.update(10, false, 1000);
    expect(loadRouteProgress("r")).toBe(10);
    recorder.update(12, true, 1500);
    recorder.flush();
    expect(loadRouteProgress("r")).toBe(12);
  });

  it("完走を1回だけ履歴に残し、終点で再開しても増やさない", () => {
    const recorder = new RideProgressRecorder("r", 90);
    recorder.update(85, true, 0);
    recorder.update(90, true, 100);
    recorder.update(90, true, 200);
    expect(loadRouteProgress("r")).toBe(90);
    expect(countRouteCompletions("r")).toBe(1);

    const resumed = new RideProgressRecorder("r", 90);
    resumed.update(90, false, 0);
    resumed.update(90, false, 100);
    expect(countRouteCompletions("r")).toBe(1);
  });

  it("リセット後に古い距離を書き戻さない", () => {
    const recorder = new RideProgressRecorder("r", 3000);
    recorder.update(0, true, 0);
    recorder.update(500, true, 100);
    recorder.reset();
    recorder.flush();
    recorder.update(0, false, 6000);
    expect(loadRouteProgress("r")).toBe(0);
  });

  it("保存できなくても走行を止めない", () => {
    const recorder = new RideProgressRecorder("r", 3000);
    recorder.update(0, true, 0);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() => recorder.update(40, true, 6000)).not.toThrow();
  });
});
