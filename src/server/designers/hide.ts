// 디자이너 숨기기에서 화면('use client')과 서버가 같이 쓰는 값·문구 (S-414, 연결 33). DB를 부르지 않는다.

/** 판매 전 매물을 어떻게 할지: [모두 마감](🟡 기본) / [그대로 두기] */
export const HIDE_LISTINGS = ['close', 'keep'] as const;
export type HideListings = (typeof HIDE_LISTINGS)[number];

export const isHideListings = (value: unknown): value is HideListings =>
  (HIDE_LISTINGS as readonly unknown[]).includes(value);

/** 숨기기 미리보기의 수. 숨긴 뒤에는 실제로 한 일의 수다([그대로 두기]면 마감한 수 셋이 0) */
export type DesignerHideCounts = {
  /** 같이 숨기는 메뉴 */
  menus: number;
  /** 마감하는 한 시술 매물 */
  closedSlots: number;
  /** 통째로 마감하는 시간대 */
  closedWindows: number;
  /** 다른 디자이너의 서비스가 남아서 이 디자이너의 서비스만 빼는 시간대 */
  trimmedWindows: number;
  /** 손님이 결제 중이라 남기는 한 시술 매물. 결제하지 않으면 다시 팔리므로 원장님이 따로 마감해야 한다 */
  holdingSlots: number;
  /** 그대로 남는 앞으로의 예약 */
  reserved: number;
};

/** 판매 전 매물이 있어서 [모두 마감]과 [그대로 두기] 중 고르는 창을 보여 줄지 */
export function hasUnsoldListings(counts: DesignerHideCounts): boolean {
  return counts.closedSlots + counts.closedWindows + counts.trimmedWindows > 0;
}

export const DESIGNER_HIDE_ERRORS = {
  NOT_FOUND: '디자이너를 찾을 수 없어요. 새로고침해 주세요',
  INVALID_LISTINGS: '판매 전 매물을 어떻게 할지 골라 주세요',
  NAME_TAKEN:
    '같은 이름의 디자이너가 이미 있어서 다시 보이게 할 수 없어요. 그 디자이너의 이름을 먼저 바꿔 주세요',
  MENU_OF_HIDDEN:
    '숨긴 디자이너의 메뉴예요. 메뉴의 디자이너를 바꾸거나 설정 > 디자이너에서 다시 보이게 한 뒤 켜 주세요',
} as const;
