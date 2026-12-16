import type { SensorAdapter } from "../types";
import { rpmToSpeedMps } from "./grade";

export type Esp32SerialSample = {
  rpm: number;
  pulses?: number;
  timestampMs?: number;
};

const MAX_RPM = 240;
const RPM_CHANGE_PER_SECOND = 45;

function clampRpm(rpm: number): number {
  return Math.min(MAX_RPM, Math.max(0, rpm));
}

export function smoothRpmTowardTarget(
  currentRpm: number,
  targetRpm: number,
  elapsedSeconds: number,
  rpmChangePerSecond = RPM_CHANGE_PER_SECOND
): number {
  const safeElapsedSeconds = Math.max(0, Math.min(elapsedSeconds, 0.5));
  const difference = targetRpm - currentRpm;
  const maxChange = rpmChangePerSecond * safeElapsedSeconds;
  if (Math.abs(difference) <= maxChange) {
    return targetRpm;
  }
  return currentRpm + Math.sign(difference) * maxChange;
}

export function parseEsp32SerialLine(
  line: string
): Esp32SerialSample | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const legacyMatch = trimmed.match(/^RPM:([0-9]+(?:\.[0-9]+)?)$/);
  if (legacyMatch) {
    return { rpm: clampRpm(Number(legacyMatch[1])) };
  }

  if (!trimmed.startsWith("{")) return null;

  try {
    const data = JSON.parse(trimmed) as {
      rpm?: unknown;
      pulses?: unknown;
      timestamp_ms?: unknown;
    };
    if (typeof data.rpm !== "number" || !Number.isFinite(data.rpm)) {
      return null;
    }
    return {
      rpm: clampRpm(data.rpm),
      pulses:
        typeof data.pulses === "number" && Number.isFinite(data.pulses)
          ? data.pulses
          : undefined,
      timestampMs:
        typeof data.timestamp_ms === "number" &&
        Number.isFinite(data.timestamp_ms)
          ? data.timestamp_ms
          : undefined,
    };
  } catch {
    return null;
  }
}

export type SerialSensorStatus =
  /** 接続した直後で、まだ最初のデータが届いていない（ESP32の起動待ち） */
  | "waiting"
  /** 受信中で、ペダルが回っている */
  | "pedaling"
  /** 受信中で、ペダルは止まっている */
  | "stopped"
  /** ポートは開いているが、データが届かない */
  | "lost"
  /** ポートが閉じている（ケーブルが抜けた場合を含む） */
  | "disconnected";

/** この時間データが届かなければ、通信途絶とみなして0 RPMにする [ms] */
const STALE_TIMEOUT_MS = 3000;
/** 接続するとESP32が再起動するため、最初のデータだけは長めに待つ [ms] */
const FIRST_SAMPLE_TIMEOUT_MS = 6000;

/** ポート選択画面を閉じただけのときのエラーか */
export function isPortSelectionCancelled(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === "NotFoundError";
}

/**
 * ESP32 + Web Serial 入力（Phase 2）。
 * ESP32側は `{"pulses":1,"rpm":60.0,"timestamp_ms":123456}` 形式の
 * NDJSONを1秒ごとにSerial.printlnする想定。
 * 移行期間のため、旧形式 `RPM:72.5` も受け付ける。
 * Chrome系デスクトップブラウザのみ対応。
 */
export class SerialSensor implements SensorAdapter {
  /** 閉じている途中のポート。同じポートを開く前に、ここが終わるのを待つ */
  private static closing: Promise<void> = Promise.resolve();

  private targetRpm = 0;
  private currentRpm = 0;
  private pulses = 0;
  private esp32TimestampMs = 0;
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private reading: Promise<void> = Promise.resolve();
  private running = false;
  private openedAt = 0;
  /** 今の接続で最後にデータを受け取った時刻。まだならnull */
  private lastUpdate: number | null = null;
  private lastSmoothUpdate = performance.now();

  static isSupported(): boolean {
    return typeof navigator !== "undefined" && "serial" in navigator;
  }

  async start(): Promise<void> {
    if (!SerialSensor.isSupported()) {
      throw new Error("このブラウザはWeb Serial非対応です（Chrome系を使用してください）");
    }
    await this.open(await navigator.serial.requestPort());
  }

  /**
   * 同じESP32へつなぎ直す。許可済みのポートが開ければ選択画面は出さない。
   * 開けないときは選択画面を出すので、ボタン操作から呼ぶこと。
   */
  async reconnect(): Promise<void> {
    const previous = this.port;
    await this.stop();
    const granted = await this.findGrantedPort(previous);
    if (granted) {
      try {
        await this.open(granted);
        return;
      } catch {
        // 抜き差しで使えなくなったポートの可能性があるので、選び直してもらう
      }
    }
    await this.start();
  }

