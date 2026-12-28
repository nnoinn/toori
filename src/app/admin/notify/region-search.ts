// 알림 보내기에서 지역을 이름으로 찾는 규칙(#1075 ⑥). 운영자 목록 검색(../search-condition.ts)과 같이 찾는다:
// 띄어쓰기는 보지 않고, 띄어 쓴 낱말은 모두 맞아야 한다. 시·도 이름으로도 찾는다. 예: '경기', '안산', '안산 상록'

export type RegionOption = {
  code: string;
  /** 화면에 보여 줄 이름. 예: 안산시 상록구, 부산광역시 중구 */
  name: string;
  /** 시·도 이름. 예: 경기도 */
  sido: string;
  /** 그 지역에 있는 사람 수(고객은 관심 동네, 원장님은 샵 지역) */
  count: number;
};

/** 적은 말에 맞는 지역을 모두 돌려준다(순서는 그대로). 아직 적지 않았으면 아무것도 돌려주지 않는다 */
export function findRegionOptions(options: readonly RegionOption[], query: string): RegionOption[] {
  const words = query.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return options.filter((option) => {
    const text = `${option.sido}${option.name}`.replace(/\s+/g, '');
    return words.every((word) => text.includes(word));
  });
}
