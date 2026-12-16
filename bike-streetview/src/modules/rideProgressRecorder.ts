import { recordRouteCompletion } from "./routeCompletions";
import { saveRouteProgress } from "./routeProgress";

export const PROGRESS_SAVE_INTERVAL_MS = 5000;
/** 終点までこの距離以内なら完走とみなす [m] */
export const GOAL_THRESHOLD_METERS = 1;

export function isGoalDistance(distanceM: number, totalM: number): boolean {
  return totalM - distanceM <= GOAL_THRESHOLD_METERS;
}

/**
 * センサーから積算した走行距離を進捗として保存する。
 * 表示中のパノラマの位置には依存しない（景色が止まっても走った距離を失わない）。
 */
export class RideProgressRecorder {
  private readonly routeId: string;
  private readonly totalM: number;
  private lastDistanceM: number | null = null;
  private savedDistanceM: number | null = null;
  private lastSavedAt = 0;
  private wasMoving = false;

  constructor(routeId: string, totalM: number) {
    this.routeId = routeId;
    this.totalM = totalM;
  }

  /** 走行ループから毎フレーム呼ぶ */
  update(distanceM: number, moving: boolean, nowMs: number): void {
    const previous = this.lastDistanceM;
    this.lastDistanceM = distanceM;
    const stopped = this.wasMoving && !moving;
    this.wasMoving = moving;

    if (previous === null) {
      // 再開直後の値は保存済みなので書き込まない
      this.savedDistanceM = distanceM;
      this.lastSavedAt = nowMs;
      return;
    }

    const reachedGoal =
      !isGoalDistance(previous, this.totalM) &&
      isGoalDistance(distanceM, this.totalM);
    if (reachedGoal) {
      this.store(() => recordRouteCompletion(this.routeId, this.totalM));
    }
    if (
      reachedGoal ||
      stopped ||
      nowMs - this.lastSavedAt >= PROGRESS_SAVE_INTERVAL_MS
    ) {
      this.lastSavedAt = nowMs;
      this.flush();
    }
  }

  /** 画面を離れるときなど、最後に受け取った距離をすぐ保存する */
  flush(): void {
    const distanceM = this.lastDistanceM;
    if (distanceM === null || distanceM === this.savedDistanceM) return;
    this.store(() => {
      saveRouteProgress(this.routeId, distanceM);
      this.savedDistanceM = distanceM;
    });
  }

  /** リセット後に、古い距離を書き戻さないようにする */
  reset(): void {
    this.lastDistanceM = 0;
    this.savedDistanceM = 0;
    this.wasMoving = false;
  }

  /** 保存領域の不足などで走行ループを止めない */
  private store(action: () => void): void {
    try {
      action();
    } catch (error) {
      console.warn("走行記録を保存できませんでした", error);
    }
  }
}
