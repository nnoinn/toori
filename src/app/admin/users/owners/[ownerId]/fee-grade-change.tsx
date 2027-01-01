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
import { Textarea } from '@/components/ui/textarea';
import { useRefresh } from '@/components/ui/use-refresh';
import type { FeeGrade } from '@/db/schema/fee-grades';
import { changeShopFeeGrade } from '@/server/fee-grades/admin';
import { FEE_GRADE_LABELS } from '@/server/policy';
import { ADMIN_REASON_LIMIT } from '@/server/policy/admin';
import type { AdminNoticeCode } from '@/server/policy/admin-notice';

import { AdminNoticeSelect } from '../../../admin-notice-select';
import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';
import { FEE_GRADE_BENEFITS, gradeText } from './fee-grade-format';

const GRADES = ['partner', 'standard', 'excellent'] as const satisfies readonly FeeGrade[];

// [등급 바꾸기] (A-118). 등급, 마지막 날(우수)이나 원장님에게 보여 줄 사유(끝낼 때), 운영자 사유를 적고 → 무엇이 바뀌는지 확인한 뒤 저장한다.
// 창을 연 사이 등급이 바뀌었으면(다른 운영자, 파트너를 저절로 주는 작업) 저장하지 않고 알려 준다. 그때는 다시 열어야 누를 수 있다
export function FeeGradeChangeAction({
  shopId,
  shopName,
  current,
  today,
}: {
  shopId: string;
  shopName: string;
  /** 지금 등급. recordId는 살아 있는 등급 기록(일반이면 null) */
  current: { recordId: string | null; grade: FeeGrade; lastDay: string | null };
  /** 오늘(한국 날짜 'YYYY-MM-DD'). 마지막 날은 오늘부터 고른다 */
  today: string;
}) {
  const refresh = useRefresh();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [seen, setSeen] = useState(current);
  const [grade, setGrade] = useState<FeeGrade | ''>('');
  const [lastDay, setLastDay] = useState('');
  const [code, setCode] = useState<AdminNoticeCode | ''>('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [pending, startTransition] = useTransition();

  const ending = grade === 'standard';
  const ready =
    grade !== '' &&
    reason.trim() !== '' &&
    (grade !== 'excellent' || (lastDay >= today && lastDay !== seen.lastDay)) &&
    (!ending || code !== '');

  /** 앞에서 적다 만 값을 남기지 않고, 지금 보이는 등급을 기준으로 연다 */
  function openFresh() {
    setSeen(current);
    setConfirming(false);
    setGrade('');
    setLastDay('');
    setCode('');
    setReason('');
    setError(null);
    setStale(false);
    setOpen(true);
  }

  /** 지금 등급은 고를 수 없다. 우수만 마지막 날을 바꾸려고 다시 고를 수 있고, 파트너는 우수로 바꾸지 않는다 */
  function blocked(option: FeeGrade): boolean {
    if (option === seen.grade) return option !== 'excellent';
    return seen.grade === 'partner' && option === 'excellent';
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await changeShopFeeGrade({
          shopId,
          seenGradeId: seen.recordId,
          grade,
          ...(grade === 'excellent' && { lastDay }),
          ...(ending && { code }),
          reason,
        });
        if (result.ok) {
          setOpen(false);
          await refresh();
          return;
        }
        setError(result.error.message);
        setStale(result.error.code === 'GRADE_CHANGED');
      } catch {
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  function close() {
    if (pending) return;
    setOpen(false);
    // 다른 사람이 바꾼 등급이나 답을 못 받은 결과를 바로 보여 준다
    if (error) void refresh();
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={openFresh}>
        등급 바꾸기
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? openFresh() : close())}>
        <DialogContent className="sm:max-w-lg">
          {confirming && grade !== '' ? (
            <DialogHeader>
              <DialogTitle>
                {ending ? `${FEE_GRADE_LABELS[seen.grade]}를 끝낼까요?` : '등급을 바꿀까요?'}
              </DialogTitle>
              <DialogDescription>
                지금부터 확정되는 예약에 적용돼요. 이미 확정된 예약에는 적용되지 않아요. 원장님에게
                알림이 가요.
              </DialogDescription>
              <p className="pt-2 text-sm font-medium break-all">
                {shopName}: {gradeText(seen.grade, seen.lastDay)} →{' '}
                {gradeText(grade, grade === 'excellent' ? lastDay : null)}
              </p>
            </DialogHeader>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>등급 바꾸기</DialogTitle>
                <DialogDescription>
                  지금 등급: {gradeText(seen.grade, seen.lastDay)}
                </DialogDescription>
              </DialogHeader>
              <fieldset className="flex flex-col gap-2">
                <legend className="sr-only">등급</legend>
                {GRADES.map((option) => (
                  <label
                    key={option}
                    className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-checked:border-primary has-disabled:cursor-not-allowed has-disabled:opacity-50"
                  >
                    <input
                      type="radio"
                      name={`${id}-grade`}
                      value={option}
                      checked={grade === option}
                      disabled={blocked(option)}
                      onChange={() => setGrade(option)}
                      className="mt-1 accent-primary"
                    />
                    <span className="flex flex-col gap-0.5 text-sm">
                      <span className="font-medium">{FEE_GRADE_LABELS[option]}</span>
                      <span className="text-muted-foreground">{FEE_GRADE_BENEFITS[option]}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
              {grade === 'excellent' ? (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-last-day`}>마지막 날</Label>
                  <Input
                    id={`${id}-last-day`}
                    type="date"
                    min={today}
                    value={lastDay}
                    onChange={(event) => setLastDay(event.target.value)}
                    className="w-44"
                  />
                </div>
              ) : null}
              {ending ? (
                <AdminNoticeSelect use="fee_grade_end" value={code} onChange={setCode} />
              ) : null}
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-reason`}>사유</Label>
                <Textarea
                  id={`${id}-reason`}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={ADMIN_REASON_LIMIT}
                  rows={3}
                  placeholder="예: 입점 승인이 늦어져 파트너 기간을 놓침"
                />
                <p className="text-xs text-muted-foreground">원장님에게는 보이지 않아요.</p>
              </div>
            </>
          )}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            {confirming && !stale ? (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setConfirming(false);
                    setError(null);
                  }}
                  disabled={pending}
                >
                  뒤로
                </Button>
                <Button
                  variant={ending ? 'destructive' : 'default'}
                  onClick={submit}
                  disabled={pending}
                >
                  {ending ? '끝내기' : '바꾸기'}
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={close}>
                  {stale ? '닫기' : '취소'}
                </Button>
                {stale ? null : (
                  <Button onClick={() => setConfirming(true)} disabled={!ready}>
                    다음
                  </Button>
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
