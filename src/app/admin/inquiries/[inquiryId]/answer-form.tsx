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
import { answerInquiry } from '@/server/inquiries/admin';
import { INQUIRY_ANSWER_MAX } from '@/server/policy/inquiries';

// 문의 답변 (A-116). 답변은 한 번이라(🟡, 고치거나 더하지 않는다) 보내기 전에 한 번 더 묻는다.
// 보내면 문의한 계정에 알림이 가고(탈퇴한 계정에는 가지 않는다), 화면을 새로 읽어 남긴 답변을 보여 준다
export function AnswerForm({
  inquiryId,
  senderWithdrawn,
}: {
  inquiryId: string;
  /** 문의한 계정이 탈퇴했다. 알림이 가지 않는다고 미리 알려 준다 */
  senderWithdrawn: boolean;
}) {
  const refresh = useRefresh();
  const answerId = useId();
  const [answer, setAnswer] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await answerInquiry({ inquiryId, answer });
        if (result.ok) {
          setConfirming(false);
          await refresh();
        } else {
          setError(result.error.message);
        }
      } catch {
        setError('답변을 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={answerId}>답변</Label>
      <Textarea
        id={answerId}
        value={answer}
        onChange={(event) => setAnswer(event.target.value)}
        maxLength={INQUIRY_ANSWER_MAX}
        rows={6}
        placeholder="문의한 분이 앱의 '내 문의'에서 보는 답변이에요"
      />
      {senderWithdrawn ? (
        <p className="text-sm">탈퇴한 계정이라 답변해도 알림이 가지 않아요.</p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        답변은 한 번만 보낼 수 있고 보낸 뒤에는 고칠 수 없어요. 더 물을 것이 있으면 문의한 분이 새
        문의로 보내요.
      </p>
      {error && !confirming ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button onClick={() => setConfirming(true)} disabled={answer.trim() === ''}>
          답변 보내기
        </Button>
      </div>
      <Dialog
        open={confirming}
        onOpenChange={(next) => {
          if (!pending) setConfirming(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>답변을 보낼까요?</DialogTitle>
            <DialogDescription>
              {senderWithdrawn
                ? '보내면 고칠 수 없어요. 탈퇴한 계정이라 알림은 가지 않아요.'
                : '보내면 고칠 수 없고, 문의한 분에게 알림이 가요.'}
            </DialogDescription>
          </DialogHeader>
          <p className="max-h-60 overflow-y-auto rounded-lg bg-muted/50 px-3 py-2 text-sm break-all whitespace-pre-wrap">
            {answer.trim()}
          </p>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={pending}>
              취소
            </Button>
            <Button onClick={submit} disabled={pending}>
              보내기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
