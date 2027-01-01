'use client';

import { useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { leaveShop } from '@/server/members/members';

import {
  AFTER_LEAVE_PATH,
  afterLeave,
  LEAVE_TEXT as TEXT,
  leaveDialogTitle,
  leaveEffectLines,
} from './leave-rules';

/**
 * 내 계정 > [이 샵에서 나가기] (S-415, MEMBER-11). 디자이너·매니저에게만 보인다(원장님은 탈퇴만 있다).
 * 확인 창에서 [나가기]를 누르면 연결이 끝나고 원장님에게 알림이 간다(leaveShop). 화면에 남은 샵 정보가 보이지 않게
 * 주소를 새로 연다(탈퇴·로그아웃과 같은 방식). PC 기준
 */
export function LeaveShop({
  shopName,
  designerName,
}: {
  shopName: string;
  designerName: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(false);
  const [pending, startTransition] = useTransition();
  const busy = pending || left;

  function leave() {
    setError(null);
    startTransition(async () => {
      try {
        const outcome = afterLeave(await leaveShop());
        if (outcome.kind === 'error') {
          setError(outcome.message);
          return;
        }
        setLeft(true);
        // 지금 화면은 기록에서 빼서 뒤로 가기로 내 계정이 다시 보이지 않게 한다
        window.location.replace(AFTER_LEAVE_PATH);
      } catch (caught) {
        unstable_rethrow(caught);
        setError(maintenanceMessageOf(caught) ?? TEXT.failed);
      }
    });
  }

  function close() {
    if (busy) return;
    setOpen(false);
    setError(null);
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="lg"
        className="w-fit text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        {TEXT.button}
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? null : close())}>
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{leaveDialogTitle(shopName)}</DialogTitle>
            <DialogDescription>이 샵과 내 계정의 연결을 끝내요.</DialogDescription>
          </DialogHeader>
          <ul
            className="flex list-disc flex-col gap-1.5 pl-5 text-sm"
            aria-label="나가면 바뀌는 것"
          >
            {leaveEffectLines(designerName).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              {TEXT.cancel}
            </Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={leave}>
              {busy ? TEXT.leaving : TEXT.confirm}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
