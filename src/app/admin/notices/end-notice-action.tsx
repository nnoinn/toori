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
import { endNotice } from '@/server/notices/admin';

import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';

// 공지 목록 한 줄의 [띠 내리기] (A-107). 확인 창에서 한 번 더 묻고, 띠만 지금 내린다(알림함에 들어간 공지는 그대로).
// 끝나면 창을 닫고 목록을 새로 읽는다
export function EndNoticeAction({ noticeId, title }: { noticeId: string; title: string }) {
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await endNotice({ noticeId });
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
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        띠 내리기
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (pending) return;
          setOpen(next);
          if (!next) setError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>띠를 내릴까요?</DialogTitle>
            <DialogDescription>
              &quot;{title}&quot; 공지 띠를 지금 내려요. 알림함에 들어간 공지는 그대로 남아요.
            </DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              취소
            </Button>
            <Button onClick={submit} disabled={pending}>
              띠 내리기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
