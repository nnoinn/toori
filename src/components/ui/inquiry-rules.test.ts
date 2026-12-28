// 문의하기 공통 부품(쓰기 창·내 문의 목록·상세)의 규칙과 문구 (C-109·S-413, 연결 31 #719).
// 기댓값의 근거: docs/stage3-spec.md C-109 "내용은 1~2,000자, 사진은 3장까지다", #719 실패 코드(로그인·계정·예약·사진 경로),
// 신고하기(C-311)와 같은 실패 뒤 할 일(로그인은 로그인 화면, 계정 없음은 가입 화면)

import { describe, expect, it } from 'vitest';

import { checkInquiryInput, INQUIRY_CATEGORIES } from '@/server/inquiries/rules';

import {
  fitInquiryPhoto,
  INQUIRY_PHOTO_HINT,
  INQUIRY_STATUS_BADGE,
  inquiryAnsweredText,
  inquiryFailureStep,
  inquiryFormProblem,
  inquiryPhotoPick,
  inquiryReservationMissingText,
  inquiryReservationText,
  inquirySentText,
  inquirySubmitLabel,
  reachedInquiryBodyLimit,
} from './inquiry-rules';

// 기댓값 출처: C-109 "내용은 1~2,000자, 사진은 3장까지"
const BODY_MAX = 2000;
const customer = INQUIRY_CATEGORIES.customer;

