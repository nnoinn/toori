import { describe, expect, it } from 'vitest';

import { saveErrorStatus } from './save-status';

const NOT_MASKED = '[홈택스]에서 [사업자등록증]을 다시 발급해서 올려 주세요.';

describe('saveErrorStatus', () => {
  it('등록증 칸 아래에 같은 문구가 보이면 [저장] 옆 문구는 숨기고 화면 읽기 프로그램만 읽게 한다', () => {
    expect(
      saveErrorStatus({ message: NOT_MASKED, fieldErrors: { businessDocPath: NOT_MASKED } }),
    ).toEqual({ kind: 'error', text: NOT_MASKED, srOnly: true });
  });

  it('칸 아래 문구와 다르면(입력 확인 안내) [저장] 옆에 그대로 보여 준다', () => {
    expect(
      saveErrorStatus({
        message: '입력한 내용을 다시 확인해 주세요',
        fieldErrors: { businessName: '상호를 입력해 주세요' },
      }),
    ).toEqual({ kind: 'error', text: '입력한 내용을 다시 확인해 주세요', srOnly: false });
  });

  it('칸 오류가 없는 실패(국세청 확인 등)도 [저장] 옆에 보여 준다', () => {
    expect(saveErrorStatus({ message: '국세청 확인에 실패했어요' })).toEqual({
      kind: 'error',
      text: '국세청 확인에 실패했어요',
      srOnly: false,
    });
  });
});
