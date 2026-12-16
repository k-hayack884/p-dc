import { beforeEach, describe, expect, it } from "vitest";
import {
  loadMotionTrials,
  MotionTrialRecorder,
  motionTrialsToCsv,
  nextTrialMode,
  saveMotionTrials,
  type MotionTrial,
} from "./motionTrial";

const stats = (switches: number, responseTotalMs = 0) => ({
  switches,
  failures: 0,
  slowSwitches: 0,
  responseTotalMs,
});

function trial(overrides: Partial<MotionTrial> = {}): MotionTrial {
  return {
    id: "t1",
    startedAt: "2026-12-16T00:00:00.000Z",
    mode: "hop",
    routeId: "r1",
    routeName: "テスト",
    startDistanceM: 0,
    usesChain: true,
    rideSeconds: 60,
    distanceM: 300,
    switches: 30,
    averageResponseMs: 100,
    slowSwitches: 0,
    failures: 0,
    stalls: 0,
    stallSeconds: 0,
    discomfort: 3,
    stoppedByDiscomfort: false,
    wrongTurns: 0,
    wantsAgain: true,
    note: "",
    ...overrides,
  };
}

describe("MotionTrialRecorder", () => {
  it("止まっている時間を除き、計測前の切り替えを含めない", () => {
    const recorder = new MotionTrialRecorder();
    recorder.update({ seconds: 1, advancedM: 5, lagM: 0, stats: stats(40, 4000) });
    recorder.update({ seconds: 1, advancedM: 0, lagM: 0, stats: stats(40, 4000) });
    recorder.update({ seconds: 1, advancedM: 5, lagM: 0, stats: stats(42, 4300) });

    expect(recorder.measurement()).toMatchObject({
      rideSeconds: 2,
      distanceM: 10,
      switches: 2,
      averageResponseMs: 150,
    });
  });

  it("80m以上の遅れを映像停止とし、続いている間は1回と数える", () => {
    const recorder = new MotionTrialRecorder();
    for (const lagM of [50, 79, 80, 120, 10, 90]) {
      recorder.update({ seconds: 1, advancedM: 5, lagM, stats: stats(0) });
    }
    expect(recorder.measurement()).toMatchObject({ stalls: 2, stallSeconds: 3 });
  });

  it("一時停止中の切り替えは数えない", () => {
    const recorder = new MotionTrialRecorder();
    recorder.update({ seconds: 1, advancedM: 5, lagM: 0, stats: stats(0) });
    recorder.pause();
    recorder.update({ seconds: 1, advancedM: 5, lagM: 0, stats: stats(10) });
    recorder.update({ seconds: 1, advancedM: 5, lagM: 0, stats: stats(11) });
    expect(recorder.measurement().switches).toBe(1);
  });
});

describe("酔いの比較の記録", () => {
  beforeEach(() => window.localStorage.clear());

  it("2巡目は逆の順番で勧める", () => {
    const trials: MotionTrial[] = [];
    for (let count = 0; count < 9; count += 1) {
      trials.push(trial({ mode: nextTrialMode(trials) }));
    }
    expect(trials.map(({ mode }) => mode)).toEqual([
      "hop", "smooth", "hop-fade", "cut",
      "cut", "hop-fade", "smooth", "hop",
      "hop",
    ]);
  });

  it("途中の方式から始めても、まだ試していない方式を勧める", () => {
    expect(nextTrialMode([trial({ mode: "cut" })])).toBe("hop");
    expect(
      nextTrialMode([
        trial({ mode: "hop" }),
        trial({ mode: "smooth" }),
        trial({ mode: "cut" }),
      ])
    ).toBe("hop-fade");
  });

  it("保存して読み戻せる。壊れた保存データでは空になる", () => {
    saveMotionTrials([trial()]);
    expect(loadMotionTrials()).toEqual([trial()]);
    window.localStorage.setItem("bike-streetview:motion-trials", "{壊れた");
    expect(loadMotionTrials()).toEqual([]);
  });

  it("CSVでは、カンマや引用符を含むメモも1つの欄にする", () => {
    const csv = motionTrialsToCsv([trial({ note: '右折で"少し", 揺れた' })]);
    expect(csv.split("\r\n")).toHaveLength(2);
    expect(csv).toContain('"右折で""少し"", 揺れた"');
  });
});
