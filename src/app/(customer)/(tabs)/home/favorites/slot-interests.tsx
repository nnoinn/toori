'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { Heart } from 'lucide-react';
import { cn } from 'cn';

import { customerJoinPath, loginPath } from '@/server/auth/paths';

import { loadInterestIds, setSlotInterest, setWindowInterest } from './actions';
import {
  type InterestTarget,
  interestKey,
  interestKeysFrom,
  SLOT_INTEREST_SAVE_FAILED,
  slotInterestFailureStep,
  slotInterestHeartLabel,
  withSlotInterest,
} from './slot-interest-rules';

/** 실패 안내를 띄워 두는 시간 */
const NOTICE_MS = 4000;

type SlotInterestsValue = {
  /** 내가 관심 표시한 매물·시간대(interestKey). 아직 읽는 중이면 null */
  keys: ReadonlySet<string> | null;
  /** 저장 중인 것(그동안 하트를 잠근다) */
  pending: ReadonlySet<string>;
  /** 켜거나 끈다. 바로 하트를 바꾸고 저장한다. 실패하면 되돌리고 안내할 말을 돌려준다(로그인으로 보낼 때는 null) */
  toggle: (target: InterestTarget, interested: boolean) => Promise<string | null>;
  /** 화면 위쪽에 잠깐 안내를 띄운다(카드 하트처럼 옆에 글을 둘 자리가 없을 때) */
  notify: (message: string) => void;
};

const SlotInterestsContext = createContext<SlotInterestsValue | null>(null);

/**
 * 관심 매물(C-211) 상태. 메뉴가 있는 고객 화면 틀((tabs)/layout.tsx)에 한 번 둔다.
 * 화면에 들어올 때 내 관심 매물·시간대 id를 한 번 읽고, 카드 하트와 매물·시간대 상세의 [관심 매물]이 이 값을 같이 쓴다.
 * 그래서 상세에서 누르고 목록으로 돌아와도(Next.js가 숨겨 두었던 화면) 하트가 맞게 보인다
 */
export function SlotInterestsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [keys, setKeys] = useState<ReadonlySet<string> | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    loadInterestIds()
      .then((result) => {
        if (alive) setKeys(result.ok ? interestKeysFrom(result.data) : new Set());
      })
      .catch(() => {
        // 읽지 못해도 하트는 쓸 수 있게 빈 모음으로 둔다(누르면 저장하면서 다시 확인한다)
        if (alive) setKeys(new Set());
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const toggle = useCallback(
    async (target: InterestTarget, interested: boolean): Promise<string | null> => {
      const key = interestKey(target);
      setKeys((prev) => withSlotInterest(prev ?? new Set(), key, interested));
      setPending((prev) => withSlotInterest(prev, key, true));
      const undo = () => setKeys((prev) => withSlotInterest(prev ?? new Set(), key, !interested));
      try {
        const result =
          target.kind === 'slot'
            ? await setSlotInterest({ slotId: target.id, interested })
            : await setWindowInterest({ windowId: target.id, interested });
        if (result.ok) return null;
        undo();
        const step = slotInterestFailureStep(result.error.code, result.error.message);
        const here = `${window.location.pathname}${window.location.search}`;
        if (step.kind === 'login') {
          router.push(loginPath('customer', here));
          return null;
        }
        if (step.kind === 'join') {
          router.push(customerJoinPath(here));
          return null;
        }
        return step.message;
      } catch (caught) {
        unstable_rethrow(caught);
        undo();
        return SLOT_INTEREST_SAVE_FAILED;
      } finally {
        setPending((prev) => withSlotInterest(prev, key, false));
      }
    },
    [router],
  );

  const value = useMemo(
    () => ({ keys, pending, toggle, notify: setNotice }),
    [keys, pending, toggle],
  );

  return (
    <SlotInterestsContext.Provider value={value}>
      {children}
      {notice ? (
        <p
          role="alert"
          className="fixed top-18 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-lg bg-foreground px-3 py-2 text-sm text-background shadow-md"
        >
          {notice}
        </p>
      ) : null}
    </SlotInterestsContext.Provider>
  );
}

/** 관심 매물 상태. 메뉴가 있는 고객 화면 밖이면 null */
export function useSlotInterests(): SlotInterestsValue | null {
  return useContext(SlotInterestsContext);
}

/**
 * 카드의 하트(C-211). 눌러도 상세로 가지 않고 관심 매물만 켜고 끈다. 한 시술 매물과 시간대 매물 모두 쓴다.
 * photo: 사진 위에 얹는 흰 동그라미(사진 카드). row: 배경 없는 아이콘 버튼(샵 묶음 안 짧은 줄).
 * 관심 매물을 다 읽기 전에는 그리지 않는다(비어 보였다가 채워지지 않게)
 */
export function SlotInterestHeart({
  target,
  menuName,
  variant = 'photo',
}: {
  target: InterestTarget;
  /** 카드의 메뉴 이름(시간대는 "여성 커트 외 2개"처럼 카드에 보이는 이름) */
  menuName: string;
  variant?: 'photo' | 'row';
}) {
  const interests = useSlotInterests();
  if (!interests || interests.keys === null) return null;
  const { keys, pending, toggle, notify } = interests;
  const key = interestKey(target);
  const on = keys.has(key);

  return (
    <button
      type="button"
      aria-label={slotInterestHeartLabel(menuName)}
      aria-pressed={on}
      disabled={pending.has(key)}
      onClick={async () => {
        const message = await toggle(target, !on);
        if (message) notify(message);
      }}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60',
        variant === 'photo'
          ? 'size-8 bg-background/90 shadow-sm ring-1 ring-foreground/10 hover:bg-background'
          : 'size-9 hover:bg-muted/60',
      )}
    >
      <Heart
        className={cn('size-4', on ? 'fill-primary text-primary' : 'text-foreground/70')}
        aria-hidden
      />
    </button>
  );
}
