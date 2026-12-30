'use client';

import { useEffectEvent, useLayoutEffect, useState, useTransition } from 'react';

import { unstable_rethrow } from 'next/navigation';

import { maintenanceMessageOf } from '@/lib/maintenance-message';
import type { Result } from '@/lib/result';

import {
  askBrowserLocation,
  dropBrowserLocation,
  LOCATE_FAILED_MESSAGE,
  receiveBrowserLocation,
} from './browser-location';
import { saveMyLocation } from './location-actions';
import type { LatLng } from './types';

export type MyLocationStatus = 'idle' | 'locating' | 'failed';

/** 브라우저 위치 API로 내 위치를 받아 서버(쿠키)에 저장한다. 거부·실패하면 status가 'failed' */
export function useMyLocation(onSaved?: () => void) {
  const [status, setStatus] = useState<MyLocationStatus>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();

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
        failWith(maintenanceMessageOf(caught) ?? LOCATE_FAILED_MESSAGE);
      }
    });
  }

  const handleLocation = useEffectEvent((result: Result<LatLng>) => {
    if (result.ok) save(result.data);
    else failWith(result.error.message);
  });

  // 화면이 보이는 동안만 위치를 받는다. 떠난 화면도 남아 있어서(Activity) 돌아오면 다시 받는다
  useLayoutEffect(() => {
    const stop = receiveBrowserLocation((result) => handleLocation(result));
    return () => {
      stop();
      // 기다리다가 떠나면 버튼을 처음으로 돌린다. 그사이 다른 화면에서 동네를 고르면 위치가 오지 않아서 '위치 확인 중…'에 멈춰 있게 된다
      setStatus((prev) => (prev === 'locating' ? 'idle' : prev));
    };
  }, []);

  function requestLocation() {
    if (!('geolocation' in navigator)) {
      failWith('이 브라우저에서는 위치를 쓸 수 없어요. 동네를 골라 주세요');
      return;
    }
    setStatus('locating');
    setMessage(null);
    askBrowserLocation(navigator.geolocation);
  }

  /** 위치를 더 기다리지 않는다. 동네를 고르기로 했을 때 부른다 */
  function stopWaiting() {
    dropBrowserLocation();
    setStatus('idle');
    setMessage(null);
  }

  return { status, message, requestLocation, stopWaiting };
}
