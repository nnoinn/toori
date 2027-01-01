'use client';

import { useId, useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRefresh } from '@/components/ui/use-refresh';
import { changeMaintenanceEnd } from '@/server/maintenance/admin';
import { MAINTENANCE_MAX_HOURS } from '@/server/policy/maintenance';

import { fromKstInputValue } from '../disputes/format';
import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';

// [끝 시각 바꾸기] (A-117). 점검이 길어지거나 일찍 끝날 때 쓴다. 안내에 적힌 "다시 여는 시각"도 같이 바뀐다
export function ChangeEndAction({
  maintenanceId,
  period,
  defaultEndsAt,
}: {
  maintenanceId: string;
  /** 지금 점검 시각. 예: "12/20(일) 02:00 ~ 04:00" */
  period: string;
  /** 끝 시각 칸의 처음 값(한국 시간 "YYYY-MM-DDTHH:mm") */
  defaultEndsAt: string;
}) {
  const refresh = useRefresh();
  const inputId = useId();
  const [open, setOpen] = useState(false);
  const [endsAt, setEndsAt] = useState(defaultEndsAt);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await changeMaintenanceEnd({
          maintenanceId,
          endsAt: fromKstInputValue(endsAt),
        });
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
        variant="outline"
        onClick={() => {
          setEndsAt(defaultEndsAt);
          setError(null);
          setOpen(true);
        }}
      >
        끝 시각 바꾸기
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>끝 시각 바꾸기</DialogTitle>
            <DialogDescription>
              지금은 {period}이에요. 시작부터 {MAINTENANCE_MAX_HOURS}시간까지 늘릴 수 있어요.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor={inputId}>새 끝 시각(한국 시간)</Label>
            <Input
              id={inputId}
              type="datetime-local"
              value={endsAt}
              onChange={(event) => setEndsAt(event.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              취소
            </Button>
            <Button onClick={submit} disabled={pending || !fromKstInputValue(endsAt)}>
              바꾸기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
