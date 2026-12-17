import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { pointImageUrl } from "./modules/pointImages";
import type { PointImage } from "./modules/pointImages";

/** 到着してから景色がこの回数切り替わったら、解説を閉じる */
const CLOSE_AFTER_PANO_MOVES = 5;
/** App.cssの.arrival-guideのフェードと合わせる [ms] */
const FADE_OUT_MS = 500;

export type ArrivalGuideContent = {
  id: string;
  title: string;
  description: string;
  image?: PointImage;
  /** 到着した時点のStreet View移動回数 */
  panoCount: number;
};

function EnlargedImage({
  image,
  title,
  onClose,
}: {
  image: PointImage;
  title: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  return createPortal(
    <div
      className="enlarged-image"
      role="dialog"
      aria-label={`${title}の画像`}
      onClick={onClose}
    >
      <button type="button" aria-label="拡大を閉じる" onClick={onClose}>
        ×
      </button>
      <img src={pointImageUrl(image.id)} alt={image.credit || title} />
      {image.credit && <p>{image.credit}</p>}
    </div>,
    document.body
  );
}

/**
 * 経由地やゴールに着いたときの解説。走行は止めない。
 * 次の地点の解説に替わるときは、keyを変えて表示し直すこと。
 */
export function ArrivalGuide({
  guide,
  panoCount,
  onClosed,
}: {
  guide: ArrivalGuideContent;
  panoCount: number;
  onClosed: (id: string) => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const [enlarged, setEnlarged] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  // 画像を拡大して見ている間は、景色が進んでも閉じない
  const closing =
    dismissed ||
    (!enlarged && panoCount - guide.panoCount >= CLOSE_AFTER_PANO_MOVES);
  const image = imageFailed ? undefined : guide.image;

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => onClosed(guide.id), FADE_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [closing, guide.id, onClosed]);

  return (
    <section
      className={`arrival-guide${closing ? " is-closing" : ""}`}
      role="dialog"
      aria-labelledby="arrival-guide-title"
    >
      <header>
        <h2 id="arrival-guide-title">{guide.title}</h2>
        <button
          type="button"
          aria-label="解説を閉じる"
          onClick={() => setDismissed(true)}
        >
          ×
        </button>
      </header>
      <div className="arrival-guide-body">
        {image && (
          <figure>
            <button
              type="button"
              aria-label="画像を拡大"
              onClick={() => setEnlarged(true)}
            >
              <img
                src={pointImageUrl(image.id)}
                alt={image.credit || guide.title}
                onError={() => setImageFailed(true)}
              />
            </button>
            {image.credit && <figcaption>{image.credit}</figcaption>}
          </figure>
        )}
        {guide.description && <p>{guide.description}</p>}
      </div>
      {image && enlarged && (
        <EnlargedImage
          image={image}
          title={guide.title}
          onClose={() => setEnlarged(false)}
        />
      )}
    </section>
  );
}
