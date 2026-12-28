'use client';

import { useState, useTransition } from 'react';
import { unstable_rethrow } from 'next/navigation';

import { clearDevicePushSubscriptions } from '@/features/push/subscribe-push';
import { clearRecentRecords } from '@/features/recent/recent-records';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { signOut } from '@/server/auth/session';

const FAILED_MESSAGE = '로그아웃하지 못했어요. 잠시 후 다시 시도해 주세요';

/** 로그아웃 뒤 여는 화면: 첫 화면(고객/원장님 로그인과 로그인 없이 둘러보기, #215). 고객·원장님 모두 같다(11/12 nnoinn, 점검 9-1) */
export const AFTER_SIGN_OUT_PATH = '/';

/**
 * 고객 내 정보와 원장님 메뉴·내 계정의 로그아웃 버튼이 같이 쓰는 로그아웃 순서(X-101, #131, 11/11).
 * 1) 이 기기의 내 알림 구독(고객·원장님 모두)을 지운다. 로그인이 풀리면 지울 수 없어서 먼저 한다(실패해도 로그아웃은 한다)
 * 2) 로그아웃(signOut)
 * 3) 이 기기의 최근 본 매물과 최근 검색어를 지운다. 같은 기기를 이어서 쓰는 사람에게 보이지 않게 한다(12/26 정찬형)
 * 4) 첫 화면(AFTER_SIGN_OUT_PATH)을 화면 전체로 새로 연다. 앱 안 이동(router)으로 가면 브라우저에 남아 있던 로그인 상태 화면이 잠깐 보였다가
 *    조금 뒤에야 로그아웃된 모습으로 바뀌고, 뒤로 가기로 내 정보가 다시 보일 수도 있다. 새로 열면 남은 화면이 모두 지워진다
 * pending은 새 화면이 열릴 때까지 true라서 버튼이 그동안 '로그아웃 중…'으로 잠겨 있다
 * afterPath: 로그아웃 뒤 열 화면(선택). 운영자는 운영자 입구(/admin/login)로 간다(#372 3장). 넘기지 않으면 첫 화면
 */
export function useSignOut(afterPath: string = AFTER_SIGN_OUT_PATH) {
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [pending, startTransition] = useTransition();

  function signOutNow() {
    setError(null);
    startTransition(async () => {
      try {
        await clearDevicePushSubscriptions();
        const result = await signOut();
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        clearRecentRecords();
        setLeaving(true);
        // 지금 화면은 기록에서 빼서 뒤로 가기로 돌아오지 않게 한다
        window.location.replace(afterPath);
      } catch (caught) {
        unstable_rethrow(caught);
        setError(maintenanceMessageOf(caught) ?? FAILED_MESSAGE);
      }
    });
  }

  return { signOutNow, pending: pending || leaving, error };
}