  /** 読み取りの終了を待ってからポートを閉じる。待たないと、次に開けなくなる */
  stop(): Promise<void> {
    const port = this.port;
    const reader = this.reader;
    const reading = this.reading;
    const wasRunning = this.running;
    this.running = false;
    this.targetRpm = 0;
    this.currentRpm = 0;
    if (port && wasRunning) {
      SerialSensor.trackClosing(async () => {
        await reader?.cancel().catch(() => undefined);
        await reading;
        await port.close().catch(() => undefined);
      });
    }
    return SerialSensor.closing;
  }

  private static trackClosing(close: () => Promise<void>): void {
    const previous = SerialSensor.closing;
    const current = close();
    SerialSensor.closing = previous.then(() => current);
  }

  private async findGrantedPort(
    previous: SerialPort | null
  ): Promise<SerialPort | null> {
    if (!previous) return null;
    const ports = await navigator.serial.getPorts();
    if (ports.includes(previous)) return previous;
    // 抜き差しすると別のポートとして見えるので、同じ種類の機器を探す
    const { usbVendorId, usbProductId } = previous.getInfo();
    if (usbVendorId === undefined) return null;
    const sameDevices = ports.filter((port) => {
      const info = port.getInfo();
      return (
        info.usbVendorId === usbVendorId && info.usbProductId === usbProductId
      );
    });
    return sameDevices.length === 1 ? sameDevices[0] : null;
  }

  private async open(port: SerialPort): Promise<void> {
    await SerialSensor.closing;
    try {
      await port.open({ baudRate: 115200 });
    } catch (error) {
      throw new Error(
        "ESP32のポートを開けませんでした。Arduino IDEのシリアルモニターや、このアプリを開いている別のタブを閉じてから、もう一度お試しください。",
        { cause: error }
      );
    }
    this.port = port;
    this.running = true;
    this.targetRpm = 0;
    this.currentRpm = 0;
    this.lastUpdate = null;
    this.openedAt = performance.now();
    this.lastSmoothUpdate = this.openedAt;
    this.reading = this.readUntilClosed(port);
  }

  private async readUntilClosed(port: SerialPort): Promise<void> {
    while (this.running && port.readable) {
      const readable = port.readable;
      const reader = readable.getReader();
      this.reader = reader;
      try {
        await this.readLines(reader);
        break;
      } catch {
        // 一時的な受信エラーならreadableが新しくなるので読み続ける。
        // ケーブルが抜けたときはnullになる。
        if (port.readable === readable) break;
      } finally {
        reader.releaseLock();
        this.reader = null;
      }
    }
    if (!this.running) return;
    // stop()以外で終わった＝ケーブルが抜けたなど
    this.running = false;
    this.targetRpm = 0;
    this.currentRpm = 0;
    SerialSensor.trackClosing(() => port.close().catch(() => undefined));
  }

  private async readLines(
    reader: ReadableStreamDefaultReader<Uint8Array>
  ): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    while (this.running) {
      const { value, done } = await reader.read();
      if (done || !this.running) return;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const sample = parseEsp32SerialLine(line);
        if (!sample) continue;
        this.targetRpm = sample.rpm;
        this.pulses = sample.pulses ?? this.pulses;
        this.esp32TimestampMs = sample.timestampMs ?? this.esp32TimestampMs;
        this.lastUpdate = performance.now();
      }
    }
  }

  getStatus(): SerialSensorStatus {
    if (!this.running) return "disconnected";
    const now = performance.now();
    if (this.lastUpdate === null) {
      return now - this.openedAt > FIRST_SAMPLE_TIMEOUT_MS ? "lost" : "waiting";
    }
    if (now - this.lastUpdate > STALE_TIMEOUT_MS) return "lost";
    return this.targetRpm > 0 ? "pedaling" : "stopped";
  }

  getRpm(): number {
    const now = performance.now();
    const targetRpm = this.getStatus() === "pedaling" ? this.targetRpm : 0;
    this.currentRpm = smoothRpmTowardTarget(
      this.currentRpm,
      targetRpm,
      (now - this.lastSmoothUpdate) / 1000
    );
    this.lastSmoothUpdate = now;
    return this.running ? this.currentRpm : 0;
  }

  getSpeedMps(): number {
    return rpmToSpeedMps(this.getRpm());
  }

  getPulses(): number {
    return this.pulses;
  }

  getEsp32TimestampMs(): number {
    return this.esp32TimestampMs;
  }
}
