'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { Heart } from 'lucide-react';
import { cn } from 'cn';

import { maintenanceMessageOf } from '@/lib/maintenance-message';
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
import { rememberMark } from './use-saved-marks';

/** 실패 안내를 띄워 두는 시간 */
const NOTICE_MS = 4000;

type InterestState = {
  /** 내가 관심 표시한 매물·시간대(interestKey). 아직 읽는 중이면 null */
  keys: ReadonlySet<string> | null;
  /** 저장 중인 것(그동안 하트를 잠근다) */
  pending: ReadonlySet<string>;
};

/** 서버 화면과 처음 그리는 화면의 값(아직 읽는 중). 같은 값을 계속 돌려줘야 해서 하나만 만든다 */
const INITIAL_STATE: InterestState = { keys: null, pending: new Set() };
const initialSnapshot = () => INITIAL_STATE;
const subscribeNothing = () => () => {};

/**
 * 관심 매물 값을 들고 있는 작은 저장소. 값이 바뀌면 구독한 하트만 다시 그린다.
 * React context 값을 바꾸면 아직 다 그리지 못한 화면(스트리밍 중인 Suspense)까지 처음부터 다시 그려서
 * 느린 컴퓨터에서 화면이 두 번 그려지거나 버튼이 잠깐 안 눌렸다(#667 E2E). 그래서 context에는 바뀌지 않는 저장소만 둔다.
 * 내 관심 매물은 하트나 [관심 매물]이 처음 화면에 나올 때 한 번 읽는다(하트가 없는 화면은 서버에 묻지 않는다)
 */
function createInterestStore() {
  let state = INITIAL_STATE;
  let requested = false;
  const listeners = new Set<() => void>();
  const loaded = (keys: Set<string>) => {
    state = { ...state, keys };
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    /** 아직 읽지 않았으면 읽는다. 여러 하트가 불러도 한 번만 묻는다 */
    ensureLoaded() {
      if (requested) return;
      requested = true;
      loadInterestIds()
        .then((result) => loaded(result.ok ? interestKeysFrom(result.data) : new Set()))
        // 읽지 못해도 하트는 쓸 수 있게 빈 모음으로 둔다(누르면 저장하면서 다시 확인한다)
        .catch(() => loaded(new Set()));
    },
    /** 화면 틀이 숨었다가 다시 보이면(로그인하고 돌아온 경우 등) 다음 하트가 다시 읽게 한다 */
    forget() {
      requested = false;
    },
    update(next: (prev: InterestState) => InterestState) {
      state = next(state);
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

type InterestStore = ReturnType<typeof createInterestStore>;

type Toggle = (target: InterestTarget, interested: boolean) => Promise<string | null>;

type SlotInterestsContextValue = {
  store: InterestStore;
  toggle: Toggle;
  notify: (message: string) => void;
};

type SlotInterestsValue = InterestState & {
  /** 켜거나 끈다. 바로 하트를 바꾸고 저장한다. 실패하면 되돌리고 안내할 말을 돌려준다(로그인으로 보낼 때는 null) */
  toggle: Toggle;
  /** 화면 위쪽에 잠깐 안내를 띄운다(카드 하트처럼 옆에 글을 둘 자리가 없을 때) */
  notify: (message: string) => void;
};

const SlotInterestsContext = createContext<SlotInterestsContextValue | null>(null);

/**
 * 관심 매물(C-211) 상태. 메뉴가 있는 고객 화면 틀((tabs)/layout.tsx)에 한 번 둔다.
 * 하트가 처음 나올 때 내 관심 매물·시간대 id를 한 번 읽고, 카드 하트와 매물·시간대 상세의 [관심 매물]이 이 값을 같이 쓴다.
 * 그래서 상세에서 누르고 목록으로 돌아와도(Next.js가 숨겨 두었던 화면) 하트가 맞게 보인다
 */
export function SlotInterestsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [store] = useState(createInterestStore);
  const [notice, setNotice] = useState<string | null>(null);

  // 화면 틀이 숨으면(다른 화면 묶음으로 갔을 때) 다음에 보일 때 하트가 다시 읽게 한다
  useEffect(() => () => store.forget(), [store]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const toggle = useCallback<Toggle>(
    async (target, interested) => {
      const key = interestKey(target);
      const setShown = (on: boolean) =>
        store.update((prev) => ({
          ...prev,
          keys: withSlotInterest(prev.keys ?? new Set(), key, on),
        }));
      const setPending = (on: boolean) =>
        store.update((prev) => ({ ...prev, pending: withSlotInterest(prev.pending, key, on) }));
      setShown(interested);
      setPending(true);
      try {
        const result =
          target.kind === 'slot'
            ? await setSlotInterest({ slotId: target.id, interested })
            : await setWindowInterest({ windowId: target.id, interested });
        if (result.ok) {
          // 관심 화면 [매물 보기]가 목록을 다시 읽게 한다
          rememberMark({
            kind: 'interest',
            id: key,
            on: interested,
            savedAt: result.data.savedAt,
          });
          return null;
        }
        setShown(!interested);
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
        setShown(!interested);
        return maintenanceMessageOf(caught) ?? SLOT_INTEREST_SAVE_FAILED;
      } finally {
        setPending(false);
      }
    },
    [router, store],
  );

  // 값이 바뀌어도 이 객체는 그대로다(하트는 저장소를 구독해서 다시 그린다)
  const value = useMemo(() => ({ store, toggle, notify: setNotice }), [store, toggle]);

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

/**
 * 관심 매물 상태. 메뉴가 있는 고객 화면 밖이면 null.
 * 서버 화면과 처음 그리는 화면은 '아직 읽는 중'(keys null)이라 서로 같고, 그 뒤 읽어 온 값으로 다시 그린다
 */
export function useSlotInterests(): SlotInterestsValue | null {
  const context = useContext(SlotInterestsContext);
  const state = useSyncExternalStore(
    context ? context.store.subscribe : subscribeNothing,
    context ? context.store.get : initialSnapshot,
    initialSnapshot,
  );
  // 이 하트(버튼)가 화면에 나오면 내 관심 매물을 읽는다(이미 읽었으면 그대로)
  useEffect(() => {
    context?.store.ensureLoaded();
  }, [context]);
  if (!context) return null;
  return { ...state, toggle: context.toggle, notify: context.notify };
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
