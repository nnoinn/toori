'use client';

import { useId, useLayoutEffect, useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { submitRating } from '@/server/ratings/actions';

import {
  filledStars,
  isFinalRatingFailure,
  RATING_PRIVACY_NOTE,
  RATING_QUESTION,
  RATING_SAVED,
  RATING_SCORES,
  RATING_SUBMIT_FAILED,
  ratingStarLabel,
} from './rating-texts';
import { RatedView, StarIcon } from './rating-view';

/**
 * 별점 남기기 (C-508, 연결 #23 #691). 서버가 지금 남길 수 있다고 한 때(open)만 그린다.
 * 별을 고르고 [남기기] → 서버 함수 submitRating. 실패하면 서버의 error.message를 그대로 보여 준다.
 * 남기면 그 자리에서 남긴 별점 모양으로 바뀐다(이 서버 함수는 화면을 다시 읽지 않아서 새로 고침하지 않는다).
 * 별은 라디오 버튼이라 키보드 화살표로도 고르고, PC에서는 마우스를 올린 별까지 미리 채워 보인다
 */
export function RatingForm({
  reservationId,
  deadline,
}: {
  reservationId: string;
  deadline: string;
}) {
  const titleId = useId();
  // 화면마다 라디오 묶음 이름을 따로 둔다(숨겨 둔 다른 예약 화면과 섞이지 않게)
  const group = useId();
  const [score, setScore] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const [announce, setAnnounce] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [pending, startTransition] = useTransition();

  // 떠났다 돌아오면 Next.js가 이 화면을 상태 그대로 다시 보여준다(Activity). 잠깐 보이는 안내·실패는 지운다.
  // 남긴 별점은 그대로 둔다(돌아왔을 때 [남기기]가 다시 보이지 않게)
  useLayoutEffect(
    () => () => {
      setAnnounce(false);
      setMessage(null);
      setBlocked(false);
      setHovered(null);
    },
    [],
  );

  if (saved !== null) {
    return (
      <RatedView score={saved}>
        {announce ? (
          <p role="status" className="text-sm">
            {RATING_SAVED}
          </p>
        ) : null}
      </RatedView>
    );
  }

  const locked = pending || blocked;
  const filled = filledStars(score, hovered);

  function submit() {
    if (score === null || locked) return;
    const chosen = score;
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await submitRating({ reservationId, score: chosen });
        if (result.ok) {
          setSaved(result.data.score);
          setAnnounce(true);
          return;
        }
        if (isFinalRatingFailure(result.error.code)) setBlocked(true);
        setMessage(result.error.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setMessage(RATING_SUBMIT_FAILED);
      }
    });
  }

  return (
    <>
      <h3 id={titleId} className="font-semibold">
        {RATING_QUESTION}
      </h3>
      <div className="flex flex-wrap items-center gap-3">
        <fieldset
          aria-labelledby={titleId}
          disabled={locked}
          className="flex items-center"
          onPointerLeave={() => setHovered(null)}
        >
          {RATING_SCORES.map((star) => (
            <label
              key={star}
              className="relative grid size-9 place-items-center rounded-md has-[input:focus-visible]:ring-3 has-[input:focus-visible]:ring-ring/50 max-md:size-10"
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse' && !locked) setHovered(star);
              }}
            >
              {/* 별 그림 위를 덮는 투명한 라디오. 별을 누르면 이 라디오가 눌린다 */}
              <input
                type="radio"
                name={group}
                value={star}
                checked={score === star}
                aria-label={ratingStarLabel(star)}
                className="absolute inset-0 m-0 cursor-pointer appearance-none opacity-0 disabled:cursor-default"
                onChange={() => {
                  setScore(star);
                  // 고르면 마우스 미리보기를 지운다. 별을 누른 뒤 화살표 키로 바꿔도 고른 별까지 채워 보이게
                  setHovered(null);
                  setMessage(null);
                }}
              />
              <StarIcon filled={star <= filled} className="size-7" />
            </label>
          ))}
        </fieldset>
        <Button className="max-md:h-10" disabled={score === null || locked} onClick={submit}>
          {pending ? '남기는 중…' : '남기기'}
        </Button>
      </div>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {deadline} {RATING_PRIVACY_NOTE}
      </p>
    </>
  );
}
