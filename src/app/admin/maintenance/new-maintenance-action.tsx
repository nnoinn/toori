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
import { useRefresh } from '@/components/ui/use-refresh';
import type { MaintenanceMode } from '@/db/schema';
import { createMaintenance } from '@/server/maintenance/admin';
import { MAINTENANCE_MAX_HOURS, MAINTENANCE_MESSAGE_MAX } from '@/server/policy/maintenance';

import { fromKstInputValue } from '../disputes/format';
import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';

import { MAINTENANCE_MODE_LABELS, MAINTENANCE_MODE_OPTIONS } from './format';

const TEXT = {
  schedule: {
    button: '점검 예약',
    title: '점검 예약',
    description: '정한 시각에 저절로 켜지고 꺼져요.',
    submit: '예약하기',
  },
  now: {
    button: '지금 시작',
    title: '점검을 지금 시작할까요?',
    description: '누르면 바로 켜져요. 결제하던 고객도 결제 단계에서 막혀요.',
    submit: '지금 시작',
  },
} as const;

// [점검 예약]·[지금 시작] (A-117). 종류, 시각, 안내 문구(선택)를 받는다. 시작 칸은 예약할 때만 있다.
// 종류는 미리 골라 두지 않는다(전체 점검을 실수로 켜지 않게). 끝나면 창을 닫고 화면을 새로 읽는다
export function NewMaintenanceAction({
  kind,
  defaultEndsAt,
}: {
  kind: 'schedule' | 'now';
  /** 끝 시각 칸의 처음 값(한국 시간 "YYYY-MM-DDTHH:mm") */
  defaultEndsAt: string;
}) {
  const refresh = useRefresh();
  const id = useId();
  const text = TEXT[kind];
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<MaintenanceMode | ''>('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState(defaultEndsAt);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const ready =
    mode !== '' && fromKstInputValue(endsAt) && (kind === 'now' || fromKstInputValue(startsAt));

  /** 앞에서 적다 만 값과 오류를 남기지 않고 빈 창으로 연다 */
  function openFresh() {
    setMode('');
    setStartsAt('');
    setEndsAt(defaultEndsAt);
    setMessage('');
    setError(null);
    setOpen(true);
  }

  function submit() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await createMaintenance({
          mode,
          startsAt: kind === 'now' ? null : (fromKstInputValue(startsAt) ?? ''),
          endsAt: fromKstInputValue(endsAt),
          message: mode === 'full' ? message : '',
        });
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
      <Button variant={kind === 'now' ? 'destructive' : 'default'} onClick={openFresh}>
        {text.button}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{text.title}</DialogTitle>
            <DialogDescription>{text.description}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="pb-2 text-sm font-medium">점검 종류</legend>
              {MAINTENANCE_MODE_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-checked:border-primary"
                >
                  <input
                    type="radio"
                    name={`${id}-mode`}
                    value={option.value}
                    checked={mode === option.value}
                    onChange={() => setMode(option.value)}
                    className="mt-1 accent-primary"
                  />
                  <span className="flex flex-col gap-0.5 text-sm">
                    <span className="font-medium">{MAINTENANCE_MODE_LABELS[option.value]}</span>
                    <span className="text-muted-foreground">{option.description}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap gap-4">
              {kind === 'schedule' ? (
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-start`}>시작(한국 시간)</Label>
                  <Input
                    id={`${id}-start`}
                    type="datetime-local"
                    value={startsAt}
                    onChange={(event) => setStartsAt(event.target.value)}
                  />
                </div>
              ) : null}
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-end`}>끝(한국 시간)</Label>
                <Input
                  id={`${id}-end`}
                  type="datetime-local"
                  value={endsAt}
                  onChange={(event) => setEndsAt(event.target.value)}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              한 번에 {MAINTENANCE_MAX_HOURS}시간까지 할 수 있고, 끝 시각은 나중에 바꿀 수 있어요.
            </p>
            {/* 안내 문구는 전체 점검 안내 화면에만 나온다 */}
            {mode === 'full' ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-message`}>안내 문구(선택)</Label>
                <Input
                  id={`${id}-message`}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  maxLength={MAINTENANCE_MESSAGE_MAX}
                  placeholder="예: 더 빨라지도록 서버를 옮기고 있어요"
                />
                <p className="text-xs text-muted-foreground">
                  점검 안내 화면에 보여요. 비우면 기본 문구가 보여요.
                </p>
              </div>
            ) : null}
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              취소
            </Button>
            <Button
              variant={kind === 'now' ? 'destructive' : 'default'}
              onClick={submit}
              disabled={pending || !ready}
            >
              {text.submit}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
