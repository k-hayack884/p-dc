/** 止まってからもこの時間は画面を点けておく（水分補給などの休憩用） [ms] */
export const WAKE_LOCK_IDLE_MS = 3 * 60 * 1000;
/** 取得に失敗したとき、次に試すまでの時間 [ms] */
const RETRY_INTERVAL_MS = 30 * 1000;

/**
 * 走行中に画面が自動で消えるのを防ぐ（Screen Wake Lock）。
 * 画面が隠れるとブラウザが自動で解除するので、戻ったときに取り直す。
 * 非対応や省電力設定で取れない場合も、走行はそのまま続ける。
 */
export class ScreenWakeLock {
  private sentinel: WakeLockSentinel | null = null;
  private requesting = false;
  private destroyed = false;
  private lastMovedAt: number | null = null;
  private retryAt = 0;

  /** 走行ループから毎フレーム呼ぶ */
  update(isMoving: boolean, nowMs: number): void {
    if (isMoving) this.lastMovedAt = nowMs;
    const wanted =
      this.lastMovedAt !== null && nowMs - this.lastMovedAt < WAKE_LOCK_IDLE_MS;
    if (!wanted) {
      this.release();
      return;
    }
    if (this.sentinel && !this.sentinel.released) return;
    if (this.requesting || nowMs < this.retryAt) return;
    void this.request(nowMs);
  }

  destroy(): void {
    this.destroyed = true;
    this.release();
  }

  private async request(nowMs: number): Promise<void> {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible") {
      return;
    }
    this.requesting = true;
    try {
      this.sentinel = await navigator.wakeLock.request("screen");
      // 取得を待つ間にルートを離れた場合
      if (this.destroyed) this.release();
    } catch {
      this.retryAt = nowMs + RETRY_INTERVAL_MS;
    } finally {
      this.requesting = false;
    }
  }

  private release(): void {
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (sentinel && !sentinel.released) {
      void sentinel.release().catch(() => undefined);
    }
  }
}
