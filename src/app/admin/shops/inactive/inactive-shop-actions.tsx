'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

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
import type { Result } from '@/lib/result';
import { markShopContacted, sendInactiveShopNotice } from '@/server/admin/inactive-shops';
import { INACTIVE_SHOP_NOTICE } from '@/server/admin/inactive-shops-rules';
import { ADMIN_REASON_LIMIT, INACTIVE_SHOP_DAYS } from '@/server/policy/admin';

type Kind = 'notice' | 'contact';

const TEXT: Record<Kind, { button: string; title: string; description: string; submit: string }> = {
  notice: {
    button: '알림 보내기',
    title: '이 샵 원장님에게 알림을 보낼까요?',
    description:
      '원장님 알림함에 들어가고, 푸시 알림을 켜 둔 기기로도 가요. 보낸 것은 알림 보내기 기록에도 남아요.',
    submit: '보내기',
  },
  contact: {
    button: '연락함',
    title: '이 샵에 연락한 것을 남길까요?',
    description: `운영자 처리 기록에 남아요. 남긴 지 ${INACTIVE_SHOP_DAYS}일 동안은 첫 화면 카드에서 세지 않고, 이 목록에는 그대로 보여요.`,
    submit: '남기기',
  },
};

// 활동이 줄어든 샵 목록의 [알림 보내기]·[연락함](A-112). 확인 창을 거치고, 성공하면 창을 닫고 화면을 새로 읽는다.
// 알림은 저절로 보내지 않고 운영자가 누를 때만 보낸다. [연락함] 메모는 선택이다
export function InactiveShopAction({
  kind,
  shopId,
  shopName,
}: {
  kind: Kind;
  shopId: string;
  shopName: string;
}) {
  const router = useRouter();
  const memoId = useId();
  const text = TEXT[kind];
  const [open, setOpen] = useState(false);
  const [memo, setMemo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function run(): Promise<Result<unknown>> {
    return kind === 'notice'
      ? sendInactiveShopNotice({ shopId })
      : markShopContacted({ shopId, memo });
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await run();
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setOpen(false);
        setMemo('');
        router.refresh();
      } catch {
        setError('처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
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
        aria-label={`${shopName} ${text.button}`}
      >
        {text.button}
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>{text.description}</DialogDescription>
          </DialogHeader>
          <p className="text-sm font-medium">{shopName}</p>
          {kind === 'notice' ? (
            <div className="flex flex-col gap-1 rounded-lg bg-muted p-3 text-sm">
              <p className="font-medium">{INACTIVE_SHOP_NOTICE.title}</p>
              <p className="text-muted-foreground">{INACTIVE_SHOP_NOTICE.body}</p>
              <p className="text-xs text-muted-foreground">누르면 매물 등록 화면이 열려요</p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor={memoId}>메모 (선택)</Label>
              <Textarea
                id={memoId}
                value={memo}
                onChange={(event) => setMemo(event.target.value)}
                maxLength={ADMIN_REASON_LIMIT}
                rows={3}
                placeholder="예: 전화로 이번 주 매물 등록 안내"
              />
              <p className="text-xs text-muted-foreground">
                운영자만 봐요. 원장님에게는 보이지 않아요.
              </p>
            </div>
          )}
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
              {text.submit}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
