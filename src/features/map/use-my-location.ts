'use client';

import { useLayoutEffect, useState, useTransition } from 'react';

import { unstable_rethrow } from 'next/navigation';

import { askBrowserLocation, dropBrowserLocation, LOCATE_FAILED_MESSAGE } from './browser-location';
import { saveMyLocation } from './location-actions';
import type { LatLng } from './types';

export type MyLocationStatus = 'idle' | 'locating' | 'failed';

/** 브라우저 위치 API로 내 위치를 받아 서버(쿠키)에 저장한다. 거부·실패하면 status가 'failed' */
export function useMyLocation(onSaved?: () => void) {
  const [status, setStatus] = useState<MyLocationStatus>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // 기다리다가 화면을 떠나면 버튼을 처음으로 돌린다(위치가 오면 그대로 쓴다). 떠난 화면도 남아 있어서(Activity), 그사이 다른 화면에서
  // 동네를 골라 이 위치를 버리면 돌아왔을 때 '위치 확인 중…'에서 멈춰 있게 된다
  useLayoutEffect(() => () => setStatus((prev) => (prev === 'locating' ? 'idle' : prev)), []);

  function failWith(text: string) {
    setStatus('failed');
    setMessage(text);
  }

  function save(point: LatLng) {
    startTransition(async () => {
      try {
        const result = await saveMyLocation(point);
        if (!result.ok) {
          failWith(result.error.message);
          return;
        }
        setStatus('idle');
        onSaved?.();
      } catch (caught) {
        // 인터넷이 끊기는 등 서버에 닿지 못하면 화면 전체가 오류로 바뀌지 않게 여기서 잡는다(#1012)
        unstable_rethrow(caught);
        failWith(LOCATE_FAILED_MESSAGE);
      }
    });
  }

  function requestLocation() {
    if (!('geolocation' in navigator)) {
      failWith('이 브라우저에서는 위치를 쓸 수 없어요. 동네를 골라 주세요');
      return;
    }
    setStatus('locating');
    setMessage(null);
    askBrowserLocation(navigator.geolocation, (result) => {
      if (result.ok) save(result.data);
      else failWith(result.error.message);
    });
  }

  /** 위치를 더 기다리지 않는다. 동네를 고르기로 했을 때 부른다 */
  function stopWaiting() {
    dropBrowserLocation();
    setStatus('idle');
    setMessage(null);
  }

  return { status, message, requestLocation, stopWaiting };
}
