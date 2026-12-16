import { useState } from "react";
import {
  averageSpeedKmh,
  formatDuration,
  MOTION_MODES,
  motionModeLabel,
  motionTrialsToCsv,
  nextTrialMode,
  TRIAL_TARGET_SECONDS,
  type MotionTrial,
  type MotionTrialAnswers,
  type MotionTrialMeasurement,
} from "./modules/motionTrial";
import type { StreetViewMotionMode } from "./modules/streetViewController";

/** 比較を始める画面。過去の記録もここで見る */
export function MotionTrialStartDialog({
  trials,
  usesChain,
  onStart,
  onDelete,
  onClose,
}: {
  trials: MotionTrial[];
  usesChain: boolean;
  onStart: (mode: StreetViewMotionMode) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}) {
  const suggested = nextTrialMode(trials);
  const [mode, setMode] = useState(suggested);
  const last = trials[trials.length - 1];
  const triedToday =
    last !== undefined &&
    new Date(last.startedAt).toDateString() === new Date().toDateString();

  const downloadCsv = () => {
    // 先頭のBOMは、表計算ソフトの文字化けを防ぐため
    const url = URL.createObjectURL(
      new Blob(["﻿", motionTrialsToCsv(trials)], {
        type: "text/csv;charset=utf-8",
      })
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "motion-trials.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="reset-dialog-backdrop" role="presentation">
      <div
        className="reset-dialog motion-trial-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="motion-trial-start-title"
      >
        <h2 id="motion-trial-start-title">酔いの比較</h2>
        <p>
          同じ区間を同じ速さで{TRIAL_TARGET_SECONDS / 60}
          分走り、方式ごとの違いを記録します。違和感が出たら、そこでやめてください。
        </p>
        {last && (
          <p>
            前回: {last.routeName}の {(last.startDistanceM / 1000).toFixed(2)} km
            地点から、平均 {averageSpeedKmh(last).toFixed(1)} km/h
          </p>
        )}
        {triedToday && (
          <p className="motion-trial-warning">
            今日はもう記録があります。疲れや慣れの影響を避けるには、1日1方式にしてください。
          </p>
        )}
        {!usesChain && (
          <p className="motion-trial-warning">
            このルートはパノラマ列を使っていません。方式ごとに違う画像が出ることがあります。
          </p>
        )}
        <fieldset className="motion-trial-modes">
          <legend>試す方式</legend>
          {MOTION_MODES.map((entry) => (
            <label key={entry.mode}>
              <input
                type="radio"
                name="motion-trial-mode"
                checked={mode === entry.mode}
                onChange={() => setMode(entry.mode)}
              />
              <span>
                {entry.label}
                {entry.mode === suggested && "（次の順番）"}
                <small>{entry.description}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {trials.length > 0 && (
          <div className="motion-trial-history">
            <table>
              <thead>
                <tr>
                  <th>日付</th>
                  <th>方式</th>
                  <th>実走</th>
                  <th>違和感</th>
                  <th>また走りたい</th>
                  <th>切替</th>
                  <th>停止</th>
                  <th>
                    <span className="visually-hidden">操作</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...trials].reverse().map((trial) => (
                  <tr key={trial.id}>
                    <td>
                      {new Date(trial.startedAt).toLocaleDateString("ja-JP")}
                    </td>
                    <td>{motionModeLabel(trial.mode)}</td>
                    <td>{formatDuration(trial.rideSeconds)}</td>
                    <td>
                      {trial.discomfort}
                      {trial.stoppedByDiscomfort && "（中止）"}
                    </td>
                    <td>{trial.wantsAgain ? "はい" : "いいえ"}</td>
                    <td>{trial.switches}枚</td>
                    <td>{trial.stalls}回</td>
                    <td>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => onDelete(trial.id)}
                      >
                        削除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="reset-dialog-actions">
          {trials.length > 0 && (
            <button
              type="button"
              className="secondary-button"
              onClick={downloadCsv}
            >
              CSVで保存
            </button>
          )}
          <button type="button" className="secondary-button" onClick={onClose}>
            閉じる
          </button>
          <button
            type="button"
            className="motion-trial-primary"
            onClick={() => onStart(mode)}
          >
            計測を始める
          </button>
        </div>
      </div>
    </div>
  );
}

/** 計測を終えて、感想を書く画面 */
export function MotionTrialResultDialog({
  mode,
  measurement,
  onSave,
  onResume,
  onDiscard,
}: {
  mode: StreetViewMotionMode;
  measurement: MotionTrialMeasurement;
  onSave: (answers: MotionTrialAnswers) => void;
  onResume: () => void;
  onDiscard: () => void;
}) {
  const [discomfort, setDiscomfort] = useState<number | null>(null);
  const [stopped, setStopped] = useState(false);
  const [wrongTurns, setWrongTurns] = useState(0);
  const [wantsAgain, setWantsAgain] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const complete = discomfort !== null && wantsAgain !== null;

  return (
    <div className="reset-dialog-backdrop" role="presentation">
      <form
        className="reset-dialog motion-trial-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="motion-trial-result-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (discomfort === null || wantsAgain === null) return;
          onSave({
            discomfort,
            stoppedByDiscomfort: stopped,
            wrongTurns,
            wantsAgain,
            note: note.trim(),
          });
        }}
      >
        <h2 id="motion-trial-result-title">
          「{motionModeLabel(mode)}」の記録
        </h2>
        <p>
          実走 {formatDuration(measurement.rideSeconds)}（
          {(measurement.distanceM / 1000).toFixed(2)} km・平均{" "}
          {averageSpeedKmh(measurement).toFixed(1)} km/h） ｜ 切替{" "}
          {measurement.switches}枚
          {measurement.averageResponseMs !== null &&
            `（平均 ${(measurement.averageResponseMs / 1000).toFixed(2)}秒）`}{" "}
          ｜ 切替失敗 {measurement.failures}回 ｜ 映像停止 {measurement.stalls}回
        </p>
        <fieldset className="motion-trial-scale">
          <legend>違和感（0: なし 〜 10: とても強い）</legend>
          {Array.from({ length: 11 }, (_, value) => (
            <label key={value}>
              <input
                type="radio"
                name="motion-trial-discomfort"
                checked={discomfort === value}
                onChange={() => setDiscomfort(value)}
              />
              <span>{value}</span>
            </label>
          ))}
        </fieldset>
        <label className="motion-trial-field">
          <input
            type="checkbox"
            checked={stopped}
            onChange={(event) => setStopped(event.target.checked)}
          />
          違和感が出たので途中でやめた
        </label>
        <fieldset className="motion-trial-scale">
          <legend>もう一度この方式で走りたいか</legend>
          {[true, false].map((value) => (
            <label key={String(value)}>
              <input
                type="radio"
                name="motion-trial-again"
                checked={wantsAgain === value}
                onChange={() => setWantsAgain(value)}
              />
              <span>{value ? "はい" : "いいえ"}</span>
            </label>
          ))}
        </fieldset>
        <label className="motion-trial-field">
          違う道・歩道などに入った回数
          <input
            type="number"
            min={0}
            max={99}
            value={wrongTurns}
            onChange={(event) =>
              setWrongTurns(
                Math.min(99, Math.max(0, Math.round(Number(event.target.value)) || 0))
              )
            }
          />
        </label>
        <label className="motion-trial-field">
          メモ
          <input
            type="text"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        <div className="reset-dialog-actions">
          <button type="button" className="danger-button" onClick={onDiscard}>
            記録しない
          </button>
          <button type="button" className="secondary-button" onClick={onResume}>
            計測に戻る
          </button>
          <button
            type="submit"
            className="motion-trial-primary"
            disabled={!complete}
          >
            保存
          </button>
        </div>
      </form>
    </div>
  );
}
