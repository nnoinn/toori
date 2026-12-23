// 디자이너 프로필 창 안 '지금 매물' 줄(C-312). 줄 모양은 샵 프로필 '지금 매물'과 같은 부품을 쓴다.
import type { ListItem } from '@/features/map/slot-list/types';

/**
 * 그 디자이너의 창이라 줄마다 디자이너 이름을 다시 쓰지 않는다("볼륨 펌 · 도윤" → "볼륨 펌").
 * 시간대 줄의 "· 지수 외 1명"도 빠진다. 샵 프로필 목록의 줄은 그대로다
 */
export function withoutDesignerName(item: ListItem): ListItem {
  return item.kind === 'slot' ? { ...item, designerName: null } : { ...item, designerNames: [] };
}
