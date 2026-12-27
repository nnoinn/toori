'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { LeavableWork } from '@/components/ui/leavable-task';
import type { LeavableTask } from '@/components/ui/use-leavable-task';
import { getMyActiveHold, releaseHold } from '@/server/payments/checkout';
import type { ActiveHold } from '@/server/payments/types';

import { useReloadHold } from './hold-bar';
import { holdBarStartText, holdBarTitle } from './hold-bar-texts';
import { HOLD_SWITCH_TEXT, type HoldSwitchStep, holdSwitchStep } from './hold-switch';
import { maintenanceMessageOf } from '@/app/(customer)/maintenance-message';

/**
 * 다른 매물을 결제 중일 때 [예약하기]의 고르는 창 상태(C-404, 12/6 nnoinn #617). [예약하기]가 있는 화면
 * (한 시술 매물 reserve-button, 시간대 window-picker)이 하나씩 갖고, 창은 HoldSwitchDialog로 그린다.
 * 닫히는 동안(애니메이션)에도 결제 중인 매물을 그대로 보여 주려고 매물과 열림을 따로 둔다.
 * task는 그 화면의 [예약하기]가 쓰는 것이다. 창의 [취소 후 예약하기]도 같은 것으로 기다려서 한 번에 하나만 하고, 기다리는 동안 떠날 수 있다
 */
export function useHoldSwitch(task: LeavableTask) {
  const [held, setHeld] = useState<ActiveHold | null>(null);
  const [open, setOpen] = useState(false);
  // 창을 닫으면 초점을 돌려줄 [예약하기]. 서버에 묻는 동안 잠겨서 창이 열리기 전에 초점이 빠진다(#762 회원 탈퇴와 같다)
  const buttonRef = useRef<HTMLElement | null>(null);
  // [취소 후 예약하기]가 결제 중인 매물을 푼 뒤 부를 것: 막혔던 그 [예약하기](같은 매물, 시간대는 같은 서비스·시각)
  const holdAgainRef = useRef<LeavableWork | null>(null);
  // 상세를 떠나면 Next.js가 이 화면을 숨겨 두었다가 그대로 다시 보여준다(Activity). 떠날 때 창을 닫는다
  useLayoutEffect(() => () => setOpen(false), []);

  return {
    task,
    held,
    open,
    /** [예약하기]를 누를 때 그 버튼을 기억한다(창을 닫으면 초점을 돌려준다) */
    rememberButton(button: HTMLElement) {
      buttonRef.current = button;
    },
    /**
     * 다른 매물을 결제 중이라 막힌 뒤(ALREADY_HOLDING) 지금 결제 중인 매물(getMyActiveHold)을 읽는다.
     * 있으면 그 매물로 창을 열고 'ask'. 그 사이 끝났으면 'retry', 다시 해도 없으면 'message'(holdSwitchStep).
     * 읽는 사이 화면을 떠났으면(signal) 창을 열지 않는다. holdAgain은 [취소 후 예약하기]가 결제 중인 매물을 푼 뒤 부른다
     */
    async check(
      signal: AbortSignal,
      retried: boolean,
      holdAgain: LeavableWork,
    ): Promise<HoldSwitchStep['kind']> {
      const active = await getMyActiveHold();
      const step = holdSwitchStep(active.ok ? active.data : null, retried);
      if (step.kind === 'ask' && !signal.aborted) {
        holdAgainRef.current = holdAgain;
        setHeld(step.held);
        setOpen(true);
      }
      return step.kind;
    },
    close() {
      setOpen(false);
    },
    /** [취소 후 예약하기]: 결제 중인 매물을 푼 뒤 막혔던 [예약하기]를 다시 한다 */
    holdAgain(signal: AbortSignal): Promise<void> {
      return holdAgainRef.current?.(signal) ?? Promise.resolve();
    },
    /** 창을 닫을 때 기억한 [예약하기]로 초점을 돌려준다. 돌려줬으면 true */
    focusButton(): boolean {
      const button = buttonRef.current;
      if (!button?.isConnected) return false;
      button.focus({ preventScroll: true });
      return document.activeElement === button;
    },
  };
}

export type HoldSwitch = ReturnType<typeof useHoldSwitch>;

/**
 * 고르는 창. 결제 중인 매물(샵 · 서비스, 시작 시각)을 적고 [그만두기]·[취소 후 예약하기]를 둔다.
 * [그만두기]·×·Esc·창 바깥은 창만 닫는다(결제 중인 매물은 그대로).
 * [취소 후 예약하기]는 결제 중인 매물의 홀딩을 풀고(releaseHold) 막혔던 [예약하기]를 다시 한다. 홀딩되면 그 화면이
 * 예약 확인으로 가고(그동안 창은 "예약하는 중…"), 안 되면 그 화면이 창을 닫고 [예약하기] 아래에 이유를 보여 준다.
 * 결제 중인 매물을 풀었으니 결제 중 칩·알약도 다시 묻는다(새 홀딩이 안 돼도 칩이 풀린 매물을 보여 주지 않게).
 * 서버가 풀지 못했다고 답하면(로그인을 확인하지 못함 등) 결제 중인 매물은 그대로라서 다시 예약하지 않고 창에 그 안내를 보여 준다(손-5).
 * 푸는 답을 기다리다 화면을 떠났으면 새 매물은 잡지 않는다(HOLD-21)
 */
export function HoldSwitchDialog({ state }: { state: HoldSwitch }) {
  const { task, held, open } = state;
  const reloadHold = useReloadHold();
  const { pending } = task;
  const [error, setError] = useState<string | null>(null);
  // 떠난 화면은 숨겨 두었다가 그대로 다시 보여 준다(Activity). 지난 안내는 떠날 때 지운다
  useLayoutEffect(() => () => setError(null), []);

  function handleOpenChange(next: boolean) {
    if (next || pending) return;
    setError(null);
    state.close();
  }

  function switchHold() {
    if (!held) return;
    const heldSlotId = held.slotId;
    setError(null);
    task.run(async (signal) => {
      try {
        const result = await releaseHold(heldSlotId);
        // 떠난 뒤에 풀렸다. 새 매물은 잡지 않고, 결제 중 표시는 task의 afterLeaving이 다시 묻는다
        if (signal.aborted) return;
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
      } catch (caught) {
        if (signal.aborted) return;
        unstable_rethrow(caught);
        setError(maintenanceMessageOf(caught) ?? HOLD_SWITCH_TEXT.releaseFailed);
        return;
      }
      reloadHold();
      await state.holdAgain(signal);
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          if (state.focusButton()) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{HOLD_SWITCH_TEXT.title}</DialogTitle>
          <DialogDescription>{HOLD_SWITCH_TEXT.description}</DialogDescription>
        </DialogHeader>
        {held ? (
          <div className="flex flex-col gap-0.5 rounded-lg bg-muted p-3 text-sm">
            <p className="font-semibold">{holdBarTitle(held)}</p>
            <p className="text-muted-foreground">{holdBarStartText(held.startAt)}</p>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 max-md:*:h-10">
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => handleOpenChange(false)}
          >
            {HOLD_SWITCH_TEXT.keep}
          </Button>
          <Button type="button" disabled={pending} onClick={switchHold}>
            {pending ? HOLD_SWITCH_TEXT.switching : HOLD_SWITCH_TEXT.switch}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
