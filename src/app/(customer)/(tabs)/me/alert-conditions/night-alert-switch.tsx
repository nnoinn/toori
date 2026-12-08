'use client';

import { useId, useState } from 'react';
import { cn } from 'cn';
import { ChevronDown } from 'lucide-react';

import { Switch } from '@/components/ui/switch';

import { ConsentResult, useOptionalConsent } from '../consent-switch';
import {
  NIGHT_ALERT_CONSENT_LINES,
  NIGHT_ALERT_CONSENT_TITLE,
  NIGHT_ALERT_LABEL,
} from './alert-condition-rules';

/**
 * 조건 알림의 '밤 9시~아침 8시에도 받기'(C-604). 이 스위치가 야간 알림 수신 동의(night_alert, 동의 문구 7-1)다.
 * 가입 때는 받지 않고 여기서만 켜고 끈다. 동의 문구는 스위치 아래 [보기]로 펼친다(7-1: 스위치 옆 '보기'나 아래).
 * 켜거나 끄면 처리 결과(6-1)를 바로 보여 준다. 관심 알림 동의가 꺼져 있으면 이 동의를 켜도 조건 알림은 가지 않는다
 */
export function NightAlertSwitch({ initialAgreed }: { initialAgreed: boolean }) {
  const labelId = useId();
  const textId = useId();
  const night = useOptionalConsent('night_alert', initialAgreed);
  const [open, setOpen] = useState(false);

  return (
    <section className="flex flex-col gap-3 border-t pt-5" aria-labelledby={labelId}>
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col items-start gap-1">
          <span id={labelId} className="text-sm font-medium">
            {NIGHT_ALERT_LABEL}
          </span>
          <button
            type="button"
            className="flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground max-md:min-h-10"
            aria-expanded={open}
            aria-controls={textId}
            onClick={() => setOpen((value) => !value)}
          >
            {NIGHT_ALERT_CONSENT_TITLE} 보기
            <ChevronDown
              className={cn('size-3.5 transition-transform', open && 'rotate-180')}
              aria-hidden
            />
          </button>
        </div>
        <Switch
          checked={night.agreed}
          onCheckedChange={night.change}
          aria-labelledby={labelId}
          disabled={night.pending}
        />
      </div>
      {open ? (
        <ul
          id={textId}
          className="flex flex-col gap-0.5 rounded-xl bg-muted/60 p-3 text-xs text-muted-foreground"
        >
          {NIGHT_ALERT_CONSENT_LINES.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      <ConsentResult message={night.message} />
    </section>
  );
}
