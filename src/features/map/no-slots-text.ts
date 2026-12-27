// 매물이 하나도 없을 때의 안내(C-208). 지도 없는 매물 목록과 지도 옆 목록이 같이 쓴다. 화면 없이 테스트한다.
// 왜 비었는지를 맞게 말한다. 필터 때문에 비었는데 "이 동네에 매물이 없어요"라고 하면 필터를 풀어 볼 생각을 못 한다(3-1 점검 29번)

type NoSlots = {
  /** region: 동네 하나의 매물 목록, map: 지도에 보이는 영역 */
  place: 'region' | 'map';
  /** 검색어(C-210). 지도에는 검색이 없다 */
  keyword?: string | null;
  /** 필터를 하나라도 골랐는지 */
  filtered: boolean;
};

const WATCH_AREA = '관심 동네를 정해 두면 새 매물이 올라올 때 알려 드려요.';

export function noSlotsText({ place, keyword = null, filtered }: NoSlots): {
  title: string;
  description: string;
} {
  if (keyword) {
    return {
      title: `'${keyword}'에 맞는 매물이 없어요`,
      description: `다른 이름으로 찾${filtered ? '거나 필터를 바꿔' : '아'} 보세요. 샵 이름·메뉴 이름으로 찾을 수 있어요.`,
    };
  }
  if (place === 'map') {
    return filtered
      ? {
          title: '고른 필터에 맞는 매물이 이 지역에 없어요',
          description: `필터를 바꾸거나 지도를 옮겨 보세요. ${WATCH_AREA}`,
        }
      : {
          title: '이 지역에 지금 올라온 매물이 없어요',
          description: `지도를 옮겨 보세요. ${WATCH_AREA}`,
        };
  }
  return filtered
    ? {
        title: '고른 필터에 맞는 매물이 없어요',
        description: '필터를 바꾸거나 다른 동네를 골라 보세요.',
      }
    : {
        title: '이 동네에 지금 올라온 매물이 없어요',
        description: '다른 동네를 골라 보세요.',
      };
}
