'use client';

import { useId, useLayoutEffect, useState } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { submitRating } from '@/server/ratings/actions';

import {
  isFinalRatingFailure,
  RATING_PRIVACY_NOTE,
  RATING_QUESTION,
  RATING_SUBMIT_FAILED,
  ratingSavedText,
} from './rating-texts';
import { StarButtons } from './star-buttons';

/**
 * 별점 남기고 고치기 (C-508, 연결 #23 #691). 서버가 지금 누를 수 있다고 한 때(open)만 그린다.
 * [남기기] 버튼 없이 별을 누르면 바로 서버 함수 submitRating으로 저장하고, 7일 안에는 다른 별을 눌러 고친다(12/2 nnoinn, #712).
 * 누른 별을 바로 채워 보여 주고, 실패하면 전에 남긴 별로 되돌리고 서버의 error.message를 보여 준다.
 * 저장하는 동안에는 다른 별을 받지 않는다(누른 순서와 저장 순서가 어긋나지 않게). 별 버튼은 끝날 즈음 모달과 같이 쓴다(star-buttons.tsx)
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
  const [notice, setNotice] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const { pending, run } = useLeavableTask({ keepWaiting: true });

  // 떠났다 돌아오면 Next.js가 이 화면을 상태 그대로 다시 보여준다(Activity). 잠깐 보이는 안내·실패는 지운다
  useLayoutEffect(
    () => () => {
      setNotice(null);
      setMessage(null);
      setBlocked(false);
    },
    [],
  );

  const locked = pending || blocked;

  function choose(star: number) {
    if (locked || star === shown) return;
    const previous = saved;
    setShown(star);
    setNotice(null);
    setMessage(null);
    run(async () => {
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
        setMessage(maintenanceMessageOf(caught) ?? RATING_SUBMIT_FAILED);
      }
    });
  }

  return (
    <>
      <h3 id={titleId} className="font-semibold">
        {RATING_QUESTION}
      </h3>
      <StarButtons value={shown} locked={locked} labelledBy={titleId} onChoose={choose} />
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
