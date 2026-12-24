// 대시보드의 "○○님이 나갔어요. 디자이너를 숨길까요?" 안내에서 [그대로 두기]를 기억하는 방법.
// 근거는 docs/stage3-spec.md S-415 '나가기'(원장님이 정한다)와 '내보내기'(같은 사람을 다시 초대할 수 있다)

import { describe, expect, it } from 'vitest';

import {
  designersToAsk,
  keptDesignersKey,
  leftDesignerTitle,
  type LeftDesignerItem,
  withKept,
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

describe('leftDesignerTitle', () => {
  it('명세 문구 그대로다', () => {
    expect(leftDesignerTitle('민지')).toBe('민지님이 나갔어요. 디자이너를 숨길까요?');
  });
});

describe('designersToAsk', () => {
  it('기록이 없거나 모양이 틀리면 모두 묻는다', () => {
    for (const raw of [null, '', '{', '{"a":1}', '[1,2]']) {
      expect(designersToAsk([MINJI, JISU], raw)).toEqual([MINJI, JISU]);
    }
  });

  it('[그대로 두기]를 누른 디자이너만 묻지 않는다', () => {
    const raw = withKept(null, MINJI, [MINJI, JISU]);
    expect(designersToAsk([MINJI, JISU], raw)).toEqual([JISU]);
  });

  it('다시 초대받아 들어왔다가 또 나가면 다시 묻는다', () => {
    const raw = withKept(null, MINJI, [MINJI]);
    const leftAgain = { ...MINJI, leftAt: '2026-12-30T01:00:00.000Z' };
    expect(designersToAsk([leftAgain], raw)).toEqual([leftAgain]);
  });
});

describe('withKept', () => {
  it('먼저 누른 것을 남기면서 더하고, 같은 것을 두 번 넣지 않는다', () => {
    const current = [MINJI, JISU];
    const raw = withKept(withKept(withKept(null, MINJI, current), JISU, current), JISU, current);
    expect(designersToAsk(current, raw)).toEqual([]);
    expect(JSON.parse(raw)).toHaveLength(2);
  });

  it('이제 안내할 일이 없는 예전 기록은 버린다', () => {
    const raw = withKept(withKept(null, MINJI, [MINJI]), JISU, [JISU]);
    expect(JSON.parse(raw)).toHaveLength(1);
  });
});

describe('keptDesignersKey', () => {
  it('샵마다 다르다', () => {
    expect(keptDesignersKey('s1')).not.toBe(keptDesignersKey('s2'));
  });
});
