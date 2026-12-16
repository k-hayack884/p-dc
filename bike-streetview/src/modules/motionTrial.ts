import type {
  StreetViewMotionMode,
  StreetViewMotionStats,
} from "./streetViewController";

/** 移動方式の名前と説明（走行画面の選択と、酔いの比較で使う） */
export const MOTION_MODES: Array<{
  mode: StreetViewMotionMode;
  label: string;
  description: string;
}> = [
  {
    mode: "hop",
    label: "まとめ",
    description: "直線は約50mごとにまとめて進みます",
  },
  {
    mode: "smooth",
    label: "なめらか",
    description: "画像を1枚ずつ切り替えて進みます",
  },
  {
    mode: "hop-fade",
    label: "まとめ＋薄いフェード",
    description: "「まとめ」で進む間、画面を少し暗くします",
  },
  {
    mode: "cut",
    label: "まとめ＋暗転",
    description: "直線は約50m先へ、途中を見せず暗転して移ります",
  },
];

export function isMotionMode(value: unknown): value is StreetViewMotionMode {
  return MOTION_MODES.some(({ mode }) => mode === value);
}

export function motionModeLabel(mode: StreetViewMotionMode): string {
  return MOTION_MODES.find((entry) => entry.mode === mode)?.label ?? mode;
}

/** 1回の比較で走る時間の目安 [秒] */
export const TRIAL_TARGET_SECONDS = 20 * 60;
/**
 * 景色がこれ以上遅れたら「映像停止」とみなす [m]。
 * 「まとめ」は正常でも50m以上ためてから進むため、それより大きくする
 */
export const STALL_LAG_METERS = 80;

/** 自動で記録する値 */
export type MotionTrialMeasurement = {
  rideSeconds: number;
  distanceM: number;
  /** 画像を切り替えた回数 */
  switches: number;
  /** 切り替えの要求から応答までの平均 [ms]（切り替えがなければnull） */
  averageResponseMs: number | null;
  slowSwitches: number;
  failures: number;
  stalls: number;
  stallSeconds: number;
};

/** 走った人が書く値 */
export type MotionTrialAnswers = {
  /** 違和感 0〜10 */
  discomfort: number;
  /** 違和感で途中でやめたか */
  stoppedByDiscomfort: boolean;
  /** 違う道・歩道などへ入った回数 */
  wrongTurns: number;
  wantsAgain: boolean;
  note: string;
};

export type MotionTrial = MotionTrialMeasurement &
  MotionTrialAnswers & {
    id: string;
    startedAt: string;
    mode: StreetViewMotionMode;
    routeId: string;
    routeName: string;
    startDistanceM: number;
    usesChain: boolean;
  };

export class MotionTrialRecorder {
  private rideSeconds = 0;
  private distanceM = 0;
  private stalls = 0;
  private stallSeconds = 0;
  private stalled = false;
  private stats: StreetViewMotionStats = {
    switches: 0,
    failures: 0,
    slowSwitches: 0,
    responseTotalMs: 0,
  };
  private lastStats: StreetViewMotionStats | null = null;

  /** 走行中の1フレームごとに呼ぶ。止まっている間の時間は数えない */
  update(frame: {
    seconds: number;
    advancedM: number;
    lagM: number;
    stats: StreetViewMotionStats;
  }): void {
    const last = this.lastStats;
    if (last) {
      for (const key of Object.keys(this.stats) as Array<
        keyof StreetViewMotionStats
      >) {
        this.stats[key] += Math.max(0, frame.stats[key] - last[key]);
      }
    }
    this.lastStats = { ...frame.stats };

    if (frame.advancedM > 0) {
      this.rideSeconds += frame.seconds;
      this.distanceM += frame.advancedM;
    }
    const stalled = frame.lagM >= STALL_LAG_METERS;
    if (stalled && !this.stalled) this.stalls += 1;
    if (stalled && frame.advancedM > 0) this.stallSeconds += frame.seconds;
    this.stalled = stalled;
  }

  /** 計測を一時止める。次のupdateまでの間の切り替えは数えない */
  pause(): void {
    this.lastStats = null;
  }

  get seconds(): number {
    return this.rideSeconds;
  }

  measurement(): MotionTrialMeasurement {
    const { switches, failures, slowSwitches, responseTotalMs } = this.stats;
    return {
      rideSeconds: Math.round(this.rideSeconds),
      distanceM: Math.round(this.distanceM),
      switches,
      averageResponseMs:
        switches > 0 ? Math.round(responseTotalMs / switches) : null,
      slowSwitches,
      failures,
      stalls: this.stalls,
      stallSeconds: Math.round(this.stallSeconds),
    };
  }
}

/**
 * 次に試す方式。記録の少ない方式から選ぶ。
 * 2巡目は逆順にして、慣れの影響を減らす（①②③④④③②①）
 */
export function nextTrialMode(trials: MotionTrial[]): StreetViewMotionMode {
  const order = MOTION_MODES.map(({ mode }) => mode);
  const counts = order.map(
    (mode) => trials.filter((trial) => trial.mode === mode).length
  );
  const round = Math.min(...counts);
  const remaining = order.filter((_, index) => counts[index] === round);
  return round % 2 === 0 ? remaining[0] : remaining[remaining.length - 1];
}

const STORAGE_KEY = "bike-streetview:motion-trials";

export function loadMotionTrials(): MotionTrial[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]"
    );
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (trial): trial is MotionTrial =>
        typeof trial === "object" &&
        trial !== null &&
        typeof (trial as MotionTrial).id === "string" &&
        isMotionMode((trial as MotionTrial).mode)
    );
  } catch {
    return [];
  }
}

export function saveMotionTrials(trials: MotionTrial[]): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(trials));
}

export function formatDuration(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function averageSpeedKmh(trial: MotionTrialMeasurement): number {
  return trial.rideSeconds > 0
    ? (trial.distanceM / trial.rideSeconds) * 3.6
    : 0;
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 表計算ソフトで開ける形にする */
export function motionTrialsToCsv(trials: MotionTrial[]): string {
  const header = [
    "日時", "方式", "ルート", "開始地点m", "パノラマ列", "実走秒", "距離m",
    "平均時速", "違和感", "途中でやめた", "誤進入", "もう一度走りたい", "切替枚数",
    "平均応答ms", "1秒以上かかった切替", "切替失敗", "映像停止", "停止秒", "メモ",
  ];
  const rows = trials.map((trial) => [
    trial.startedAt,
    motionModeLabel(trial.mode),
    trial.routeName,
    trial.startDistanceM,
    trial.usesChain ? "あり" : "なし",
    trial.rideSeconds,
    trial.distanceM,
    averageSpeedKmh(trial).toFixed(1),
    trial.discomfort,
    trial.stoppedByDiscomfort ? "はい" : "いいえ",
    trial.wrongTurns,
    trial.wantsAgain ? "はい" : "いいえ",
    trial.switches,
    trial.averageResponseMs ?? "",
    trial.slowSwitches,
    trial.failures,
    trial.stalls,
    trial.stallSeconds,
    trial.note,
  ]);
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}
