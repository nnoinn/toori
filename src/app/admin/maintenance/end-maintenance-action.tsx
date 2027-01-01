'use client';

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
import { endMaintenance } from '@/server/maintenance/admin';
import { MAINTENANCE_REFRESH_SECONDS } from '@/server/policy/maintenance';

import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';

// 하고 있는 점검의 [지금 끝내기], 예약한 점검의 [예약 취소] (A-117). 확인 창에서 한 번 더 묻는다
export function EndMaintenanceAction({
  maintenanceId,
  started,
}: {
  maintenanceId: string;
  started: boolean;
}) {
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const label = started ? '지금 끝내기' : '예약 취소';

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await endMaintenance({ maintenanceId });
        if (result.ok) {
          setOpen(false);
          await refresh();
        } else {
          setError(result.error.message);
        }
      } catch {
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  return (
    <>
      <Button
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {started ? '점검을 지금 끝낼까요?' : '점검 예약을 취소할까요?'}
            </DialogTitle>
            <DialogDescription>
              {started
                ? `${MAINTENANCE_REFRESH_SECONDS}초 안에 모든 화면과 결제가 다시 열려요.`
                : '정한 시각이 되어도 점검을 시작하지 않아요.'}
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              닫기
            </Button>
            <Button onClick={submit} disabled={pending}>
              {label}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
