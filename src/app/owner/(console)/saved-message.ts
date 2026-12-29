'use client';

import { type Dispatch, type SetStateAction, useLayoutEffect } from 'react';

/**
 * "저장했어요" 같은 저장 안내를 그 화면을 떠날 때 지운다(#1034 98번).
 * Next.js는 떠난 화면을 숨겨 두었다가 상태 그대로 다시 보여 줘서(Activity, 기술 가이드 2장 "떠났다 돌아온 화면"),
 * 그냥 두면 한참 뒤에 돌아와도 방금 저장한 것처럼 보인다. 적던 값과 오류 안내는 이어서 고칠 수 있게 그대로 둔다.
 * cleared는 늘 같은 값(null이나 파일 맨 위 상수)이어야 한다. 그릴 때마다 새로 만들면 안내가 바로 지워진다
 */
export function useClearSavedOnLeave<S extends { kind: string } | null>(
  setStatus: Dispatch<SetStateAction<S>>,
  cleared: NoInfer<S>,
) {
  useLayoutEffect(
    () => () => setStatus((status) => (status?.kind === 'saved' ? cleared : status)),
    [setStatus, cleared],
  );
}
