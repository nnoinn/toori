'use client';

import { useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { unstable_rethrow, usePathname } from 'next/navigation';

import { type Answer, askServer } from '@/components/ui/ask-server';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { NOTIFICATIONS_CHANGED_EVENT } from '@/server/notifications/inbox-types';
import { markRatingPromptShown, submitRating } from '@/server/ratings/actions';

import {
  RATING_PROMPT_THANKS,
  RATING_PROMPT_THANKS_MS,
  RATING_PROMPT_TITLE,
  ratingPromptLaterText,
  ratingPromptSubtitle,
  skipsRatingPrompt,
} from './rating-prompt-rules';
import {
  isFinalRatingFailure,
  RATING_PRIVACY_NOTE,
  RATING_SUBMIT_FAILED,
} from './reservations/[reservationId]/rating-texts';
import { StarButtons } from './reservations/[reservationId]/star-buttons';

/**
 * 끝날 즈음 별점 모달 (C-508 12/2 nnoinn, 연결 #23 #691). 고객 (tabs) 화면 틀에 하나 둔다(로그인·결제 같은 (focus) 화면에는 없다).
 * - 언제: 화면 틀이 열릴 때, 그리고 새 알림이 올 때(화면 안내가 새 알림을 찾으면 NOTIFICATIONS_CHANGED_EVENT) 서버에 묻는다(getRatingPrompt).
 *   저절로 묻는 것이라 매물 목록이 기다리지 않게 주소로 묻는다(askServer).
 *   별점 묻는 알림이 갈 때 투리를 보고 있으면 그 알림과 같이 뜨고, 아니면 끝난 뒤 24시간 안에 투리를 열 때 뜬다
 * - 몇 번: 창을 열 때 바로 띄웠다고 남긴다(markRatingPromptShown). 예약마다 한 번이고, 닫으면 내 예약 상세에서 7일 안에 남긴다
 * - 그 예약의 상세 화면을 보고 있으면 띄우지 않는다(같은 별점 칸이 있다)
 * - 별을 누르면 바로 저장하고(submitRating) 고맙다는 말을 잠깐 보여 준 뒤 닫는다. 실패하면 서버의 error.message를 보여 준다
 */
export function RatingPrompt() {
  const pathname = usePathname();
  const [prompt, setPrompt] = useState<Answer<'/api/ratings/prompt'>>(null);
  const [open, setOpen] = useState(false);
  const [score, setScore] = useState<number | null>(null);
  const [thanks, setThanks] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [pending, startTransition] = useTransition();
  // 알림 이벤트가 올 때 읽는 지금 주소와 창 상태
  const pathRef = useRef(pathname);
  const openRef = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    let disposed = false;
    let asking = false;
    async function ask() {
      if (asking || openRef.current) return;
      asking = true;
      try {
        const next = await askServer('/api/ratings/prompt');
        if (disposed || !next || openRef.current) return;
        if (skipsRatingPrompt(pathRef.current, next.reservationId)) return;
        openRef.current = true;
        setPrompt(next);
        setScore(null);
        setThanks(false);
        setMessage(null);
        setBlocked(false);
        setOpen(true);
        // 예약마다 한 번만 띄운다. 남기지 못해도 창은 그대로 둔다(다음에 한 번 더 뜰 뿐이다)
        void markRatingPromptShown(next.reservationId).catch(() => {});
      } catch {
        // 묻지 못하면 다음 알림이나 다음에 열 때 다시 묻는다
      } finally {
        asking = false;
      }
    }
    void ask();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, ask);
    return () => {
      disposed = true;
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, ask);
    };
  }, []);

  // 떠났다 돌아오면 Next.js가 화면을 상태 그대로 다시 보여준다(Activity). 열려 있던 창은 닫아 둔다
  useLayoutEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      openRef.current = false;
      setOpen(false);
    },
    [],
  );

  function close() {
    if (pending) return;
    if (closeTimer.current) clearTimeout(closeTimer.current);
    openRef.current = false;
    setOpen(false);
  }

  function choose(star: number) {
    if (!prompt || pending || thanks || blocked) return;
    const reservationId = prompt.reservationId;
    setScore(star);
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await submitRating({ reservationId, score: star });
        if (result.ok) {
          setThanks(true);
          closeTimer.current = setTimeout(() => {
            openRef.current = false;
            setOpen(false);
          }, RATING_PROMPT_THANKS_MS);
          return;
        }
        setScore(null);
        if (isFinalRatingFailure(result.error.code)) setBlocked(true);
        setMessage(result.error.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setScore(null);
        setMessage(maintenanceMessageOf(caught) ?? RATING_SUBMIT_FAILED);
      }
    });
  }

  if (!prompt) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : close())}>
      <DialogContent
        ref={contentRef}
        showCloseButton={!pending}
        // 처음에는 창 자체에 키보드 위치를 둔다. 첫 별에 두면 위치 표시(초록 테두리) 때문에 별 1개를 골라 둔 것처럼 보인다(12/5)
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{RATING_PROMPT_TITLE}</DialogTitle>
          <DialogDescription>{ratingPromptSubtitle(prompt)}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center">
          <StarButtons
            value={score}
            locked={pending || thanks || blocked}
            label={RATING_PROMPT_TITLE}
            onChoose={choose}
          />
        </div>
        {message ? (
          <p role="alert" className="text-center text-sm text-destructive">
            {message}
          </p>
        ) : thanks ? (
          <p role="status" className="text-center text-sm">
            {RATING_PROMPT_THANKS}
          </p>
        ) : null}
        <p className="text-center text-xs text-muted-foreground">
          {ratingPromptLaterText(new Date(prompt.closesAt))} {RATING_PRIVACY_NOTE}
        </p>
      </DialogContent>
    </Dialog>
  );
}
