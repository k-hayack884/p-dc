import { beforeEach, describe, expect, it } from "vitest";
import {
  formatRideTime,
  loadRides,
  pedaledInWeek,
  RideRecorder,
  startOfWeek,
} from "./rideHistory";
import type { Ride, RideInput } from "./rideHistory";

const START = new Date(2026, 11, 16, 20, 0).getTime();
const MINUTE = 60_000;

function newRecorder() {
  return new RideRecorder({
    routeId: "r1",
    routeName: "淀川",
    routeTotalM: 10000,
  });
}

/** 秒速5mで1秒ずつ走る */
function ride(
  recorder: RideRecorder,
  fromMs: number,
  seconds: number,
  input: RideInput = "serial"
) {
  for (let i = 0; i < seconds; i += 1) {
    recorder.update({ seconds: 1, advancedM: 5, input }, fromMs + i * 1000);
  }
}

describe("RideRecorder", () => {
  beforeEach(() => window.localStorage.clear());

  it("走行時間と距離を残し、止まっていた時間は数えない", () => {
    const recorder = newRecorder();
    ride(recorder, START, 60);
    recorder.update(
      { seconds: 300, advancedM: 0, input: "serial" },
      START + 2 * MINUTE
    );
    ride(recorder, START + 10 * MINUTE, 60);
    recorder.flush();

    const rides = loadRides();
    expect(rides).toHaveLength(1);
    expect(rides[0]).toMatchObject({
      routeName: "淀川",
      input: "serial",
      seconds: 120,
      distanceM: 600,
      startedAt: new Date(START).toISOString(),
      endedAt: new Date(START + 10 * MINUTE + 59_000).toISOString(),
    });
  });

  it("走行中も定期的に保存し、突然閉じても失わない", () => {
    ride(newRecorder(), START, 60);
    expect(loadRides()[0].seconds).toBeGreaterThanOrEqual(55);
  });

  it("入力の切替と長い休憩で、別の走行に分ける", () => {
    const recorder = newRecorder();
    ride(recorder, START, 20, "keyboard");
    ride(recorder, START + MINUTE, 20, "serial");
    ride(recorder, START + 60 * MINUTE, 20, "serial");
    recorder.flush();
    expect(loadRides().map(({ input }) => input)).toEqual([
      "serial",
      "serial",
      "keyboard",
    ]);
  });

  it("数秒だけの走行は残さない", () => {
    const recorder = newRecorder();
    ride(recorder, START, 9);
    recorder.flush();
    expect(loadRides()).toEqual([]);
  });

  it("壊れた記録は読み飛ばす", () => {
    window.localStorage.setItem("bike-streetview:ride-history", "{壊れた");
    expect(loadRides()).toEqual([]);
    window.localStorage.setItem("bike-streetview:ride-history", "[null,{}]");
    expect(loadRides()).toEqual([]);
  });
});

describe("pedaledInWeek", () => {
  const at = (date: Date, input: RideInput = "serial"): Ride => ({
    id: date.toISOString() + input,
    routeId: "r1",
    routeName: "淀川",
    input,
    startedAt: date.toISOString(),
    endedAt: date.toISOString(),
    seconds: 600,
    distanceM: 3000,
    routeTotalM: 10000,
  });

  it("月曜0時から日曜までを1週とし、ESP32の走行だけを数える", () => {
    const sunday = new Date(2026, 11, 20, 23, 0);
    expect(startOfWeek(sunday)).toEqual(new Date(2026, 11, 14));
    const rides = [
      at(new Date(2026, 11, 14, 0, 0)),
      at(new Date(2026, 11, 16, 8, 0)),
      at(new Date(2026, 11, 16, 20, 0)),
      at(new Date(2026, 11, 16, 21, 0), "keyboard"),
      at(new Date(2026, 11, 16, 22, 0), "virtual"),
      at(new Date(2026, 11, 13, 23, 59)),
    ];
    expect(pedaledInWeek(rides, sunday)).toEqual({
      seconds: 1800,
      distanceM: 9000,
      days: 2,
    });
    expect(pedaledInWeek(rides, sunday, 1).seconds).toBe(600);
  });
});

describe("formatRideTime", () => {
  it("分と時間で表す", () => {
    expect([0, 59, 60, 3599, 3660].map(formatRideTime)).toEqual([
      "0分",
      "1分未満",
      "1分",
      "59分",
      "1時間1分",
    ]);
  });
});
