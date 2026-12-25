'use client';

import { useEffect } from 'react';

import { useServerClock } from '@/lib/server-clock';
import { MAINTENANCE_SPREAD_SECONDS } from '@/server/policy';

import { useRefresh } from './use-refresh';

/** 읽기 전에 기다리는 가장 짧은 시간(밀리초). 서버마다 시계가 조금 달라서, 딱 그 시각에 읽으면 바뀌기 전 화면이 올 수 있다 */
const SETTLE_MS = 1_000;

/**
 * 점검이 바뀌는 시각(refreshAt)이 되면 열어 둔 화면을 한 번 새로 읽는다(A-117, #1053). 아무것도 그리지 않는다.
 * 모두 한꺼번에 읽지 않게 MAINTENANCE_SPREAD_SECONDS초 안에서 저마다 다르게 기다린다. 열려 있는 창은 닫힌 뒤에 읽는다.
 * 새로 읽으면 서버가 다음 시각을 넘겨 주고, 점검이 끝났으면 배너와 함께 사라진다
 */
export function MaintenanceRefresh({
  serverNow,
  refreshAt,
}: {
  serverNow: string;
  refreshAt: string;
}) {
  const refresh = useRefresh();
  const due = useServerClock(serverNow, (now) => now >= new Date(refreshAt));

  useEffect(() => {
    if (!due) return;
    const spread = Math.random() * (MAINTENANCE_SPREAD_SECONDS * 1000 - SETTLE_MS);
    const timer = setTimeout(() => void refresh({ waitForOpen: true }), SETTLE_MS + spread);
    return () => clearTimeout(timer);
  }, [due, refreshAt, refresh]);

  return null;
}
