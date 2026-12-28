'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { Flag } from 'lucide-react';
import { cn } from 'cn';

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
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { useRefresh } from '@/components/ui/use-refresh';
import type { ReportReason } from '@/db/schema';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { customerJoinPath, loginPath } from '@/server/auth/paths';
import { REPORT_MEMO_LIMIT } from '@/server/policy/reports';
import { submitReport } from '@/server/reports/actions';
import { REPORT_ERRORS, REPORT_INPUT_MESSAGES } from '@/server/reports/errors';
import { checkReportInput, REPORT_REASON_LABELS, type ReportTarget } from '@/server/reports/rules';

import {
  reachedReportMemoLimit,
  REPORT_DIALOG_DESCRIPTION,
  REPORT_DONE_DESCRIPTION,
  REPORT_DONE_TITLE,
  REPORT_PRIVACY_NOTE,
  REPORT_REASON_HINTS,
  REPORT_REASON_OPTIONS,
  reportDialogTitle,
  reportedLabel,
  reportFailureStep,
  reportLinkLabel,
  reportMemoPlaceholder,
  reportMemoRequired,
} from './report-rules';

/**
 * 상세 맨 아래의 [신고](C-311). 매물·시간대 상세는 "이 매물 신고하기", 샵 프로필은 "이 샵 신고하기"를 회색 작은 글자로 둔다.
 * 누르면 창에서 사유(5개 중 하나)를 고르고 메모를 적어 [신고하기]. 기타는 메모가 꼭 있어야 한다.
 * 같은 대상은 한 번만 신고한다(C-311 🟡): 신고한 뒤에는 "이 매물을 신고했어요"로 바뀌고 다시 누를 수 없다.
 * 고객으로 로그인하지 않았으면 누르자마자 고객 로그인으로 갔다가 이 상세로 돌아온다([팔로우]와 같게).
 * 다른 대상의 상세로 옮기면 처음부터 그리도록 쓰는 곳에서 key를 대상 id로 준다
 */
