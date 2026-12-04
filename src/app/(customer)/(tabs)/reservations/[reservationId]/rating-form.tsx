'use client';

import { useId, useLayoutEffect, useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { submitRating } from '@/server/ratings/actions';

import {
  filledStars,
  isFinalRatingFailure,
  RATING_PRIVACY_NOTE,
  RATING_QUESTION,
  RATING_SCORES,
  RATING_SUBMIT_FAILED,
  ratingSavedText,
  ratingStarLabel,
} from './rating-texts';
import { StarIcon } from './rating-view';

/**
 * 별점 남기고 고치기 (C-508, 연결 #23 #691). 서버가 지금 누를 수 있다고 한 때(open)만 그린다.
 * [남기기] 버튼 없이 별을 누르면 바로 서버 함수 submitRating으로 저장하고, 7일 안에는 다른 별을 눌러 고친다(12/2 nnoinn, #712).
 * 누른 별을 바로 채워 보여 주고, 실패하면 전에 남긴 별로 되돌리고 서버의 error.message를 보여 준다.
 * 저장하는 동안에는 다른 별을 받지 않는다(누른 순서와 저장 순서가 어긋나지 않게).
 * 별은 버튼이라 키보드로는 Tab으로 옮겨 Enter·Space로 누르고, PC에서는 마우스를 올린 별까지 미리 채워 보인다
 */
export function RatingForm({
  reservationId,
  initialScore,
  deadline,
}: {
  reservationId: string;
  /** 이미 남긴 별(없으면 null) */
  initialScore: number | null;
  deadline: string;
}) {
  const titleId = useId();
  // 서버에 저장된 별과 지금 채워 보여 주는 별. 누르면 보여 주는 별을 먼저 바꾸고, 저장되면 저장된 별도 맞춘다
  const [saved, setSaved] = useState<number | null>(initialScore);
  const [shown, setShown] = useState<number | null>(initialScore);
  const [hovered, setHovered] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [pending, startTransition] = useTransition();

  // 떠났다 돌아오면 Next.js가 이 화면을 상태 그대로 다시 보여준다(Activity). 잠깐 보이는 안내·실패는 지운다
  useLayoutEffect(
    () => () => {
      setNotice(null);
      setMessage(null);
      setBlocked(false);
      setHovered(null);
    },
    [],
  );

  const locked = pending || blocked;
  const filled = filledStars(shown, locked ? null : hovered);

  function choose(star: number) {
    if (locked || star === shown || saved !== null) return;
    const previous = saved;
    setShown(star);
    setHovered(null);
    setNotice(null);
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await submitRating({ reservationId, score: star });
        if (result.ok) {
          setSaved(result.data.score);
          setShown(result.data.score);
          setNotice(ratingSavedText(previous));
          return;
        }
        setShown(previous);
        if (isFinalRatingFailure(result.error.code)) setBlocked(true);
        setMessage(result.error.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setShown(previous);
        setMessage(RATING_SUBMIT_FAILED);
      }
    });
  }

  return (
    <>
      <h3 id={titleId} className="font-semibold">
        {RATING_QUESTION}
      </h3>
      <div
        role="group"
        aria-labelledby={titleId}
        className="flex items-center"
        onPointerLeave={() => setHovered(null)}
      >
        {RATING_SCORES.map((star) => (
          <button
            key={star}
            type="button"
            aria-label={ratingStarLabel(star)}
            aria-pressed={shown === star}
            // disabled 대신 aria-disabled: 저장하는 동안에도 키보드 자리(포커스)를 잃지 않게
            aria-disabled={locked || undefined}
            className="grid size-9 place-items-center rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-disabled:cursor-default max-md:size-10"
            onPointerEnter={(event) => {
              if (event.pointerType === 'mouse' && !locked) setHovered(star);
            }}
            onClick={() => choose(star)}
          >
            <StarIcon filled={star <= filled} className="size-7" />
          </button>
        ))}
      </div>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {deadline} {RATING_PRIVACY_NOTE}
      </p>
    </>
  );
}
