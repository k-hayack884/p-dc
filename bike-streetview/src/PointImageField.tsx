import { useState } from "react";
import type { ChangeEvent } from "react";
import {
  IMAGE_CREDIT_MAX_LENGTH,
  pointImageUrl,
  shrinkImage,
} from "./modules/pointImages";
import type { PointImageDraft } from "./modules/pointImages";

export function PointImageField({
  label,
  ariaLabel,
  draft,
  onChange,
}: {
  label: string;
  ariaLabel: string;
  draft: PointImageDraft | null;
  onChange: (draft: PointImageDraft | null) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const blob = await shrinkImage(file);
      onChange({
        credit: draft?.credit ?? "",
        blob,
        previewUrl: URL.createObjectURL(blob),
      });
    } catch (pickError) {
      setError((pickError as Error).message);
    } finally {
      // 同じ画像をもう一度選べるようにする
      input.value = "";
      setLoading(false);
    }
  };

  return (
    <div className="point-image-field">
      <label className="point-image-picker">
        {label}（任意）
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label={ariaLabel}
          disabled={loading}
          onChange={pick}
        />
      </label>
      {loading && <p>画像を読み込んでいます…</p>}
      {error && (
        <p className="point-image-error" role="alert">
          {error}
        </p>
      )}
      {draft && (
        <div className="point-image-preview">
          <img
            src={"id" in draft ? pointImageUrl(draft.id) : draft.previewUrl}
            alt={`${label}のプレビュー`}
          />
          <div>
            <label>
              出典
              <input
                type="text"
                aria-label={`${ariaLabel}の出典`}
                value={draft.credit}
                maxLength={IMAGE_CREDIT_MAX_LENGTH}
                placeholder="例: 作品名／作者／所蔵先"
                onChange={(event) =>
                  onChange({ ...draft, credit: event.target.value })
                }
              />
            </label>
            <button type="button" onClick={() => onChange(null)}>
              画像を外す
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
