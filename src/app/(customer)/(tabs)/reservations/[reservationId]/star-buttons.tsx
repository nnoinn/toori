import { useLayoutEffect, useState } from 'react';

import { filledStars, RATING_SCORES, ratingStarLabel } from './rating-texts';
import { StarIcon } from './rating-view';

/**
 * 누르는 별 다섯 개 (C-508). 내 예약 상세의 별점 칸(rating-form.tsx)과 끝날 즈음 별점 모달(../../rating-prompt.tsx)이 같이 쓴다.
 * 별은 버튼(aria-pressed)이라 키보드로는 Tab으로 옮겨 Enter·Space로 누른다. 화살표 키로 여러 번 저장되지 않게 라디오로 두지 않는다.
 * 함수(onChoose)를 받아서 'use client' 파일(rating-form.tsx, rating-prompt.tsx) 안에서만 쓴다.
 * PC에서는 마우스를 올린 별까지 미리 채워 보인다. locked면 누르지 않는다(키보드 자리를 잃지 않게 disabled 대신 aria-disabled)
 */
export function StarButtons({
  value,
  locked,
  labelledBy,
  label,
  onChoose,
}: {
  /** 지금 켜 둘 별(없으면 null) */
  value: number | null;
  locked: boolean;
  /** 별 묶음의 이름이 되는 제목 id. 제목 id를 쓸 수 없으면(모달) label로 이름을 준다 */
  labelledBy?: string;
  label?: string;
  onChoose: (star: number) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const filled = filledStars(value, locked ? null : hovered);

  // 떠났다 돌아오면 Next.js가 이 화면을 상태 그대로 다시 보여준다(Activity). 마우스 미리보기는 지운다
  useLayoutEffect(() => () => setHovered(null), []);

  return (
    <div
      role="group"
      aria-labelledby={labelledBy}
      aria-label={label}
      className="flex items-center"
      onPointerLeave={() => setHovered(null)}
    >
      {RATING_SCORES.map((star) => (
        <button
          key={star}
          type="button"
          aria-label={ratingStarLabel(star)}
          aria-pressed={value === star}
          aria-disabled={locked || undefined}
          className="grid size-9 place-items-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:cursor-default max-md:size-10"
          onPointerEnter={(event) => {
            if (event.pointerType === 'mouse' && !locked) setHovered(star);
          }}
          onClick={() => {
            if (locked) return;
            setHovered(null);
            onChoose(star);
          }}
        >
          <StarIcon filled={star <= filled} className="size-7" />
        </button>
      ))}
    </div>
  );
}
