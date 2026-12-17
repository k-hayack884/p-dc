import { act } from "react";
import { createRoot } from "react-dom/client";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import App from "./App";
import { saveCustomRoute } from "./modules/customRoutes";
import type { CustomRoute } from "./modules/customRoutes";
import {
  loadRouteProgress,
  saveRouteProgress,
} from "./modules/routeProgress";

const customRoutesStore = vi.hoisted(() => ({
  routes: [] as CustomRoute[],
}));

vi.mock("./modules/customRoutes", () => ({
  loadCustomRoutes: vi.fn(async () => customRoutesStore.routes),
  saveCustomRoute: vi.fn(async (request, result) => {
    const customRoute: CustomRoute = {
      id: `custom-${customRoutesStore.routes.length + 1}`,
      createdAt: new Date().toISOString(),
      request,
      route: result.route,
      routeType: result.routeType,
    };
    customRoutesStore.routes = [customRoute, ...customRoutesStore.routes];
    return customRoute;
  }),
  putCustomRoute: vi.fn(),
  deleteCustomRoute: vi.fn(async (routeId: string) => {
    customRoutesStore.routes = customRoutesStore.routes.filter(
      (route) => route.id !== routeId
    );
  }),
}));

function findButtonByText(container: HTMLElement, text: string) {
  return Array.from(
    container.querySelectorAll<HTMLButtonElement>("button")
  ).find((button) => button.textContent?.includes(text));
}

