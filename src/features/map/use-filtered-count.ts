'use client';

// 필터 창의 [매물 N개 보기] 숫자(C-206, 12/19 회의). 필터를 고르거나 가격을 적으면 서버에 다시 세어 달라고 한다.
// 서버 함수는 브라우저에서 한 번에 하나씩 나가므로, 칠 때마다 부르지 않고 손이 멈춘 뒤 한 번 부른다

import { createContext, useEffect, useState } from 'react';

import { countFilteredSlots } from './slot-list/actions';
import type { MapBounds } from './types';

/** 지도 화면이 필터 창에 알려 주는 것 */
type MapFilterScope = {
  /** 지금 보이는 영역. 지도가 아직 준비되지 않았으면 null */
  bounds: MapBounds | null;
  /** 필터를 적용했다. 마커로 고른 샵을 풀어서, 센 매물이 모두 보이게 한다 */
  onApply: () => void;
};

/** 필터 창은 지도 위 칸(header)으로 들어와서 HomeExplorer가 이것으로 넘긴다. 매물 목록에는 없다(null) */
export const MapFilterContext = createContext<MapFilterScope | null>(null);

/** 마지막으로 바꾼 뒤 이만큼 지나면 센다 */
const COUNT_DELAY_MS = 300;

/** countFilteredSlots에 넘기는 값: 지도 영역(목록이면 null)과 필터를 적용하면 될 주소창 값 */
export type CountInput = { bounds: MapBounds | null; search: string };

/** 그 조건에 맞는 매물 수. input이 null이거나(창이 닫혔거나 범위를 모름) 세는 중·세지 못했으면 null */
export function useFilteredCount(input: CountInput | null): number | null {
  const key = input ? JSON.stringify(input) : null;
  const [counted, setCounted] = useState<{ key: string; count: number } | null>(null);

  useEffect(() => {
    if (!key) return;
    let current = true;
    const timer = setTimeout(async () => {
      const result = await countFilteredSlots(JSON.parse(key)).catch(() => null);
      if (current && result?.ok) setCounted({ key, count: result.data.count });
    }, COUNT_DELAY_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key]);

  // 지금 조건으로 센 숫자만 쓴다. 조건을 바꾸면 새로 셀 때까지 숫자를 보여 주지 않는다
  return counted && counted.key === key ? counted.count : null;
}
