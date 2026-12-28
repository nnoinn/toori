'use client';

import { reloadFollowSummary } from './actions';
import type { FollowSummary } from './interest-sources';
import { useFreshSource } from './use-saved-marks';

const reload = () => reloadFollowSummary().catch(() => null);

/** 홈의 팔로우한 샵 상자 문구(C-213). 상세에서 팔로우하고 홈으로 돌아오면 이 문구만 다시 읽는다(SHOW-48) */
export function FollowSummaryText({ summary }: { summary: FollowSummary }) {
  return useFreshSource('follow', summary, reload).text;
}
