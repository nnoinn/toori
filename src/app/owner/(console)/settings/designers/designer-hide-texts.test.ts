import { describe, expect, it } from 'vitest';

import type { DesignerHideCounts } from '@/server/designers/hide';

import {
  closeSummary,
  hiddenNotice,
  hideEffectLines,
  holdingNotice,
  linkedAccountNotice,
  shownNotice,
} from './designer-hide-texts';

const NONE: DesignerHideCounts = {
  menus: 0,
  closedSlots: 0,
  closedWindows: 0,
  trimmedWindows: 0,
  holdingSlots: 0,
  reserved: 0,
};

describe('디자이너 숨기기 창 문구 (S-414)', () => {
  it('같이 숨기는 메뉴와 남는 예약을 0개인 것은 빼고 보여 준다', () => {
    expect(hideEffectLines(NONE)).toEqual([]);
    expect(hideEffectLines({ ...NONE, menus: 2, reserved: 3 })).toEqual([
      '이 디자이너의 메뉴 2개도 같이 숨겨요. 다른 디자이너가 맡으면 메뉴에서 디자이너를 바꿔 다시 켜 주세요.',
      '이미 예약된 3건은 그대로 남아요.',
    ]);
  });

  it('[모두 마감]이면 마감할 매물·시간대와 이 디자이너 서비스만 빼는 시간대를 알려 준다', () => {
    expect(closeSummary({ ...NONE, closedSlots: 2 })).toBe('매물 2개를 마감해요');
    expect(closeSummary({ ...NONE, closedSlots: 2, closedWindows: 1 })).toBe(
      '매물 2개와 시간대 1개를 마감해요',
    );
    expect(closeSummary({ ...NONE, closedSlots: 1, trimmedWindows: 1 })).toBe(
      '매물 1개를 마감하고, 다른 디자이너 서비스가 같이 든 시간대 1개에서는 이 디자이너 서비스만 빼요',
    );
    expect(closeSummary({ ...NONE, trimmedWindows: 2 })).toBe(
      '다른 디자이너 서비스가 같이 든 시간대 2개에서는 이 디자이너 서비스만 빼요',
    );
  });

  it('손님이 결제 중인 매물이 있을 때만 직접 마감 안내를 보여 준다(12/19)', () => {
    expect(holdingNotice(NONE)).toBeNull();
    expect(holdingNotice({ holdingSlots: 1 })).toBe(
      '손님이 결제 중인 매물 1개는 결제가 끝나지 않으면 직접 마감해 주세요.',
    );
  });

  it('숨긴 뒤와 다시 보이게 한 뒤 안내', () => {
    expect(hiddenNotice('민지', NONE)).toBe('민지 디자이너를 숨겼어요.');
    expect(hiddenNotice('민지', { ...NONE, holdingSlots: 2 })).toBe(
      '민지 디자이너를 숨겼어요. 손님이 결제 중인 매물 2개는 결제가 끝나지 않으면 직접 마감해 주세요.',
    );
    expect(shownNotice('민지')).toBe(
      '민지 디자이너를 다시 보이게 했어요. 메뉴는 메뉴 화면에서 하나씩 켜 주세요.',
    );
  });
});

describe('linkedAccountNotice', () => {
  it('계정이 연결된 디자이너를 숨기면 그 계정의 연결도 끝난다고 알린다', () => {
    expect(linkedAccountNotice('김민지')).toBe(
      '김민지님 계정의 연결도 끝나요. 다시 쓰려면 새로 초대해야 해요.',
    );
  });

  it('연결된 계정이 없으면 알리지 않는다', () => {
    expect(linkedAccountNotice(null)).toBeNull();
    expect(linkedAccountNotice(undefined)).toBeNull();
  });

  it('계정 이름이 비어 있어도 연결이 끝난다고 알린다', () => {
    expect(linkedAccountNotice(' ')).toBe(
      '연결된 계정의 연결도 끝나요. 다시 쓰려면 새로 초대해야 해요.',
    );
  });
});