describe('fitInquiryPhoto: 문의 사진을 줄일 크기(#1054)', () => {
  it('보통 사진은 샵 사진처럼 긴 변을 1,600에 맞춘다', () => {
    expect(fitInquiryPhoto(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitInquiryPhoto(3000, 4000)).toEqual({ width: 1200, height: 1600 });
  });

  it('세로로 긴 캡처는 폭을 800까지만 줄여 글자를 읽을 수 있다', () => {
    expect(fitInquiryPhoto(1080, 14000)).toEqual({ width: 800, height: 10370 });
    // 휴대폰 화면 한 장 캡처
    expect(fitInquiryPhoto(1080, 2400)).toEqual({ width: 800, height: 1778 });
    // 가로로 긴 사진도 같다
    expect(fitInquiryPhoto(6000, 1000)).toEqual({ width: 4800, height: 800 });
  });

  it('아주 긴 캡처는 아이폰 브라우저가 그릴 수 있는 크기(약 1,677만 칸)를 넘지 않는다', () => {
    for (const [width, height] of [
      [1080, 30000],
      [1440, 40000],
      [20000, 1000],
    ]) {
      const fit = fitInquiryPhoto(width, height);
      expect(fit.width * fit.height).toBeLessThan(16_777_216);
      expect(Math.max(fit.width, fit.height)).toBeLessThanOrEqual(16_000);
      expect(fit.width / fit.height).toBeCloseTo(width / height, 2);
    }
  });

  it('폭 800까지 줄여도 넓이가 1,000만 칸을 넘으면 거기까지 더 줄인다', () => {
    expect(fitInquiryPhoto(1000, 18000)).toEqual({ width: 745, height: 13416 });
  });

  it('작은 사진은 키우지 않는다', () => {
    expect(fitInquiryPhoto(600, 800)).toEqual({ width: 600, height: 800 });
    expect(fitInquiryPhoto(400, 1500)).toEqual({ width: 400, height: 1500 });
  });
});

describe('inquiryFormProblem: [보내기]를 눌렀을 때 서버에 묻기 전에 막는 것', () => {
  it('유형을 고르지 않았거나 넘겨받은 목록에 없는 유형이면 CATEGORY', () => {
    expect(inquiryFormProblem({ categories: customer, category: null, body: '문의' })).toBe(
      'CATEGORY',
    );
    // 원장님 유형(입점·가입)은 고객 쓰기 창에서 고를 수 없다
    expect(inquiryFormProblem({ categories: customer, category: 'onboarding', body: '문의' })).toBe(
      'CATEGORY',
    );
    expect(inquiryFormProblem({ categories: customer, category: 'bug', body: '문의' })).toBeNull();
  });

  it('내용이 비었거나 빈칸·줄바꿈만 있으면 BODY_REQUIRED', () => {
    expect(inquiryFormProblem({ categories: customer, category: 'bug', body: '' })).toBe(
      'BODY_REQUIRED',
    );
    expect(inquiryFormProblem({ categories: customer, category: 'bug', body: ' \n\t ' })).toBe(
      'BODY_REQUIRED',
    );
  });

  it('앞뒤 빈칸을 뺀 글자 수로 2,000자까지 받고, 2,001자부터 BODY_TOO_LONG', () => {
    const exact = '가'.repeat(BODY_MAX);
    expect(inquiryFormProblem({ categories: customer, category: 'bug', body: exact })).toBeNull();
    expect(
      inquiryFormProblem({ categories: customer, category: 'bug', body: `  ${exact}\n` }),
    ).toBeNull();
    expect(inquiryFormProblem({ categories: customer, category: 'bug', body: `${exact}가` })).toBe(
      'BODY_TOO_LONG',
    );
  });

  it('이모지처럼 두 칸짜리 글자도 한 글자로 센다(서버와 같다)', () => {
    expect(
      inquiryFormProblem({ categories: customer, category: 'bug', body: '😀'.repeat(BODY_MAX) }),
    ).toBeNull();
    expect(
      inquiryFormProblem({
        categories: customer,
        category: 'bug',
        body: '😀'.repeat(BODY_MAX + 1),
      }),
    ).toBe('BODY_TOO_LONG');
  });

  it('서버 입력 검사(checkInquiryInput)와 같은 결과를 낸다(고객·원장님 목록 모두)', () => {
    const bodies = ['', '   ', '문의', ` ${'나'.repeat(BODY_MAX)} `, '나'.repeat(BODY_MAX + 1)];
    for (const accountType of ['customer', 'owner'] as const) {
      const categories = INQUIRY_CATEGORIES[accountType];
      for (const category of [null, 'how_to', 'onboarding', 'bug', 'nope']) {
        for (const body of bodies) {
          const server = checkInquiryInput(accountType, { category, body, photoPaths: [] });
          expect(inquiryFormProblem({ categories, category, body })).toBe(
            server.ok ? null : server.problem,
          );
        }
      }
    }
  });
});

describe('reachedInquiryBodyLimit: 상한에 닿았을 때만 안내를 보여 준다', () => {
  it('1,999자는 아니고 2,000자에 닿으면 참', () => {
    expect(reachedInquiryBodyLimit('a'.repeat(BODY_MAX - 1))).toBe(false);
    expect(reachedInquiryBodyLimit('a'.repeat(BODY_MAX))).toBe(true);
  });
});

describe('inquiryPhotoPick: 사진은 3장까지', () => {
  it('붙인 사진과 합쳐 3장까지만 받고 넘친 장수를 알려 준다', () => {
    expect(inquiryPhotoPick(['a', 'b'], 0)).toEqual({ take: ['a', 'b'], overflow: 0 });
    expect(inquiryPhotoPick(['a', 'b', 'c'], 0)).toEqual({ take: ['a', 'b', 'c'], overflow: 0 });
    expect(inquiryPhotoPick(['a', 'b', 'c', 'd', 'e'], 0)).toEqual({
      take: ['a', 'b', 'c'],
      overflow: 2,
    });
    expect(inquiryPhotoPick(['a', 'b', 'c'], 1)).toEqual({ take: ['a', 'b'], overflow: 1 });
  });

  it('이미 3장이면 하나도 받지 않는다', () => {
    expect(inquiryPhotoPick(['a'], 3)).toEqual({ take: [], overflow: 1 });
    expect(inquiryPhotoPick([], 3)).toEqual({ take: [], overflow: 0 });
  });

  it('안내 문구에 상한(3장)이 들어간다', () => {
    expect(INQUIRY_PHOTO_HINT).toContain('3장까지');
  });
});

describe('inquiryFailureStep: [보내기] 실패 뒤 할 일', () => {
  it('로그인이 풀렸거나 운영자 모드면 로그인 화면으로', () => {
    expect(inquiryFailureStep('UNAUTHENTICATED', '로그인이 필요해요')).toEqual({ kind: 'login' });
    expect(inquiryFailureStep('WRONG_MODE', '고객 계정으로 바꿔서 이용해 주세요')).toEqual({
      kind: 'login',
    });
  });

  it('그 계정이 없으면(고객 약관 동의 전, 원장님 가입 전) 가입 화면으로', () => {
    expect(inquiryFailureStep('NO_CUSTOMER_ACCOUNT', '약관 동의 후 이용할 수 있어요')).toEqual({
      kind: 'join',
    });
    expect(inquiryFailureStep('NO_OWNER_ACCOUNT', '원장님 가입을 먼저 해 주세요')).toEqual({
      kind: 'join',
    });
  });

  it('관련 예약을 찾을 수 없으면 예약을 떼고, 사진 경로가 틀리면 사진을 비우고 서버 문구를 보여 준다', () => {
    expect(inquiryFailureStep('RESERVATION_NOT_FOUND', '그 예약을 찾을 수 없어요')).toEqual({
      kind: 'reservation',
      message: '그 예약을 찾을 수 없어요',
    });
    expect(inquiryFailureStep('INVALID_PATH', '올린 파일을 다시 올려 주세요')).toEqual({
      kind: 'photos',
      message: '올린 파일을 다시 올려 주세요',
    });
  });

  it('그 밖에는 서버 문구를 그대로, 문구가 없으면 저장 실패 문구를 보여 준다', () => {
    expect(inquiryFailureStep('INVALID_INPUT', '내용을 적어 주세요')).toEqual({
      kind: 'message',
      message: '내용을 적어 주세요',
    });
    expect(inquiryFailureStep('SOMETHING_NEW', '')).toEqual({
      kind: 'message',
      message: '문의를 보내지 못했어요. 잠시 후 다시 시도해 주세요',
    });
  });
});

describe('inquirySubmitLabel: [보내기] 버튼 글자', () => {
  it('처음에는 "보내기", 사진을 올리는 중이면 "사진 올리는 중…"', () => {
    expect(inquirySubmitLabel({ sent: false, sending: false, uploading: false })).toBe('보내기');
    expect(inquirySubmitLabel({ sent: false, sending: false, uploading: true })).toBe(
      '사진 올리는 중…',
    );
  });

  it('보내는 중이면 "보내는 중…"', () => {
    expect(inquirySubmitLabel({ sent: false, sending: true, uploading: false })).toBe('보내는 중…');
  });

  it('보냈으면 상세로 넘어가는 동안(아직 보내는 중으로 잡혀도) "보냈어요"(#752 리뷰)', () => {
    expect(inquirySubmitLabel({ sent: true, sending: true, uploading: false })).toBe('보냈어요');
    expect(inquirySubmitLabel({ sent: true, sending: false, uploading: false })).toBe('보냈어요');
  });
});

describe('문구', () => {
  // 한국 시간 12/5(토) 15:00
  const startAt = new Date('2026-12-05T06:00:00.000Z');

  it('관련 예약은 "샵 · 시작 시각(한국 시간) · 서비스" 한 줄', () => {
    expect(inquiryReservationText({ shopName: '샘플 헤어', startAt, menuName: '커트' })).toBe(
      '샘플 헤어 · 12/5(토) 15:00 · 커트',
    );
  });

  it('붙일 수 없는 예약이면 예약 없이 보낼 수 있다고 알린다', () => {
    expect(inquiryReservationMissingText('그 예약을 찾을 수 없어요')).toBe(
      '그 예약을 찾을 수 없어요. 예약 없이 보낼 수 있어요.',
    );
  });

  it('보낸 시각·답변한 시각은 한국 시간', () => {
    // 한국 시간 12/4(금) 23:49
    expect(inquirySentText(new Date('2026-12-04T14:49:00.000Z'))).toBe('12/4(금) 23:49에 보냈어요');
    expect(inquiryAnsweredText(new Date('2026-12-05T00:30:00.000Z'))).toBe(
      '12/5(토) 09:30에 답변했어요',
    );
  });

  it('상태 배지: 답변을 기다리면 회색, 답변이 오면 연한 초록', () => {
    expect(INQUIRY_STATUS_BADGE).toEqual({ open: 'muted', answered: 'soft' });
  });
});
