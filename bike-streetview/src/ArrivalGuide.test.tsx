import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArrivalGuide } from "./ArrivalGuide";
import type { PointImage } from "./modules/pointImages";

const guide = {
  id: "w1",
  title: "大江橋",
  description: "一行目\n二行目",
  panoCount: 28,
};

describe("ArrivalGuide", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onClosed = vi.fn();
  const show = (panoCount: number, image?: PointImage) =>
    act(async () =>
      root.render(
        <ArrivalGuide
          guide={{ ...guide, image }}
          panoCount={panoCount}
          onClosed={onClosed}
        />
      )
    );
  const isClosing = () =>
    container.querySelector(".arrival-guide")?.classList.contains("is-closing");

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    onClosed.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("景色が5回切り替わるとフェードアウトして閉じる", async () => {
    await show(28);
    expect(container.querySelector("h2")?.textContent).toBe("大江橋");
    expect(container.querySelector("p")?.textContent).toBe("一行目\n二行目");

    await show(32);
    await act(async () => vi.advanceTimersByTime(10000));
    expect(isClosing()).toBe(false);

    await show(33);
    expect(isClosing()).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(500));
    expect(onClosed).toHaveBeenCalledWith("w1");
  });

  it("画像と出典を出し、拡大中は景色が進んでも閉じない", async () => {
    const image = { id: "img-1", credit: "名所江戸百景／歌川広重" };
    await show(28, image);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/point-images/img-1"
    );
    expect(container.querySelector("figcaption")?.textContent).toBe(
      image.credit
    );

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="画像を拡大"]')
        ?.click()
    );
    expect(document.querySelector(".enlarged-image")).not.toBeNull();
    await show(40, image);
    expect(isClosing()).toBe(false);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(document.querySelector(".enlarged-image")).toBeNull();
    expect(isClosing()).toBe(true);
  });

  it("画像を読み込めなければ、文章だけを出す", async () => {
    await show(28, { id: "missing", credit: "出典" });
    await act(async () => {
      container.querySelector("img")?.dispatchEvent(new Event("error"));
    });
    expect(container.querySelector("figure")).toBeNull();
    expect(container.querySelector("p")?.textContent).toBe("一行目\n二行目");
  });

  it("×ボタンでフェードアウトして閉じる", async () => {
    await show(28);
    await act(async () => container.querySelector("button")?.click());
    expect(isClosing()).toBe(true);
    await act(async () => vi.advanceTimersByTime(500));
    expect(onClosed).toHaveBeenCalledWith("w1");
  });
});