function updateTextArea(textarea: HTMLTextAreaElement, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value"
  )?.set;
  valueSetter?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function updateInput(input: HTMLInputElement, value: string) {
  const valueSetter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value"
  )?.set;
  valueSetter?.call(input, value);
  input.dispatchEvent(new InputEvent("input", { bubbles: true, data: value }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

vi.mock("./modules/kmzRouteLoader", () => ({
  loadRouteFromKmzUrl: vi.fn().mockResolvedValue({
    name: "テストルート",
    intervalMeters: 50,
    points: [
      {
        lat: 34.7,
        lng: 135.5,
        distance: 0,
        elevation: 0,
        grade: 0,
        heading: 0,
      },
      {
        lat: 34.71,
        lng: 135.51,
        distance: 100,
        elevation: 0,
        grade: 0,
        heading: 45,
      },
    ],
  }),
}));

describe("Appのルート画面遷移", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    (
      globalThis as typeof globalThis & {
        IS_REACT_ACT_ENVIRONMENT: boolean;
      }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    window.localStorage.clear();
    customRoutesStore.routes = [];
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  afterEach(() => {
    container.remove();
    vi.unstubAllGlobals();
  });

  it("走行画面のinline styleをルート選択画面へ引き継がない", async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    const routeButton = findButtonByText(container, "大阪・淀川");
    expect(routeButton).toBeDefined();

    await act(async () => {
      routeButton?.click();
      await Promise.resolve();
    });

    await vi.waitFor(() => {
      expect(container.querySelector(".app")).not.toBeNull();
    });

    const runningFirstChild =
      container.querySelector<HTMLElement>(".app > div");
    expect(runningFirstChild).not.toBeNull();
    runningFirstChild?.style.setProperty("background", "white");

    const returnButton = findButtonByText(container, "ルート変更");
    expect(returnButton).toBeDefined();

    await act(async () => {
      returnButton?.click();
    });

    const selectionPanel =
      container.querySelector<HTMLElement>(".route-selection-panel");
    expect(selectionPanel).not.toBe(runningFirstChild);
    expect(selectionPanel?.style.background).toBe("");

    await act(async () => {
      root.unmount();
    });
  });

  it("リセット確認で承認するまで進捗を削除しない", async () => {
    saveRouteProgress("osaka-kyoto", 500);
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });
    const routeButton = findButtonByText(container, "大阪・淀川");

    await act(async () => {
      routeButton?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(container.querySelector(".app")).not.toBeNull();
    });

    const openResetButton = findButtonByText(container, "リセット");
    await act(async () => {
      openResetButton?.click();
    });

    expect(
      container.querySelector('[role="dialog"]')
    ).not.toBeNull();
    expect(loadRouteProgress("osaka-kyoto")).toBe(500);

    const cancelButton = findButtonByText(container, "キャンセル");
    await act(async () => {
      cancelButton?.click();
    });
    expect(loadRouteProgress("osaka-kyoto")).toBe(500);

    await act(async () => {
      openResetButton?.click();
    });
    const resetButton = findButtonByText(container, "リセットする");
    await act(async () => {
      resetButton?.click();
    });

    expect(loadRouteProgress("osaka-kyoto")).toBe(0);

    await act(async () => {
      root.unmount();
    });
  });

  it("ゴール到着時は総距離も小数2桁で表示しゴール演出を出す", async () => {
    saveRouteProgress("osaka-kyoto", 100);
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });
    const routeButton = findButtonByText(container, "大阪・淀川");

    await act(async () => {
      routeButton?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(container.querySelector(".app")).not.toBeNull();
    });

    expect(container.textContent).toContain("距離 0.10 km / 0.10 km");
    expect(container.textContent).toContain("ゴール到着");
    expect(container.textContent).toContain("ゴール！");

    await act(async () => {
      root.unmount();
    });
  });

  it("最後に走った途中のルートを「前回の続き」から再開できる", async () => {
    const ride = (id: string, routeId: string, endedAt: string) => ({
      id,
      routeId,
      routeName: "テストルート",
      input: "serial",
      startedAt: endedAt,
      endedAt,
      seconds: 1500,
      distanceM: 40,
      routeTotalM: 100,
    });
    const today = new Date();
    window.localStorage.setItem(
      "bike-streetview:ride-history",
      JSON.stringify([
        ride("a", "osaka-kyoto", new Date(today.getTime() - 1).toISOString()),
        // 削除済みのルートは、新しくても選ばない
        ride("b", "custom-deleted", today.toISOString()),
      ])
    );
    saveRouteProgress("osaka-kyoto", 40);
    saveRouteProgress("custom-deleted", 40);
    const root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    expect(container.querySelector(".week-ride-panel")?.textContent).toContain(
      "50分"
    );
    const resumeButton = findButtonByText(container, "前回の続き");
    expect(resumeButton?.textContent).toContain("大阪・淀川");

    await act(async () => {
      resumeButton?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(container.textContent).toContain("距離 0.04 km / 0.10 km");
    });

    await act(async () => {
      root.unmount();
    });
  });

  it("走行画面に現在位置ミニマップを表示する", async () => {
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });
    const routeButton = findButtonByText(container, "大阪・淀川");

    await act(async () => {
      routeButton?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(container.querySelector(".app")).not.toBeNull();
    });

    expect(
      container.querySelector('[aria-label="現在位置ミニマップ"]')
    ).not.toBeNull();
    expect(container.textContent).toContain("ルート位置");

    await act(async () => {
      root.unmount();
    });
  });

  it("ミニマップに入力した地点名を表示する", async () => {
    await saveCustomRoute(
      {
        name: "ラベルテスト",
        origin: {
          latitude: 34.7,
          longitude: 135.5,
          label: "出発地名",
        },
        destination: {
          latitude: 34.72,
          longitude: 135.52,
          label: "目的地名",
        },
        intermediates: [
          {
            latitude: 34.71,
            longitude: 135.51,
            label: "経由地名",
          },
        ],
        travelMode: "DRIVE",
        includeElevation: false,
      },
      {
        route: {
          name: "ラベルテスト",
          intervalMeters: 50,
          points: [
            {
              lat: 34.7,
              lng: 135.5,
              distance: 0,
              elevation: 0,
              grade: 0,
              heading: 0,
            },
            {
              lat: 34.71,
              lng: 135.51,
              distance: 50,
              elevation: 0,
              grade: 0,
              heading: 45,
            },
            {
              lat: 34.72,
              lng: 135.52,
              distance: 100,
              elevation: 0,
              grade: 0,
              heading: 45,
            },
          ],
        },
        routeType: "車ルート",
      }
    );
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });
    const routeButton = findButtonByText(container, "ラベルテスト");

    await act(async () => {
      routeButton?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(container.querySelector(".app")).not.toBeNull();
    });

    expect(container.textContent).toContain("出発地名");
    expect(container.textContent).toContain("経由地名");
    expect(container.textContent).toContain("目的地名");
    expect(container.textContent).toContain("経由地名まであと 0.05km");

    await act(async () => {
      root.unmount();
    });
  });

  it("ルート編集で地点ラベルを変更してミニマップに反映できる", async () => {
    await saveCustomRoute(
      {
        name: "ラベル編集テスト",
        origin: {
          latitude: 34.7,
          longitude: 135.5,
          label: "旧出発地",
        },
        destination: {
          latitude: 34.72,
          longitude: 135.52,
          label: "旧目的地",
        },
        intermediates: [
          {
            latitude: 34.71,
            longitude: 135.51,
            label: "旧経由地",
          },
        ],
        travelMode: "DRIVE",
        includeElevation: false,
      },
      {
        route: {
          name: "ラベル編集テスト",
          intervalMeters: 50,
          points: [
            {
              lat: 34.7,
              lng: 135.5,
              distance: 0,
              elevation: 0,
              grade: 0,
              heading: 0,
            },
            {
              lat: 34.71,
              lng: 135.51,
              distance: 50,
              elevation: 0,
              grade: 0,
              heading: 45,
            },
            {
              lat: 34.72,
              lng: 135.52,
              distance: 100,
              elevation: 0,
              grade: 0,
              heading: 45,
            },
          ],
        },
        routeType: "車ルート",
      }
    );
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });

    const pointEditButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="ラベル編集テストの地点ラベルを編集"]'
    );
    expect(pointEditButton).not.toBeNull();

    await act(async () => {
      pointEditButton?.click();
    });

    const startInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="ラベル編集テストの出発地ラベル"]'
    );
    const waypointInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="ラベル編集テストの経由地1ラベル"]'
    );
    const goalInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="ラベル編集テストの目的地ラベル"]'
    );
    expect(startInput).not.toBeNull();
    expect(waypointInput).not.toBeNull();
    expect(goalInput).not.toBeNull();

    await act(async () => {
      updateInput(startInput as HTMLInputElement, "新出発地");
    });
    await act(async () => {
      updateInput(waypointInput as HTMLInputElement, "新経由地");
    });
    await act(async () => {
      updateInput(goalInput as HTMLInputElement, "新目的地");
    });

    expect(startInput?.value).toBe("新出発地");
    expect(waypointInput?.value).toBe("新経由地");
    expect(goalInput?.value).toBe("新目的地");

    const saveButton = container.querySelector<HTMLButtonElement>(
      ".point-label-editor-actions button[type='submit']"
    );
    expect(saveButton).not.toBeNull();
    await act(async () => {
      saveButton?.click();
    });
    expect(
      window.localStorage.getItem("bike-streetview:route-point-labels")
    ).toContain("新出発地");

    const routeButton = findButtonByText(container, "ラベル編集テスト");
    await act(async () => {
      routeButton?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(container.querySelector(".app")).not.toBeNull();
    });

    expect(container.textContent).toContain("新出発地");
    expect(container.textContent).toContain("新経由地");
    expect(container.textContent).toContain("新目的地");
    expect(container.textContent).not.toContain("旧出発地");
    expect(container.textContent).not.toContain("旧経由地");
    expect(container.textContent).not.toContain("旧目的地");

    await act(async () => {
      root.unmount();
    });
  });

  it("ルート編集で入れた解説を、経由地とゴールに着いたときに出す", async () => {
    let frame: FrameRequestCallback = () => undefined;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frame = callback;
      return 1;
    });
    const point = (distance: number) => ({
      lat: 34.7 + distance / 10000,
      lng: 135.5,
      distance,
      elevation: 0,
      grade: 0,
      heading: 0,
    });
    const waypoint = (distance: number, label: string) => ({
      latitude: 34.7 + distance / 10000,
      longitude: 135.5,
      label,
    });
    await saveCustomRoute(
      {
        name: "解説テスト",
        origin: waypoint(0, "出発"),
        destination: waypoint(100, "終点"),
        intermediates: [waypoint(50, "大江橋")],
        travelMode: "DRIVE",
        includeElevation: false,
      },
      {
        route: {
          name: "解説テスト",
          intervalMeters: 50,
          points: [point(0), point(50), point(100)],
        },
        routeType: "車ルート",
      }
    );
    const root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });
    const openEditor = () =>
      act(async () => {
        container
          .querySelector<HTMLButtonElement>(
            'button[aria-label="解説テストの地点ラベルを編集"]'
          )
          ?.click();
      });
    const field = (name: string) =>
      container.querySelector<HTMLTextAreaElement>(
        `textarea[aria-label="解説テストの${name}の解説"]`
      ) as HTMLTextAreaElement;
    await openEditor();
    expect(field("経由地1").maxLength).toBe(1000);
    await act(async () => {
      updateTextArea(field("経由地1"), "橋の解説\n二行目");
      updateTextArea(field("目的地"), "あ".repeat(1001));
    });
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          ".point-label-editor-actions button[type='submit']"
        )
        ?.click();
    });
    await openEditor();
    expect(field("経由地1").value).toBe("橋の解説\n二行目");
    expect(field("目的地").value).toHaveLength(1000);
    await act(async () => {
      findButtonByText(container, "キャンセル")?.click();
    });

    await act(async () => {
      findButtonByText(container, "解説テスト")?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(container.querySelector(".app .hud")).not.toBeNull();
    });
    for (let i = 0; i < 36; i += 1) {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp" }));
    }
    // 時速36kmで0.5秒ずつ（1コマ5m）進める
    let time = performance.now();
    const ride = async (frames: number) => {
      for (let i = 0; i < frames; i += 1) {
        time += 500;
        await act(async () => frame(time));
      }
    };
    const guide = () => container.querySelector(".arrival-guide");

    await ride(8);
    expect(guide()).toBeNull();
    await ride(3);
    expect(guide()?.querySelector("h2")?.textContent).toBe("大江橋");
    expect(guide()?.querySelector("p")?.textContent).toBe("橋の解説\n二行目");

    await ride(12);
    expect(container.textContent).toContain("ゴール！");
    expect(guide()?.querySelector("h2")?.textContent).toBe("終点");

    await act(async () => {
      findButtonByText(container, "ルート選択へ戻る")?.click();
    });
    expect(guide()).toBeNull();
    await act(async () => {
      root.unmount();
    });
  });

  it("ルート一覧から標準ルートを削除して復元できる", async () => {
    saveRouteProgress("esaka-minoh-kayano", 500);
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });

    expect(container.textContent).toContain("江坂 → 箕面萱野");
    const deleteButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="江坂 → 箕面萱野を削除"]'
    );
    expect(deleteButton).not.toBeNull();

    await act(async () => {
      deleteButton?.click();
    });

    expect(container.textContent).not.toContain("江坂 → 箕面萱野");
    expect(loadRouteProgress("esaka-minoh-kayano")).toBe(0);

    const restoreButton = findButtonByText(container, "標準ルートを復元");
    expect(restoreButton).toBeDefined();

    await act(async () => {
      restoreButton?.click();
    });

    expect(container.textContent).toContain("江坂 → 箕面萱野");

    await act(async () => {
      root.unmount();
    });
  });

  it("ルート削除をキャンセルすると削除しない", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);
    saveRouteProgress("esaka-minoh-kayano", 500);
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });

    const deleteButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="江坂 → 箕面萱野を削除"]'
    );
    expect(deleteButton).not.toBeNull();

    await act(async () => {
      deleteButton?.click();
    });

    expect(container.textContent).toContain("江坂 → 箕面萱野");
    expect(loadRouteProgress("esaka-minoh-kayano")).toBe(500);

    await act(async () => {
      root.unmount();
    });
  });

  it("ルート説明を編集して保存できる", async () => {
    let root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });

    const editButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="江坂 → 箕面萱野を編集"]'
    );
    expect(editButton).not.toBeNull();

    await act(async () => {
      editButton?.click();
    });

    const textarea = container.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="江坂 → 箕面萱野の説明"]'
    );
    expect(textarea).not.toBeNull();

    await act(async () => {
      updateTextArea(textarea as HTMLTextAreaElement, "北摂ヒルクライム確認用");
    });

    const saveButton = findButtonByText(container, "保存");
    await act(async () => {
      saveButton?.click();
    });

    expect(container.textContent).toContain("北摂ヒルクライム確認用");

    await act(async () => {
      root.unmount();
    });

    container.innerHTML = "";
    root = createRoot(container);
    await act(async () => {
      root.render(<App />);
    });

    expect(container.textContent).toContain("北摂ヒルクライム確認用");

    await act(async () => {
      root.unmount();
    });
  });

  it("ルート名を編集して走行画面にも反映できる", async () => {
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });

    const editButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="大阪・淀川 → 京都御所を編集"]'
    );
    expect(editButton).not.toBeNull();

    await act(async () => {
      editButton?.click();
    });

    const titleInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="大阪・淀川 → 京都御所のルート名"]'
    );
    expect(titleInput).not.toBeNull();

    await act(async () => {
      updateInput(titleInput as HTMLInputElement, "淀川サイクリング");
    });

    const saveButton = findButtonByText(container, "保存");
    await act(async () => {
      saveButton?.click();
    });

    expect(container.textContent).toContain("淀川サイクリング");
    expect(container.textContent).not.toContain("大阪・淀川 → 京都御所");

    const routeButton = findButtonByText(container, "淀川サイクリング");
    await act(async () => {
      routeButton?.click();
      await Promise.resolve();
    });

    await vi.waitFor(() => {
      expect(container.querySelector(".app")).not.toBeNull();
    });

    expect(container.querySelector(".route-name")?.textContent).toBe(
      "淀川サイクリング"
    );

    await act(async () => {
      root.unmount();
    });
  });

  it("ルート選択画面から地図プレビューを開ける", async () => {
    const root = createRoot(container);

    await act(async () => {
      root.render(<App />);
    });

    const previewButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="大阪・淀川 → 京都御所の地図を確認"]'
    );
    expect(previewButton).not.toBeNull();

    await act(async () => {
      previewButton?.click();
      await Promise.resolve();
    });

    await vi.waitFor(() => {
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    });

    expect(container.textContent).toContain("ROUTE PREVIEW");
    expect(container.textContent).toContain("大阪・淀川 → 京都御所");
    expect(
      container.querySelector(".route-preview-map") ??
        container.textContent?.includes("地図確認には")
    ).toBeTruthy();

    const closeButton = findButtonByText(container, "閉じる");
    await act(async () => {
      closeButton?.click();
    });

    expect(container.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});
