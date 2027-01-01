'use client';

// 매물 마감 확인 창 (O10, S-206). 사유(다른 곳 예약 / 잘못 올림 / 기타)를 골라야 마감할 수 있다.
// 서버가 판매 전·결제 중 아님을 다시 확인하고, 막히면 이유를 이 창에 보여준다.
// 그사이 다른 사람이 마감했거나 손님이 예약해서 막혔으면 뒤의 대시보드를 새로 읽어, 창을 닫으면 지금 상태가 보인다(SLOT-26).
// 연결이 끊겨 결과를 받지 못하면 창과 고른 사유는 그대로 두고 대시보드를 새로 읽는다. 이미 마감됐으면 창을 닫는다(ERR-05).
// 마감 창 두 개와 할인율 수정 창(close-window-dialog.tsx, edit-window-dialog.tsx)이 같은 방법을 쓴다

import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useRefresh } from '@/components/ui/use-refresh';
import type { SlotCloseReason } from '@/db/schema/slots';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { formatKst } from '@/lib/time';

import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';
import { ChoiceChips } from '../choice-chips';
import { closeSlot } from '../slots/actions';
import { SLOT_CLOSE_REASON_LABELS, SLOT_CLOSE_REASON_OPTIONS } from '../slots/slot-edit';
import { changedMeanwhile, type DashboardSlot } from './dashboard';

/** 마감 사유 칩(다른 곳 예약 / 잘못 올림 / 기타). 시간대 마감 창(close-window-dialog.tsx)도 같이 쓴다 */
export const REASON_CHIPS = SLOT_CLOSE_REASON_OPTIONS.map((key) => ({
  key,
  label: SLOT_CLOSE_REASON_LABELS[key],
}));

/** 확인 창 틀. 처리 중(pending)은 창과 안쪽 폼이 같이 써서, 처리하는 동안 바깥을 눌러도 닫히지 않는다 */
export function CloseSlotDialog({
  shopId,
  slot,
  latest,
  onDone,
}: {
  shopId: string;
  /** 마감할 매물. null이면 창을 닫는다 */
  slot: DashboardSlot | null;
  /** 대시보드가 새로 읽은 그 매물의 지금 값. 답만 끊겼을 때 이미 마감됐는지 본다 */
  latest: DashboardSlot | undefined;
  onDone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  // 결과를 받지 못한 매물. 줄에서 [마감]을 다시 누르면 새로 읽은 값이라 이것과 다르다
  const [lostSlot, setLostSlot] = useState<DashboardSlot | null>(null);
  // 이미 끝났으면 폼까지 내려서, 같은 줄을 다시 열 때 앞의 안내와 고른 값이 남지 않는다
  const shown = lostSlot === slot && latest?.status === 'closed' ? null : slot;
  return (
    <Dialog open={shown !== null} onOpenChange={(open) => !open && !pending && onDone()}>
      {shown ? (
        // 매물이 바뀌면 고른 사유를 비운다
        <CloseSlotForm
          key={shown.id}
          shopId={shopId}
          slot={shown}
          pending={pending}
          startTransition={startTransition}
          onLost={(lost) => setLostSlot(lost ? shown : null)}
          onDone={onDone}
        />
      ) : null}
    </Dialog>
  );
}

/** 사유 고르기와 [마감하기]. 매물마다 key로 새로 그려서 다른 매물을 열면 고른 사유가 비워진다 */
function CloseSlotForm({
  shopId,
  slot,
  pending,
  startTransition,
  onLost,
  onDone,
}: {
  shopId: string;
  slot: DashboardSlot;
  pending: boolean;
  startTransition: React.TransitionStartFunction;
  /** 결과를 받지 못했으면 true, 다시 누르면 false */
  onLost: (lost: boolean) => void;
  onDone: () => void;
}) {
  const refresh = useRefresh();
  const [reason, setReason] = useState<SlotCloseReason | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  /** 서버가 판매 전·결제 중 아님을 다시 보고 마감한다. 막히면 창을 닫지 않고 이유를 보여준다 */
  function submit() {
    if (!reason) return;
    setMessage(null);
    onLost(false);
    startTransition(async () => {
      let result;
      try {
        result = await closeSlot(shopId, slot.id, reason);
      } catch (caught) {
        // 전체 점검이면 점검 문구만 보여 준다. 새로 읽으면 화면이 점검 안내로 바뀐다(A-117)
        const maintenance = maintenanceMessageOf(caught);
        setMessage(maintenance ?? RESULT_UNKNOWN_MESSAGE);
        if (maintenance) return;
        onLost(true);
        await refresh();
        return;
      }
      if (!result.ok) {
        setMessage(result.error.message);
        if (changedMeanwhile(result.error.code)) await refresh();
        return;
      }
      onDone();
    });
  }

  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>매물을 마감할까요?</DialogTitle>
        <DialogDescription>
          {formatKst(new Date(slot.startAt))} {slot.menuName} 매물을 마감하면 고객 화면에서
          내려가요. 같은 시간에 새 매물은 다시 올릴 수 있어요.
        </DialogDescription>
      </DialogHeader>
      <ChoiceChips
        legend="마감 사유"
        name="closeReason"
        options={REASON_CHIPS}
        value={reason}
        onChange={(key) => {
          setReason(key);
          setMessage(null);
        }}
      />
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="lg" disabled={pending} onClick={onDone}>
          취소
        </Button>
        <Button type="button" size="lg" disabled={!reason || pending} onClick={submit}>
          {pending ? '마감하는 중…' : '마감하기'}
        </Button>
      </div>
    </DialogContent>
  );
}
