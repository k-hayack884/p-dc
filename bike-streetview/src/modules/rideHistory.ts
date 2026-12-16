const STORAGE_KEY = "bike-streetview:ride-history";
/** これより短い走行は、操作の確認とみなして残さない [秒] */
const MIN_RIDE_SECONDS = 10;
/** これより長く止まったら、次に走り出したときは別の走行として記録する */
const RIDE_BREAK_MS = 30 * 60 * 1000;
const SAVE_INTERVAL_MS = 5000;

/** 走行の動かし方。ペダルを漕いだといえるのはserialだけ */
export type RideInput = "keyboard" | "virtual" | "serial";

export type Ride = {
  id: string;
  routeId: string;
  routeName: string;
  input: RideInput;
  startedAt: string;
  /** 最後に進んだ時刻 */
  endedAt: string;
  /** 止まっていた時間を除いた走行時間 [秒] */
  seconds: number;
  distanceM: number;
  /** 記録した時点のルート全長 [m] */
  routeTotalM: number;
};

export type RideTotal = { seconds: number; distanceM: number; days: number };

function isRide(value: unknown): value is Ride {
  if (!value || typeof value !== "object") return false;
  const ride = value as Partial<Ride>;
  return (
    typeof ride.id === "string" &&
    typeof ride.routeId === "string" &&
    typeof ride.routeName === "string" &&
    (ride.input === "keyboard" ||
      ride.input === "virtual" ||
      ride.input === "serial") &&
    typeof ride.startedAt === "string" &&
    !Number.isNaN(Date.parse(ride.startedAt)) &&
    typeof ride.endedAt === "string" &&
    !Number.isNaN(Date.parse(ride.endedAt)) &&
    Number.isFinite(ride.seconds) &&
    Number.isFinite(ride.distanceM) &&
    Number.isFinite(ride.routeTotalM)
  );
}

/** 新しい走行が先頭 */
export function loadRides(): Ride[] {
  try {
    const parsed = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? "[]"
    ) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isRide)
      .sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
  } catch {
    return [];
  }
}

function saveRide(ride: Ride): void {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([ride, ...loadRides().filter(({ id }) => id !== ride.id)])
  );
}

/**
 * 走行時間・距離・日付を記録する。
 * 入力方法を変えたときと、長く休んだあとは、別の走行に分ける。
 */
export class RideRecorder {
  private readonly route: Pick<Ride, "routeId" | "routeName" | "routeTotalM">;
  private ride: Ride | null = null;
  private lastMovedAt = 0;
  private savedAt = 0;
  private dirty = false;

  constructor(route: Pick<Ride, "routeId" | "routeName" | "routeTotalM">) {
    this.route = route;
  }

  /** 走行ループから毎フレーム呼ぶ */
  update(
    step: { seconds: number; advancedM: number; input: RideInput },
    nowMs: number
  ): void {
    if (step.advancedM <= 0) {
      this.flush();
      return;
    }
    if (
      !this.ride ||
      this.ride.input !== step.input ||
      nowMs - this.lastMovedAt > RIDE_BREAK_MS
    ) {
      this.flush();
      this.ride = {
        id: crypto.randomUUID(),
        ...this.route,
        input: step.input,
        startedAt: new Date(nowMs).toISOString(),
        endedAt: new Date(nowMs).toISOString(),
        seconds: 0,
        distanceM: 0,
      };
      this.savedAt = nowMs;
    }
    this.ride.seconds += step.seconds;
    this.ride.distanceM += step.advancedM;
    this.lastMovedAt = nowMs;
    this.dirty = true;
    if (nowMs - this.savedAt >= SAVE_INTERVAL_MS) this.flush();
  }

  flush(): void {
    if (!this.ride || !this.dirty || this.ride.seconds < MIN_RIDE_SECONDS) {
      return;
    }
    this.dirty = false;
    this.savedAt = this.lastMovedAt;
    try {
      saveRide({
        ...this.ride,
        endedAt: new Date(this.lastMovedAt).toISOString(),
        seconds: Math.round(this.ride.seconds),
        distanceM: Math.round(this.ride.distanceM),
      });
    } catch (error) {
      // 保存領域の不足などで走行ループを止めない
      console.warn("走行の記録を保存できませんでした", error);
    }
  }
}

/** その日を含む週の始まり（月曜0時・このPCの時刻） */
export function startOfWeek(date: Date): Date {
  const daysFromMonday = (date.getDay() + 6) % 7;
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - daysFromMonday
  );
}

/** ESP32で漕いだ走行だけを、週ごとに集計する（weeksAgo=0が今週） */
export function pedaledInWeek(
  rides: Ride[],
  now: Date,
  weeksAgo = 0
): RideTotal {
  const thisWeek = startOfWeek(now);
  const weekStart = (offset: number) =>
    new Date(
      thisWeek.getFullYear(),
      thisWeek.getMonth(),
      thisWeek.getDate() + offset * 7
    ).getTime();
  const from = weekStart(-weeksAgo);
  const to = weekStart(1 - weeksAgo);
  const target = rides.filter(({ input, startedAt }) => {
    const at = Date.parse(startedAt);
    return input === "serial" && at >= from && at < to;
  });
  return {
    seconds: target.reduce((sum, ride) => sum + ride.seconds, 0),
    distanceM: target.reduce((sum, ride) => sum + ride.distanceM, 0),
    days: new Set(
      target.map(({ startedAt }) => new Date(startedAt).toDateString())
    ).size,
  };
}

export function formatRideTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes === 0) return seconds > 0 ? "1分未満" : "0分";
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}時間${minutes % 60}分` : `${minutes}分`;
}
