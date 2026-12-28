'use client';

import { useId, useLayoutEffect, useState } from 'react';

import { unstable_rethrow } from 'next/navigation';

import { Switch } from '@/components/ui/switch';
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import type { OptionalConsentType } from '@/server/auth';

import { changeOptionalConsent } from './notification-actions';
import { consentResultMessage } from './profile-rules';

/** 서버에 닿지 못했을 때(인터넷 끊김 등). 내 정보 저장과 같은 문구 */
const SAVE_FAILED_MESSAGE = '저장하지 못했어요. 잠시 후 다시 시도해 주세요';

/**
 * 선택 동의 하나의 상태와 켜기·끄기 (C-103, C-601, #267). 동의는 관심 동네·팔로우한 샵 새 매물 알림, 이벤트·혜택 소식,
 * 조건 알림의 야간 알림(C-604)이고 따로 켜고 끈다.
 * 내 정보의 스위치, 관심 동네·빈 동네 알림 상자·찜 버튼의 "동의하고 알림 받기"가 같이 쓴다.
 * 저장되면 처리 결과("{날짜}에 … 동의/거부 처리가 끝났어요")를 바로 보여준다(동의 문구 6-1). 끄면 철회 기록이 남는다(강규민 함수)
 */
export function useOptionalConsent(type: OptionalConsentType, initialAgreed: boolean) {
  const [agreed, setAgreed] = useState(initialAgreed);
  const [message, setMessage] = useState<ConsentMessage | null>(null);
  const { pending, run } = useLeavableTask({ keepWaiting: true });
  // 화면을 떠났다 와도 예전 상태가 남으므로(Activity) 서버 값이 바뀌었으면 맞춘다
  const [serverAgreed, setServerAgreed] = useState(initialAgreed);
  if (serverAgreed !== initialAgreed) {
    setServerAgreed(initialAgreed);
    setAgreed(initialAgreed);
  }
  // 지난번 처리 결과는 화면을 떠날 때 지운다
  useLayoutEffect(() => () => setMessage(null), []);

  function change(next: boolean) {
    setMessage(null);
    run(async () => {
      try {
        const result = await changeOptionalConsent(type, next);
        if (!result.ok) {
          setMessage({ kind: 'error', text: result.error.message });
          return;
        }
        const consent = result.data;
        setAgreed(consent.agreed);
        const processedAt = consent.agreedAt ?? consent.withdrawnAt ?? new Date();
        setMessage({ kind: 'done', text: consentResultMessage(type, consent.agreed, processedAt) });
      } catch (caught) {
        // 인터넷이 끊기는 등 서버에 닿지 못하면 화면 전체가 오류로 바뀌지 않게 여기서 잡는다(#1012)
        unstable_rethrow(caught);
        setMessage({ kind: 'error', text: maintenanceMessageOf(caught) ?? SAVE_FAILED_MESSAGE });
      }
    });
  }

  return { agreed, message, pending, change };
}

type ConsentMessage = { kind: 'error' | 'done'; text: string };

export type OptionalConsentState = ReturnType<typeof useOptionalConsent>;

/** 동의 처리 결과 또는 실패 한 줄 */
export function ConsentResult({ message }: { message: ConsentMessage | null }) {
  if (!message) return null;
  return (
    <p
      role={message.kind === 'error' ? 'alert' : 'status'}
      className={message.kind === 'error' ? 'text-sm text-destructive' : 'text-sm text-primary'}
    >
      {message.text}
    </p>
  );
}

/** 선택 동의 스위치와 처리 결과 */
export function ConsentSwitch({
  consent,
  label,
  description,
}: {
  consent: OptionalConsentState;
  label: string;
  description: string;
}) {
  const labelId = useId();
  const { agreed, message, pending, change } = consent;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span id={labelId} className="text-sm font-medium">
            {label}
          </span>
          <span className="text-xs text-muted-foreground">{description}</span>
        </div>
        <Switch
          checked={agreed}
          onCheckedChange={change}
          aria-labelledby={labelId}
          disabled={pending}
        />
      </div>
      <ConsentResult message={message} />
    </div>
  );
}
