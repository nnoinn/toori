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
import { disconnectMember } from '@/server/members/admin';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';

import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';

// 디자이너·매니저의 샵 연결을 운영자가 끊는 버튼과 확인 창(S-415, MEMBER-19). 신고·분쟁 때만 쓰고 운영자 메모가 필수다.
// 성공하면 창을 닫고 화면을 새로 읽어 그 계정을 '끝난 연결'로 옮긴다
export function MemberDisconnectButton({
  shopId,
  memberId,
  name,
  roleLabel,
}: {
  shopId: string;
  memberId: string;
  name: string;
  roleLabel: string;
}) {
  const refresh = useRefresh();
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await disconnectMember({ shopId, memberId, reason });
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setOpen(false);
        setReason('');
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
        aria-label={`${name} 연결 끊기`}
        onClick={() => setOpen(true)}
      >
        연결 끊기
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {name}님({roleLabel})의 연결을 끊을까요?
            </DialogTitle>
            <DialogDescription>
              바로 이 샵의 화면과 기능을 쓸 수 없고, 이 샵에서 받은 알림도 알림함에서 사라져요.
              디자이너·매물·예약은 그대로예요. 되돌릴 수 없고, 다시 들어오려면 원장님이 새로
              초대해야 해요. {name}님과 원장님에게 알림이 가요.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor={reasonId}>운영자 메모</Label>
            <Textarea
              id={reasonId}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={ADMIN_REASON_LIMIT}
              rows={3}
              placeholder="예: 샵을 그만둔 사람이 매물을 고쳤다는 신고 확인"
            />
            <p className="text-xs text-muted-foreground">
              운영자 처리 기록에 남아요. {name}님과 원장님에게는 보이지 않아요.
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
            <Button
              variant="destructive"
              onClick={submit}
              disabled={pending || reason.trim() === ''}
            >
              연결 끊기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