export function ReportLink({
  target,
  reported,
  customer,
  returnPath,
  className,
}: {
  target: ReportTarget;
  /** 서버가 본 지금 신고 여부. 고객으로 로그인하지 않았으면 false */
  reported: boolean;
  /** 고객으로 로그인했는지. 아니면 창을 열지 않고 로그인으로 보낸다 */
  customer: boolean;
  /** 로그인·약관 동의 뒤 돌아올 주소(지금 보고 있는 상세) */
  returnPath: string;
  className?: string;
}) {
  const router = useRouter();
  const refresh = useRefresh();
  const memoId = useId();
  // 화면마다 라디오 묶음 이름을 따로 둔다(숨겨 둔 다른 상세 화면과 섞이지 않게)
  const reasonGroup = useId();
  const memoRef = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [memo, setMemo] = useState('');
  // [신고하기]를 눌렀을 때 메모가 맞지 않으면 칸 아래에 보여 줄 안내
  const [memoError, setMemoError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [done, setDone] = useState(false);
  const { pending, run, move } = useLeavableTask({ keepWaiting: true });
  const shownReported = reported || done;
  const memoRequired = reportMemoRequired(reason);

  // 떠났다 돌아오면 Next.js가 이 화면을 상태 그대로 다시 보여 준다(Activity). 열려 있던 창은 닫아 둔다
  useLayoutEffect(() => () => setOpen(false), []);

  function handleOpenChange(next: boolean) {
    if (next) {
      if (!customer) {
        router.push(loginPath('customer', returnPath));
        return;
      }
      if (!blocked) setMessage(null);
      setMemoError(null);
      setOpen(true);
      return;
    }
    if (pending) return;
    setOpen(false);
    // 이미 신고했거나 신고할 수 없게 된 대상이면 상세를 새로 읽어 바뀐 상태를 보여 준다
    if (blocked) void refresh();
  }

  function handleSubmit() {
    if (!reason || blocked) return;
    setMessage(null);
    // 저장 함수와 같은 검사로 먼저 본다. 기타 빈칸·상한은 보내지 않고 메모 칸 아래에 알린다
    const checked = checkReportInput({ reason, memo });
    if (!checked.ok) {
      setMemoError(REPORT_INPUT_MESSAGES[checked.problem]);
      memoRef.current?.focus();
      return;
    }
    run(async (signal) => {
      try {
        const result = await submitReport({ target, reason, memo });
        if (result.ok) {
          setDone(true);
          return;
        }
        const step = reportFailureStep(result.error.code, result.error.message);
        if (step.kind === 'login' || step.kind === 'join') {
          const path =
            step.kind === 'login'
              ? loginPath('customer', returnPath)
              : customerJoinPath(returnPath);
          // 떠난 뒤에 온 답이면 보던 화면을 옮기지 않는다
          if (!signal.aborted) move(() => router.push(path));
          return;
        }
        if (step.final) setBlocked(true);
        setMessage(step.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setMessage(maintenanceMessageOf(caught) ?? REPORT_ERRORS.SAVE_FAILED);
      }
    });
  }

  return (
    <div className={cn('flex', className)}>
      {shownReported ? (
        <p className="flex items-center gap-1.5 px-2.5 text-sm text-muted-foreground max-md:min-h-10">
          <Flag className="size-3.5" aria-hidden />
          {reportedLabel(target.kind)}
        </p>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="gap-1.5 text-muted-foreground max-md:h-10"
          onClick={() => handleOpenChange(true)}
        >
          <Flag aria-hidden />
          {reportLinkLabel(target.kind)}
        </Button>
      )}
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent showCloseButton={!pending}>
          {done ? (
            <>
              <DialogHeader>
                <DialogTitle>{REPORT_DONE_TITLE}</DialogTitle>
                <DialogDescription>{REPORT_DONE_DESCRIPTION}</DialogDescription>
              </DialogHeader>
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  className="max-md:h-10"
                  onClick={() => handleOpenChange(false)}
                >
                  닫기
                </Button>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{reportDialogTitle(target.kind)}</DialogTitle>
                <DialogDescription>{REPORT_DIALOG_DESCRIPTION}</DialogDescription>
              </DialogHeader>
              <fieldset className="flex flex-col gap-1" disabled={pending || blocked}>
                <legend className="mb-1.5 text-sm font-medium">어떤 문제인가요?</legend>
                {REPORT_REASON_OPTIONS.map((option) => (
                  <label
                    key={option}
                    className="flex items-start gap-2 rounded-lg py-1.5 text-sm max-md:min-h-10"
                  >
                    <input
                      type="radio"
                      name={reasonGroup}
                      className="mt-0.5 size-4 shrink-0 accent-primary"
                      checked={reason === option}
                      onChange={() => {
                        setReason(option);
                        setMemoError(null);
                      }}
                    />
                    <span className="flex flex-col">
                      <span>{REPORT_REASON_LABELS[option]}</span>
                      <span className="text-xs text-muted-foreground">
                        {REPORT_REASON_HINTS[option]}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={memoId}>
                  내용
                  {memoRequired ? null : (
                    <span className="font-normal text-muted-foreground">(선택)</span>
                  )}
                </Label>
                {/* 상한(1,000자)은 화면에 숫자로 보여 주지 않고, 닿으면 입력이 멈추며 그때만 안내한다 */}
                <Textarea
                  ref={memoRef}
                  id={memoId}
                  value={memo}
                  maxLength={REPORT_MEMO_LIMIT}
                  rows={3}
                  placeholder={reportMemoPlaceholder(reason)}
                  disabled={pending || blocked}
                  aria-invalid={memoError ? true : undefined}
                  aria-describedby={`${memoId}-help`}
                  onChange={(e) => {
                    setMemo(e.target.value);
                    setMemoError(null);
                  }}
                />
                <div id={`${memoId}-help`} className="flex flex-col gap-0.5 text-xs">
                  {memoError ? (
                    <p role="alert" className="text-destructive">
                      {memoError}
                    </p>
                  ) : reachedReportMemoLimit(memo) ? (
                    <p role="status" className="text-foreground">
                      {REPORT_INPUT_MESSAGES.MEMO_TOO_LONG}
                    </p>
                  ) : null}
                  <p className="text-muted-foreground">{REPORT_PRIVACY_NOTE}</p>
                </div>
              </div>
              {message ? (
                <p role="alert" className="text-sm text-destructive">
                  {message}
                </p>
              ) : null}
              <div className="flex justify-end gap-2 max-md:*:h-10">
                <Button
                  variant="outline"
                  onClick={() => handleOpenChange(false)}
                  disabled={pending}
                >
                  닫기
                </Button>
                <Button onClick={handleSubmit} disabled={!reason || blocked || pending}>
                  {pending ? '신고하는 중…' : '신고하기'}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
