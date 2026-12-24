// 디자이너·매니저의 내 계정 문구와 나가기 결과. 기댓값의 근거는 docs/stage3-spec.md S-415 '나가기'와 '연결이 끝난 뒤',
// 기술 가이드 연결 34(leaveShop, NO_SHOP)

import { describe, expect, it } from 'vitest';

import { fail, ok } from '@/lib/result';

import { AFTER_LEAVE_PATH, afterLeave, leaveEffectLines, staffRoleLine } from './leave-rules';

describe('staffRoleLine', () => {
  it('디자이너, 매니저, 디자이너이면서 매니저를 나눠 보여 준다', () => {
    const shopName = '샘플 헤어 본오';
    expect(staffRoleLine({ shopName, designerName: '지수', isManager: false })).toBe(
      '샘플 헤어 본오에 디자이너로 들어와 있어요',
    );
    expect(staffRoleLine({ shopName, designerName: null, isManager: true })).toBe(
      '샘플 헤어 본오에 매니저로 들어와 있어요',
    );
    expect(staffRoleLine({ shopName, designerName: '유나', isManager: true })).toBe(
      '샘플 헤어 본오에 디자이너이자 매니저로 들어와 있어요',
    );
  });
});

describe('leaveEffectLines', () => {
  it('못 보게 되는 것, 지워지는 알림, 원장님 알림, 다시 들어오는 방법을 모두 알린다', () => {
    const lines = leaveEffectLines('지수').join('\n');
    expect(lines).toContain('손님 정보를 볼 수 없어요');
    expect(lines).toContain('알림함에서 지워져요');
    expect(lines).toContain('원장님에게 나갔다는 알림');
    expect(lines).toContain('새 초대 링크');
  });

  it('디자이너면 내 디자이너와 매물·예약이 샵에 남는다고, 매니저만이면 디자이너 말 없이 알린다', () => {
    expect(leaveEffectLines('지수')).toContain(
      '지수 디자이너와 매물·예약은 샵에 남고, 원장님이 이어서 관리해요.',
    );
    const managerLines = leaveEffectLines(null);
    expect(managerLines).toContain('매물과 예약은 샵에 그대로 남아요.');
    expect(managerLines.join('\n')).not.toContain('디자이너');
  });
});

describe('afterLeave', () => {
  it('나갔으면 원장님 화면 주소로 보낸다(샵이 없어서 고르는 화면이 나온다)', () => {
    expect(afterLeave(ok(null))).toEqual({ kind: 'done' });
    expect(AFTER_LEAVE_PATH).toBe('/owner');
  });

  it('그사이 원장님이 먼저 내보냈으면(NO_SHOP) 이미 나간 것으로 본다', () => {
    expect(afterLeave(fail('NO_SHOP', '연결된 샵이 없어요'))).toEqual({ kind: 'done' });
  });

  it('그 밖의 실패는 받은 문구를 그대로 보여 준다', () => {
    expect(afterLeave(fail('LOGIN_REQUIRED', '로그인해 주세요'))).toEqual({
      kind: 'error',
      message: '로그인해 주세요',
    });
  });
});
