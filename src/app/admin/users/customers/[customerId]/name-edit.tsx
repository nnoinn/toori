'use client';

import { RotateCw } from 'lucide-react';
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
import { Textarea } from '@/components/ui/textarea';
import { useRefresh } from '@/components/ui/use-refresh';
import { changeCustomerName } from '@/server/admin/customer-name';
import { CUSTOMER_NAME_MAX_LENGTH } from '@/server/auth/customer-name';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';

/** 화면에 보인 값이 지금 값이 아니라서 막힌 실패. 새로고침해야 다시 할 수 있다 */
const STALE_CODES = ['NAME_CHANGED', 'WITHDRAWN'];

// 고객 상세의 [이름 고치기]와 창 (#1248, OPS-63). 손님은 이름을 직접 고치지 않고 문의하고, 운영자가 사유를 남기고 고친다.
// 창에 보이는 지금 이름을 같이 보내서, 그사이 바뀌었으면 덮어쓰지 않는다. 막히면 [취소] 자리에 새로고침 버튼을 두고,
// 누르면 창은 열어 둔 채 지금 이름만 새로 읽는다(적던 이름과 사유는 남는다. 사업자 정보 수정 창과 같은 방식, OPS-59)
export function CustomerNameEdit({
  customerId,
  currentName,
}: {
  customerId: string;
  currentName: string;
}) {
  const refresh = useRefresh();
  const nameId = useId();
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(currentName);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [pending, startTransition] = useTransition();

  function show() {
    setName(currentName);
    setOpen(true);
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await changeCustomerName({
          customerId,
          seenName: currentName,
          name,
          reason,
        });
        if (!result.ok) {
          setError(result.error.message);
          setStale(STALE_CODES.includes(result.error.code));
          return;
        }
        setOpen(false);
        setReason('');
        await refresh();
      } catch {
        // 저장된 뒤에 답만 끊겼어도 다시 누르면 지금 이름이 달라서 두 번 고치지 않는다
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  function readAgain() {
    startTransition(async () => {
      await refresh();
      setError(null);
      setStale(false);
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
    if (stale) {
      setStale(false);
      void refresh();
    }
  }

  const unchanged = name.trim() === '' || name.trim() === currentName;
  return (
    <>
      <Button variant="outline" size="sm" onClick={show}>
        이름 고치기
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? show() : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>고객 이름 고치기</DialogTitle>
            <DialogDescription>
              문의로 요청받은 이름으로 고쳐요. 이미 한 예약의 예약자 이름은 바뀌지 않아요.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm">
            <span className="text-muted-foreground">지금 이름</span> {currentName}
          </p>
          <div className="flex flex-col gap-2">
            <Label htmlFor={nameId}>새 이름</Label>
            <Input
              id={nameId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={CUSTOMER_NAME_MAX_LENGTH}
              autoComplete="off"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={reasonId}>사유</Label>
            <Textarea
              id={reasonId}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={ADMIN_REASON_LIMIT}
              rows={3}
              placeholder="예: 개명했다고 문의로 요청함"
            />
            <p className="text-xs text-muted-foreground">
              운영자 처리 기록에 남고 지울 수 없어요. 손님 이름은 적지 마세요.
            </p>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {stale ? (
              <Button
                variant="outline"
                size="icon"
                aria-label="새로고침"
                onClick={readAgain}
                disabled={pending}
              >
                <RotateCw aria-hidden />
              </Button>
            ) : (
              <Button variant="outline" onClick={close} disabled={pending}>
                취소
              </Button>
            )}
            <Button
              onClick={submit}
              disabled={pending || stale || unchanged || reason.trim() === ''}
            >
              고치기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
