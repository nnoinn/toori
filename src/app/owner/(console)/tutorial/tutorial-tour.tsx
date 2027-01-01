'use client';

// 원장님 화면별 말풍선(S-412, 3단계 3-A). 화면에 처음 들어가면 `data-tour` 칸 옆에 말풍선을 하나씩 띄운다.
// 지금 화면에 보이는 칸만 차례로 보여주고(tours.ts), 설명하는 칸에는 초록 테두리를 두른다.
// [마치기]·[건너뛰기]·Esc로 닫으면 이 화면은 본 것으로 이 브라우저에 남긴다(#618 DB 없음).
// 다른 창이 열려 있으면(화면이 뜨자마자 [방문 완료]를 누름 등) 그 창을 가리지 않게 닫힌 뒤에 띄운다(12/25, #1034).
// 말풍선 밖을 눌러도 닫지 않는다(12/21 회의). 안내를 보면서 화면을 쓸 수 있고, 그러다 설명하는 칸이 없어지면 다음 칸으로 넘어간다.
// 내 계정의 [사용 안내 다시 보기]로 다시 켠다. PC 기준

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { afterClosing } from '@/components/ui/after-closing';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';

import {
  availableSteps,
  bubblePlace,
  dropGoneSteps,
  type TourKey,
  TOURS,
  type TourStep,
} from './tours';
import { markTourSeen, useTutorialMemory } from './use-tutorial-memory';

/** 설명하는 칸에 두르는 테두리. 칸이 이미 쓰는 ring과 겹치지 않게 outline을 쓴다 */
const HIGHLIGHT = ['outline-2', 'outline-offset-4', 'outline-primary'];

/** 화면에 보이는 칸. 숨긴 탭 패널 안처럼 보이지 않으면 null */
function findTarget(target: string): HTMLElement | null {
  const element = document.querySelector<HTMLElement>(`[data-tour="${target}"]`);
  return element && element.getClientRects().length > 0 ? element : null;
}

/** 창 크기가 바뀌면 말풍선 자리를 다시 정한다 */
function onWindowResize(onChange: () => void) {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

type ShownStep = TourStep & { element: HTMLElement };

/** 칸이 화면에 남아 있으면 그대로, 새로 그려졌으면 새 칸으로, 없어졌으면(칸은 남고 이름만 뗀 것 포함) null */
function refreshStep(step: ShownStep): ShownStep | null {
  if (step.element.isConnected && step.element.dataset.tour === step.target) return step;
  const element = findTarget(step.target);
  return element && { ...step, element };
}

export function TutorialTour({
  shopId,
  tour,
  active = true,
}: {
  shopId: string;
  tour: TourKey;
  /** 탭처럼 그 화면이 지금 보일 때만 true */
  active?: boolean;
}) {
  const memory = useTutorialMemory(shopId);
  const ready = active && memory !== null && !memory.seenTours.includes(tour);
  // 어느 화면의 말풍선인지 같이 둔다(탭을 바꾼 직후 앞 탭의 칸에 붙지 않게)
  const [shown, setShown] = useState<{ tour: TourKey; steps: ShownStep[] } | null>(null);
  const [index, setIndex] = useState(0);
  const titleId = useId();
  const nextRef = useRef<HTMLButtonElement>(null);

  // 화면이 그려진 뒤, 열려 있는 창이 있으면 닫힌 뒤에 지금 보이는 칸만 고른다
  useEffect(() => {
    if (!ready) return;
    const stop = new AbortController();
    void afterClosing(
      () => {
        const steps = availableSteps(TOURS[tour], (target) => findTarget(target) !== null).map(
          (step) => ({ ...step, element: findTarget(step.target)! }),
        );
        setShown({ tour, steps });
        setIndex(0);
      },
      { waitForOpen: true, signal: stop.signal },
    );
    return () => {
      stop.abort();
      // 다른 화면으로 가면 이 화면은 지워지지 않고 숨는다. 말풍선을 걷어 두고 돌아오면 처음부터 다시 고른다
      setShown(null);
    };
  }, [ready, tour]);

  const steps = ready && shown?.tour === tour ? shown.steps : [];
  const current = steps[index] ?? null;

  // 설명하는 칸을 화면 가운데로 옮기고 테두리를 두른다
  useEffect(() => {
    const element = current?.element;
    if (!element) return;
    element.classList.add(...HIGHLIGHT);
    element.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return () => element.classList.remove(...HIGHLIGHT);
  }, [current]);

  // 말풍선을 띄운 채 화면을 쓰다가 설명하는 칸이 없어지면 남은 칸으로 넘어간다. 남은 칸이 없으면 본 것으로 둔다.
  // 아직 보지 않은 뒤 단계의 칸이 없어져도 같이 뺀다. 그대로 두면 [다음]을 눌렀을 때 없는 칸을 설명하며 화면 구석에 뜬다
  useEffect(() => {
    if (!current || !shown) return;
    const observer = new MutationObserver(() => {
      const left = dropGoneSteps(shown.steps, index, refreshStep);
      const same = left.length === shown.steps.length && left.every((s, i) => s === shown.steps[i]);
      if (same) return;
      if (index < left.length) setShown({ tour: shown.tour, steps: left });
      else markTourSeen(shopId, shown.tour);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [current, shown, index, shopId]);

  const anchor = useMemo(() => ({ current: current?.element ?? null }), [current]);
  // 설명하는 칸의 오른쪽에 남은 너비. 좁으면 오른쪽에 띄울 말풍선을 칸 위로 옮긴다(bubblePlace)
  const room = useSyncExternalStore(
    onWindowResize,
    () => (current ? window.innerWidth - current.element.getBoundingClientRect().right : 0),
    () => 0,
  );

  if (!current) return null;

  const last = index === steps.length - 1;
  const place = bubblePlace(current, room);
  const finish = () => markTourSeen(shopId, tour);

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) finish();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        side={place.side}
        align={place.align}
        collisionPadding={16}
        aria-labelledby={titleId}
        // 창(z-50)보다 한 단계 낮춘다. 열린 창이 없는 것을 보고 그리는 사이에 창이 먼저 뜨면,
        // 높이가 같을 때는 나중에 그려진 말풍선이 창 위를 덮어 창 안을 누를 수 없었다(TUTOR-02)
        className="z-40 flex w-80 flex-col gap-2 p-4"
        // 말풍선 밖을 누르거나 초점이 밖으로 가도 닫지 않는다. 안내대로 눌러 보다가 안내가 끝나 버리지 않게(12/21 회의)
        onInteractOutside={(event) => event.preventDefault()}
        // 처음에는 [다음]에 둔다(Enter로 이어 보게, [건너뛰기]가 먼저 잡혀 안내를 통째로 넘기지 않게)
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          nextRef.current?.focus();
        }}
      >
        <p className="text-xs text-muted-foreground">
          {index + 1}/{steps.length}
        </p>
        <p id={titleId} className="font-semibold">
          {current.title}
        </p>
        <p className="text-sm">{current.body}</p>
        <div className="mt-1 flex items-center justify-between">
          <Button type="button" variant="ghost" size="sm" onClick={finish}>
            건너뛰기
          </Button>
          <Button
            ref={nextRef}
            type="button"
            size="sm"
            onClick={() => (last ? finish() : setIndex((i) => i + 1))}
          >
            {last ? '마치기' : '다음'}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
