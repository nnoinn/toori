import { describe, expect, it } from 'vitest';

import type { DesignerHideCounts } from '@/server/designers/hide';

import {
  hideDesignerLabel,
  managerChangedNotice,
  managerControl,
  needsListingsChoice,
  removeDialogTitle,
  removedNotice,
  removeEffectLines,
  removeInput,
} from './member-manage';

const NONE: DesignerHideCounts = {
  menus: 0,
  closedSlots: 0,
  closedWindows: 0,
  trimmedWindows: 0,
  holdingSlots: 0,
  reserved: 0,
};

describe('연결된 계정의 매니저 칸 (S-415 매니저 주기·빼기)', () => {
  it('원장님 줄은 아무것도 두지 않고, 디자이너가 연결된 계정은 스위치, 디자이너가 없는 매니저는 잠근다', () => {
    expect(managerControl({ role: 'owner', designer: null })).toBe('none');
    expect(managerControl({ role: 'designer', designer: { id: 'd1', name: '지수' } })).toBe(
      'switch',
    );
    expect(managerControl({ role: 'manager', designer: { id: 'd1', name: '지수' } })).toBe(
      'switch',
    );
    expect(managerControl({ role: 'manager', designer: null })).toBe('managerOnly');
  });

  it('켜고 끈 뒤 안내는 다음 화면부터 바뀌는 것을 알린다', () => {
    expect(managerChangedNotice('한지수', true)).toBe(
      '한지수님에게 매니저를 줬어요. 다음 화면부터 샵 전체를 다룰 수 있어요.',
    );
    expect(managerChangedNotice('한지수', false)).toBe(
      '한지수님의 매니저를 뺐어요. 다음 화면부터 자기 디자이너의 매물·예약만 다뤄요.',
    );
  });
});

describe('내보내기 확인 창 (S-415 내보내기)', () => {
  it('창 이름과 디자이너도 숨기기 체크칸 이름', () => {
    expect(removeDialogTitle('한지수')).toBe('한지수님 내보내기');
    expect(hideDesignerLabel('지수')).toBe('지수 디자이너도 숨기기(샵을 그만둔 경우)');
  });

  it('디자이너가 없는 매니저는 막히는 것·예약·다시 초대만 알린다', () => {
    expect(removeEffectLines('윤가람', null, true)).toEqual([
      '윤가람님은 바로 이 샵의 화면을 쓸 수 없고, 내보냈다는 알림을 받아요.',
      '이미 예약된 매물은 그대로 남고, 원장님·매니저가 이어서 처리해요.',
      '같은 사람을 새 초대 링크로 다시 초대할 수 있어요.',
    ]);
  });

  it('디자이너도 숨기면 같이 숨기는 메뉴를 알리고, 끄면 메뉴 줄을 뺀다. 예약 수는 숨기기와 상관없이 보여 준다', () => {
    const counts = { ...NONE, menus: 2, reserved: 3 };
    expect(removeEffectLines('한지수', counts, true)).toEqual([
      '한지수님은 바로 이 샵의 화면을 쓸 수 없고, 내보냈다는 알림을 받아요.',
      '이 디자이너의 메뉴 2개도 같이 숨겨요. 다른 디자이너가 맡으면 메뉴에서 디자이너를 바꿔 다시 켜 주세요.',
      '이미 예약된 3건은 그대로 남고, 원장님·매니저가 이어서 처리해요.',
      '같은 사람을 새 초대 링크로 다시 초대할 수 있어요.',
    ]);
    expect(removeEffectLines('한지수', counts, false)).toEqual([
      '한지수님은 바로 이 샵의 화면을 쓸 수 없고, 내보냈다는 알림을 받아요.',
      '이미 예약된 3건은 그대로 남고, 원장님·매니저가 이어서 처리해요.',
      '같은 사람을 새 초대 링크로 다시 초대할 수 있어요.',
    ]);
  });

  it('판매 전 매물 고르기는 디자이너도 숨기고 판매 전 매물이 있을 때만 보인다', () => {
    const unsold = { ...NONE, closedSlots: 1 };
    expect(needsListingsChoice(unsold, true)).toBe(true);
    expect(needsListingsChoice({ ...NONE, trimmedWindows: 1 }, true)).toBe(true);
    expect(needsListingsChoice(unsold, false)).toBe(false);
    expect(needsListingsChoice(NONE, true)).toBe(false);
    expect(needsListingsChoice(null, true)).toBe(false);
  });

  it('서버에 넘기는 값: 숨길 디자이너가 없거나 끄면 숨기지 않고, 판매 전 매물이 있을 때만 고른 값을 넘긴다', () => {
    const unsold = { ...NONE, closedWindows: 1 };
    expect(removeInput(null, true, 'keep')).toEqual({ hideDesigner: false });
    expect(removeInput(unsold, false, 'keep')).toEqual({ hideDesigner: false });
    expect(removeInput(NONE, true, 'keep')).toEqual({ hideDesigner: true });
    expect(removeInput(unsold, true, 'keep')).toEqual({ hideDesigner: true, listings: 'keep' });
    expect(removeInput(unsold, true, 'close')).toEqual({ hideDesigner: true, listings: 'close' });
  });

  it('내보낸 뒤 안내: 디자이너도 숨겼으면 같이 알리고, 결제 중이라 남긴 매물은 직접 마감하라고 한다', () => {
    expect(removedNotice('윤가람', null)).toBe('윤가람님을 내보냈어요.');
    expect(removedNotice('한지수', { designerName: '지수', counts: NONE })).toBe(
      '한지수님을 내보냈어요. 지수 디자이너도 숨겼어요.',
    );
    expect(
      removedNotice('한지수', { designerName: '지수', counts: { ...NONE, holdingSlots: 1 } }),
    ).toBe(
      '한지수님을 내보냈어요. 지수 디자이너도 숨겼어요. 손님이 결제 중인 매물 1개는 결제가 끝나지 않으면 직접 마감해 주세요.',
    );
  });
});
