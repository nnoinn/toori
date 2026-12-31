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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useRefresh } from '@/components/ui/use-refresh';
import { SEEN_VALUES_CHANGED, type SeenShopValues } from '@/server/shops/seen-values-rules';

import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';
import { DOC_WAITING_APPROVE_TEXT } from '../doc-wait-format';

import { approveShopAction, rejectShopAction } from './actions';
import { RefreshButton } from './refresh-button';

// 승인 대기 샵의 승인·반려 버튼(A-101). 누르면 확인 창에서 한 번 더 확인한다.
// 성공하면 서버 함수가 화면을 새로 읽게 해서 상태가 바뀌고 이 버튼은 사라진다.
// docDeleted: 등록증 파일을 이미 지운 샵(#723). 승인할 수 없어서 [승인]을 막고 이유를 보여 준다.
// docWaiting: 등록증이 '가리기 대기'인 샵(A-115, #907). 가린 뒤에만 승인되므로 [승인]을 막는다(서버도 막는다). 반려는 된다.
// seen: 이 화면에 보이는 값. 승인·반려할 때 같이 보내서, 그사이 원장님이 고쳤으면 처리하지 않고 새로고침하라고 알린다(AIREVIEW-14)
export function ReviewActions({
  shopId,
  shopName,
  docDeleted,
  docWaiting = false,
  seen,
}: {
  shopId: string;
  shopName: string;
  docDeleted: boolean;
  docWaiting?: boolean;
  seen: SeenShopValues;
}) {
  const [open, setOpen] = useState<'approve' | 'reject' | null>(null);
  const [reason, setReason] = useState('');
  const [deleteDoc, setDeleteDoc] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // 그사이 값이 바뀌어 막힌 채인지. [취소] 자리에 새로고침 버튼을 두고, 창을 닫으면 화면을 새로 읽는다
  const [stale, setStale] = useState(false);
  const [pending, startTransition] = useTransition();
  const refresh = useRefresh();

  /** 창을 닫는다. 막힌 채였으면 지금 값을 새로 읽는다. 적던 반려 사유는 남기고, 등록증 지우기는 새 등록증을 보고 다시 고르게 푼다 */
  function close() {
    setOpen(null);
    if (!stale) return;
    setStale(false);
    setMessage(null);
    setDeleteDoc(false);
    startTransition(async () => {
      await refresh();
    });
  }

  function run(action: () => ReturnType<typeof approveShopAction>) {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          setOpen(null);
          setReason('');
          setDeleteDoc(false);
        } else {
          setMessage(result.error.message);
          setStale(result.error.code === SEEN_VALUES_CHANGED);
        }
      } catch {
        setMessage(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <Button disabled={docDeleted || docWaiting || pending} onClick={() => setOpen('approve')}>
          승인
        </Button>
        <Button variant="destructive" disabled={pending} onClick={() => setOpen('reject')}>
          반려
        </Button>
      </div>
      {docDeleted ? (
        <p className="text-sm text-muted-foreground">
          등록증 파일을 지워서 승인할 수 없어요. 새 등록증을 올려 달라고 반려해 주세요.
        </p>
      ) : docWaiting ? (
        <p className="text-sm text-muted-foreground">{DOC_WAITING_APPROVE_TEXT}</p>
      ) : null}
      {message && open === null ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}

      <Dialog open={open === 'approve'} onOpenChange={(next) => (next ? null : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>‘{shopName}’ 입점을 승인할까요?</DialogTitle>
            <DialogDescription>
              승인하면 원장님이 바로 매물을 올릴 수 있고, 고객 화면에 샵이 보여요. 승인은 되돌릴 수
              없어요.
            </DialogDescription>
          </DialogHeader>
          {message ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {stale ? (
              <RefreshButton onClick={close} disabled={pending} />
            ) : (
              <Button variant="outline" onClick={close} disabled={pending}>
                취소
              </Button>
            )}
            <Button
              disabled={pending || stale}
              onClick={() => run(() => approveShopAction(shopId, seen))}
            >
              승인하기
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={open === 'reject'} onOpenChange={(next) => (next ? null : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>‘{shopName}’ 입점을 반려할까요?</DialogTitle>
            <DialogDescription>
              반려 사유는 원장님 승인 대기 화면에 그대로 보여요. 원장님이 고쳐서 다시 신청할 수
              있어요.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="reject-reason">반려 사유</Label>
            <Textarea
              id="reject-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="예: 사업자등록증 사진이 흐려서 내용을 확인할 수 없어요. 다시 올려 주세요"
              rows={4}
            />
          </div>
          {docDeleted ? null : (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={deleteDoc}
                onChange={(event) => setDeleteDoc(event.target.checked)}
              />
              <span className="flex flex-col gap-0.5">
                등록증 파일도 지우기
                <span className="text-muted-foreground">
                  주민등록번호 뒷자리가 보이는 등록증이면 골라 주세요. 지운 파일은 되돌릴 수 없고,
                  원장님은 새 등록증을 올려야 다시 신청할 수 있어요.
                </span>
              </span>
            </label>
          )}
          {message ? (
            <p role="alert" className="text-sm text-destructive">
              {message}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {stale ? (
              <RefreshButton onClick={close} disabled={pending} />
            ) : (
              <Button variant="outline" onClick={close} disabled={pending}>
                취소
              </Button>
            )}
            <Button
              variant="destructive"
              disabled={pending || stale || reason.trim() === ''}
              onClick={() => run(() => rejectShopAction(shopId, reason, seen, { deleteDoc }))}
            >
              반려하기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
