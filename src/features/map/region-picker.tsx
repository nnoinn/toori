'use client';

import { useState, useTransition } from 'react';

import { unstable_rethrow } from 'next/navigation';

import { maintenanceMessageOf } from '@/lib/maintenance-message';

import { selectRegion } from './location-actions';
import { RegionBrowser } from './region-browser';

/** 서버에 닿지 못했을 때(인터넷 끊김 등). 동네는 쿠키에 저장한다 */
const SAVE_FAILED_MESSAGE = '저장하지 못했어요. 잠시 후 다시 시도해 주세요';

type RegionPickerProps = {
  /** 지금 고른 동네 코드. 표시만 한다 */
  selectedCode?: string | null;
  /** 동네를 누르자마자, 저장하기 전에(기다리던 내 위치를 버리기 등) */
  onPick?: () => void;
  /** 저장이 끝난 뒤(시트 닫기 등) */
  onSelected?: () => void;
};

/** 동네 하나 고르기(처음 안내, 위쪽 동네 바꾸기). 전국 시·도 → 시·군·구(#200). 누르면 쿠키에 저장하고 화면을 새로 그린다 */
export function RegionPicker({ selectedCode, onPick, onSelected }: RegionPickerProps) {
  const [pendingCode, setPendingCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSelect(code: string) {
    onPick?.();
    setError(null);
    setPendingCode(code);
    startTransition(async () => {
      try {
        const result = await selectRegion(code);
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        onSelected?.();
      } catch (caught) {
        // 인터넷이 끊기는 등 서버에 닿지 못하면 화면 전체가 오류로 바뀌지 않게 여기서 잡는다(#1012)
        unstable_rethrow(caught);
        setError(maintenanceMessageOf(caught) ?? SAVE_FAILED_MESSAGE);
      }
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <RegionBrowser
        selectedCodes={selectedCode ? [selectedCode] : []}
        onPick={(region) => handleSelect(region.code)}
        disabled={isPending}
        pendingCode={isPending ? pendingCode : null}
        failed={error && pendingCode ? { code: pendingCode, message: error } : null}
      />
    </div>
  );
}
