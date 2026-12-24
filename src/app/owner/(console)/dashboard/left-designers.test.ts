// 대시보드의 "○○님이 나갔어요" 안내의 문구와 [닫기]를 기억하는 방법.
// 근거는 docs/stage3-spec.md S-415 '나가기'(원장님이 정한다)와 '내보내기'(같은 사람을 다시 초대할 수 있다)

import { describe, expect, it } from 'vitest';

import {
  designersToShow,
  closedDesignersKey,
  LEFT_DESIGNER_TEXT,
  leftDesignerKept,
  leftDesignerTitle,
  type LeftDesignerItem,
  withClosed,
} from './left-designers';

const MINJI: LeftDesignerItem = {
  designerId: 'd1',
  designerName: '민지',
  leftAt: '2026-12-24T01:00:00.000Z',
};
const JISU: LeftDesignerItem = {
  designerId: 'd2',
  designerName: '지수',
  leftAt: '2026-12-24T02:00:00.000Z',
};

describe('안내 문구', () => {
  it('나간 것과 매물·예약이 그대로인 것만 알리고, 숨길지 묻지 않는다', () => {
    expect(leftDesignerTitle('민지')).toBe('민지님이 나갔어요');
    expect(leftDesignerKept('민지')).toBe(
      '민지 디자이너의 매물과 예약은 그대로 있고, 원장님이 이어서 관리하면 돼요.',
    );
    const { hideBefore, hideLink, hideAfter } = LEFT_DESIGNER_TEXT;
    expect(`${hideBefore} ${hideLink}${hideAfter}`).toBe(
      '손님 화면에서 빼려면 매장 설정 > 디자이너에서 숨겨 주세요.',
    );
  });
});

describe('designersToShow', () => {
  it('기록이 없거나 모양이 틀리면 모두 보여 준다', () => {
    for (const raw of [null, '', '{', '{"a":1}', '[1,2]']) {
      expect(designersToShow([MINJI, JISU], raw)).toEqual([MINJI, JISU]);
    }
  });

  it('[닫기]를 누른 디자이너만 보이지 않는다', () => {
    const raw = withClosed(null, MINJI, [MINJI, JISU]);
    expect(designersToShow([MINJI, JISU], raw)).toEqual([JISU]);
  });

  it('다시 초대받아 들어왔다가 또 나가면 다시 보여 준다', () => {
    const raw = withClosed(null, MINJI, [MINJI]);
    const leftAgain = { ...MINJI, leftAt: '2026-12-30T01:00:00.000Z' };
    expect(designersToShow([leftAgain], raw)).toEqual([leftAgain]);
  });
});

describe('withClosed', () => {
  it('먼저 누른 것을 남기면서 더하고, 같은 것을 두 번 넣지 않는다', () => {
    const current = [MINJI, JISU];
    const raw = withClosed(
      withClosed(withClosed(null, MINJI, current), JISU, current),
      JISU,
      current,
    );
    expect(designersToShow(current, raw)).toEqual([]);
    expect(JSON.parse(raw)).toHaveLength(2);
  });

  it('이제 안내할 일이 없는 예전 기록은 버린다', () => {
    const raw = withClosed(withClosed(null, MINJI, [MINJI]), JISU, [JISU]);
    expect(JSON.parse(raw)).toHaveLength(1);
  });
});

describe('closedDesignersKey', () => {
  it('샵마다 다르다', () => {
    expect(closedDesignersKey('s1')).not.toBe(closedDesignersKey('s2'));
  });
});
