import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SerialSensor,
  parseEsp32SerialLine,
  smoothRpmTowardTarget,
} from "./sensorSerial";

describe("parseEsp32SerialLine", () => {
  it("ESP32のNDJSONをRPMサンプルへ変換する", () => {
    expect(
      parseEsp32SerialLine(
        '{"pulses":2,"rpm":120.0,"timestamp_ms":123456}'
      )
    ).toEqual({
      pulses: 2,
      rpm: 120,
      timestampMs: 123456,
    });
  });

  it("旧RPM形式も読み取る", () => {
    expect(parseEsp32SerialLine("RPM:72.5")).toEqual({ rpm: 72.5 });
  });

  it("起動ログや壊れた行は無視する", () => {
    expect(
      parseEsp32SerialLine(
        '{"status":"boot","message":"esp32_hall_rpm_ready"}'
      )
    ).toBeNull();
    expect(parseEsp32SerialLine("{broken")).toBeNull();
    expect(parseEsp32SerialLine("")).toBeNull();
  });

  it("異常なRPMは安全範囲へ丸める", () => {
    expect(parseEsp32SerialLine('{"rpm":-10}')).toEqual({ rpm: 0 });
    expect(parseEsp32SerialLine('{"rpm":999}')).toEqual({ rpm: 240 });
  });
});

describe("smoothRpmTowardTarget", () => {
  it("RPMの段差を一定速度で追従させる", () => {
    expect(smoothRpmTowardTarget(60, 120, 0.5)).toBe(82.5);
    expect(smoothRpmTowardTarget(105, 120, 0.5)).toBe(120);
  });

  it("長い停止後でも1回の更新量を制限する", () => {
    expect(smoothRpmTowardTarget(120, 0, 5)).toBe(97.5);
  });
});

/**
 * 本物のWeb Serialと同じ制約を持つ模擬ポート。
 * 読み取り中（ロック中）は閉じられず、開いたままでは開き直せない。
 */
class FakePort {
  readable: ReadableStream<Uint8Array> | null = null;
  openCount = 0;
  openError: Error | null = null;
  private controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  private readonly vendorId: number;

  constructor(vendorId = 0x10c4) {
    this.vendorId = vendorId;
  }

  async open() {
    if (this.openError) throw this.openError;
    if (this.readable) {
      throw new DOMException("The port is already open.", "InvalidStateError");
    }
    this.openCount += 1;
    this.renewStream();
  }

  async close() {
    if (this.readable?.locked) {
      throw new TypeError("Cannot cancel a locked stream");
    }
    // 実機と同じく、閉じ終わるまでに少し時間がかかる
    await new Promise((resolve) => setTimeout(resolve, 20));
    this.readable = null;
  }

  getInfo() {
    return { usbVendorId: this.vendorId, usbProductId: 0xea60 };
  }

  send(text: string) {
    this.controller?.enqueue(new TextEncoder().encode(text));
  }

  /** 受信エラー。ポートは開いたままで、新しいreadableに切り替わる */
  glitch() {
    const old = this.controller;
    this.renewStream();
    old?.error(new DOMException("framing", "FramingError"));
  }

  unplug() {
    const old = this.controller;
    this.readable = null;
    old?.error(new DOMException("The device has been lost.", "NetworkError"));
  }

  private renewStream() {
    this.readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller;
      },
    });
  }
}

describe("SerialSensor", () => {
  let granted: FakePort[];
  const requestPort = vi.fn<() => Promise<FakePort>>();
  const settle = () => vi.advanceTimersByTimeAsync(1);

  beforeEach(() => {
    vi.useFakeTimers();
    granted = [];
    requestPort.mockReset();
    vi.stubGlobal("navigator", {
      serial: { requestPort, getPorts: async () => granted },
    });
  });

  afterEach(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function connect(port: FakePort) {
    granted = [port];
    requestPort.mockResolvedValue(port);
    const sensor = new SerialSensor();
    await sensor.start();
    return sensor;
  }

  it("切断した直後に、同じポートへ接続し直せる", async () => {
    const port = new FakePort();
    const first = await connect(port);
    void first.stop();

    const second = new SerialSensor();
    const starting = second.start();
    await vi.advanceTimersByTimeAsync(100);
    await starting;

    expect(port.openCount).toBe(2);
    port.send("RPM:60\n");
    await settle();
    expect(second.getStatus()).toBe("pedaling");
    expect(first.getStatus()).toBe("disconnected");
  });

  it("ペダル停止・通信途絶・復帰を区別する", async () => {
    const port = new FakePort();
    const sensor = await connect(port);
    expect(sensor.getStatus()).toBe("waiting");

    port.send("RPM:60\n");
    await settle();
    expect(sensor.getStatus()).toBe("pedaling");

    port.send("RPM:0.0\n");
    await settle();
    expect(sensor.getStatus()).toBe("stopped");

    await vi.advanceTimersByTimeAsync(3100);
    expect(sensor.getStatus()).toBe("lost");

    port.send("RPM:60\n");
    await settle();
    expect(sensor.getStatus()).toBe("pedaling");
  });

  it("接続しても一度もデータが来なければ通信途絶にする", async () => {
    const sensor = await connect(new FakePort());
    await vi.advanceTimersByTimeAsync(5000);
    expect(sensor.getStatus()).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1100);
    expect(sensor.getStatus()).toBe("lost");
  });

  it("一時的な受信エラーでは切断せず、読み続ける", async () => {
    const port = new FakePort();
    const sensor = await connect(port);
    port.glitch();
    await settle();
    port.send("RPM:60\n");
    await settle();
    expect(sensor.getStatus()).toBe("pedaling");
  });

  it("ケーブルが抜けたら切断とし、速度を0にする", async () => {
    const port = new FakePort();
    const sensor = await connect(port);
    port.send("RPM:60\n");
    await vi.advanceTimersByTimeAsync(400);
    expect(sensor.getRpm()).toBeGreaterThan(0);

    port.unplug();
    await settle();
    expect(sensor.getStatus()).toBe("disconnected");
    expect(sensor.getRpm()).toBe(0);
  });

  it("差し直したESP32へ、選択画面を出さずに再接続する", async () => {
    const port = new FakePort();
    const sensor = await connect(port);
    port.unplug();
    await settle();

    const replugged = new FakePort();
    granted = [new FakePort(0x1234), replugged];
    const reconnecting = sensor.reconnect();
    await vi.advanceTimersByTimeAsync(100);
    await reconnecting;

    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(replugged.openCount).toBe(1);
    expect(sensor.getStatus()).toBe("waiting");
  });

  it("許可済みのポートが開けなければ、選び直してもらう", async () => {
    const port = new FakePort();
    const sensor = await connect(port);
    port.openError = new DOMException("Failed to open", "NetworkError");
    const other = new FakePort();
    requestPort.mockResolvedValue(other);

    const reconnecting = sensor.reconnect();
    await vi.advanceTimersByTimeAsync(100);
    await reconnecting;

    expect(other.openCount).toBe(1);
  });

  it("ほかのアプリが使用中なら、対処がわかる文で知らせる", async () => {
    const port = new FakePort();
    port.openError = new DOMException("Failed to open", "NetworkError");
    await expect(connect(port)).rejects.toThrow("シリアルモニター");
  });
});
