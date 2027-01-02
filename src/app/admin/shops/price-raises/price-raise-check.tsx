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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useRefresh } from '@/components/ui/use-refresh';
import { markPriceRaiseChecked } from '@/server/admin/price-raises';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';

// 정가 확인 목록의 [확인함](A-113). 확인 창을 거치고, 성공하면 창을 닫고 화면을 새로 읽는다. 메모는 선택이다.
// 처리 기록만 남기고 매물·메뉴는 바꾸지 않는다. 원장님에게 알림도 가지 않는다
export function PriceRaiseCheck({
  menuId,
  menuName,
  shopName,
  seenAt,
}: {
  menuId: string;
  menuName: string;
  shopName: string;
  seenAt: string;
}) {
  const refresh = useRefresh();
  const memoId = useId();
  const [open, setOpen] = useState(false);
  const [memo, setMemo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await markPriceRaiseChecked({ menuId, seenAt, memo });
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setOpen(false);
        setMemo('');
        await refresh();
      } catch {
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        aria-label={`${shopName} ${menuName} 확인함`}
      >
        확인함
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>이 메뉴의 정가를 확인했다고 남길까요?</DialogTitle>
            <DialogDescription>
              운영자 처리 기록에 남고 첫 화면 카드에서 빠져요. 이 메뉴로 의심되는 매물을 또 올리면
              다시 나와요. 원장님에게는 알리지 않아요.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium">
            {shopName} · {menuName}
          </p>
          <div className="flex flex-col gap-2">
            <Label htmlFor={memoId}>메모 (선택)</Label>
            <Textarea
              id={memoId}
              value={memo}
              onChange={(event) => setMemo(event.target.value)}
              maxLength={ADMIN_REASON_LIMIT}
              rows={3}
              placeholder="예: 재료값이 올라 정가를 올렸다고 확인"
            />
            <p className="text-xs text-muted-foreground">
              운영자만 봐요. 원장님에게는 보이지 않아요.
            </p>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={close} disabled={pending}>
              취소
            </Button>
            <Button onClick={submit} disabled={pending}>
              남기기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
