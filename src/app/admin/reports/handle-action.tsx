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
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';
import { handleReports } from '@/server/reports/admin';
import type { ReportTargetKind } from '@/server/reports/rules';

import { handledText } from './handled-text';

type Outcome = 'actioned' | 'dismissed';

const OUTCOME_TEXT: Record<
  Outcome,
  { button: string; title: string; description: string; placeholder: string }
> = {
  actioned: {
    button: '조치함',
    title: '조치함으로 처리할까요?',
    description:
      '확인 중 신고를 모두 "조치함"으로 바꿔요. 매물 마감이나 게시 멈춤은 대상 화면에서 먼저 해 주세요.',
    placeholder: '예: 정가가 다른 곳보다 2배라 매물을 운영자 마감함, 원장님께 전화로 안내함',
  },
  dismissed: {
    button: '문제 없음',
    title: '문제 없음으로 처리할까요?',
    description: '확인 중 신고를 모두 "문제 없음"으로 바꿔요. 대상은 그대로 둬요.',
    placeholder: '예: 사진과 메뉴를 확인했는데 안내와 같음',
  },
};

// 신고 목록 한 줄의 [조치함]·[문제 없음] (A-111). 사유(필수)를 받아 그 줄에 보이는 확인 중 신고를 모두 처리한다.
// 화면을 연 뒤에 들어온 신고는 처리하지 않고, 몇 건이 남았는지 알려 준다.
// 결과는 창 안에 보여 주고, [닫기]를 누를 때 목록을 새로 읽는다(알림 다시 보내기와 같은 방식)
export function HandleReportsAction({
  target,
  label,
  openReportIds,
  outcome,
}: {
  target: { kind: ReportTargetKind; id: string };
  /** 확인 창 설명에 넣을 대상 이름 */
  label: string;
  /** 이 줄에 보이는 확인 중 신고 */
  openReportIds: string[];
  outcome: Outcome;
}) {
  const refresh = useRefresh();
  const reasonId = useId();
  const text = OUTCOME_TEXT[outcome];
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await handleReports({ target, reportIds: openReportIds, outcome, reason });
        if (result.ok) setDone(handledText(text.button, result.data));
        else setError(result.error.message);
      } catch {
        setError('처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    setError(null);
    if (done) {
      setDone(null);
      setReason('');
      void refresh();
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant={outcome === 'actioned' ? 'default' : 'outline'}
        onClick={() => setOpen(true)}
      >
        {text.button}
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>
              &quot;{label}&quot;의 {text.description} (확인 중 {openReportIds.length}건)
            </DialogDescription>
          </DialogHeader>
          {done ? (
            <p role="status" className="text-sm">
              {done}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor={reasonId}>사유</Label>
              <Textarea
                id={reasonId}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={ADMIN_REASON_LIMIT}
                rows={3}
                placeholder={text.placeholder}
              />
              <p className="text-xs text-muted-foreground">
                사유는 운영자 처리 기록에 남아요. 손님·원장님에게는 보이지 않아요.
              </p>
            </div>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {done ? (
              <Button onClick={close}>닫기</Button>
            ) : (
              <>
                <Button variant="outline" onClick={close} disabled={pending}>
                  취소
                </Button>
                <Button onClick={submit} disabled={pending || reason.trim() === ''}>
                  {text.button}
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
