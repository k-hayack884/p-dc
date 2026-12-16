import { useState } from "react";
import { formatRideTime, pedaledInWeek } from "./modules/rideHistory";
import type { Ride, RideInput } from "./modules/rideHistory";

const RECENT_RIDE_COUNT = 10;

const INPUT_LABELS: Record<RideInput, string> = {
  serial: "ESP32",
  virtual: "テスト",
  keyboard: "キーボード",
};

export type ResumableRide = {
  routeId: string;
  title: string;
  lastRodeAt: string;
  progressM: number;
  totalM: number;
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("ja-JP", {
    month: "numeric",
    day: "numeric",
    weekday: "short",
  });
}

function formatKm(meters: number): string {
  return `${(meters / 1000).toFixed(1)} km`;
}

/** 最初の画面に出す「前回の続き」「今週漕いだ時間」「走行の記録」 */
export function RideSummary({
  rides,
  resumable,
  onResume,
}: {
  rides: Ride[];
  resumable: ResumableRide | null;
  onResume: (routeId: string) => void;
}) {
  const [now] = useState(() => new Date());
  const thisWeek = pedaledInWeek(rides, now);
  const lastWeek = pedaledInWeek(rides, now, 1);

  return (
    <section className="ride-summary" aria-label="走行のまとめ">
      {resumable && (
        <button
          className="resume-ride-button"
          onClick={() => onResume(resumable.routeId)}
        >
          <small>前回の続き（{formatDate(resumable.lastRodeAt)}）</small>
          <strong>{resumable.title}</strong>
          <span>
            {formatKm(resumable.progressM)} 地点から ｜ 残り{" "}
            {formatKm(resumable.totalM - resumable.progressM)}
          </span>
        </button>
      )}
      <div className="week-ride-panel">
        <small>今週漕いだ時間</small>
        <strong>{formatRideTime(thisWeek.seconds)}</strong>
        <span>
          {thisWeek.days > 0
            ? `${thisWeek.days}日 ｜ ${formatKm(thisWeek.distanceM)}`
            : "ESP32で走ると記録されます"}
          {lastWeek.seconds > 0 &&
            ` ｜ 先週 ${formatRideTime(lastWeek.seconds)}`}
        </span>
      </div>
      {rides.length > 0 && (
        <details className="ride-history">
          <summary>走行の記録</summary>
          <table>
            <thead>
              <tr>
                <th>日付</th>
                <th>ルート</th>
                <th>時間</th>
                <th>距離</th>
                <th>入力</th>
              </tr>
            </thead>
            <tbody>
              {rides.slice(0, RECENT_RIDE_COUNT).map((ride) => (
                <tr key={ride.id}>
                  <td>{formatDate(ride.startedAt)}</td>
                  <td>{ride.routeName}</td>
                  <td>{formatRideTime(ride.seconds)}</td>
                  <td>{formatKm(ride.distanceM)}</td>
                  <td>{INPUT_LABELS[ride.input]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            新しい{RECENT_RIDE_COUNT}
            件を表示します。「今週漕いだ時間」に入るのはESP32での走行だけです。
          </p>
        </details>
      )}
    </section>
  );
}
