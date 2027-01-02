// 계산 함수가 없는 정책값이 CLAUDE.md 핵심 비즈니스 규칙·#48 확정본과 같은지 확인한다.
// 값을 바꿔야 하면 #48에 먼저 알리고 이 테스트도 같이 고친다.

import { describe, expect, it } from 'vitest';

import { TERMS_TYPES } from '@/db/schema/accounts';

import { ADMIN_REASON_LIMIT, STUCK_CANCEL_MINUTES, STUCK_ORDER_MINUTES } from './admin';
import { BANK_CODES, BANKS } from './banks';
import { DESIGNER_NAME_MAX } from './designer-name';
import {
  EXTRA_OPTION_AMOUNT_MAX,
  EXTRA_OPTION_AMOUNT_MIN,
  EXTRA_OPTION_AMOUNT_STEP,
  EXTRA_OPTION_GROUP_MAX,
  EXTRA_OPTION_NAME_MAX,
  EXTRA_OPTIONS_PER_MENU,
} from './extra-options';
import {
  CRON_FAILURE_ALERT_COUNT,
  CRON_RUN_KEEP_DAYS,
  CRON_RUN_TIMEOUT_MINUTES,
  CRON_STALE_MINUTES,
} from './cron';
import { PRICE_FILTER_RANGES, TIME_FILTER_RANGES } from './filters';
import {
  ALERT_CONDITION_MAX,
  INTEREST_DIGEST_HOUR,
  MARKETING_CONSENT_RECHECK_MONTHS,
  AUTO_REFRESH_SECONDS,
  NOTIFICATION_CHECK_SECONDS,
  NOTIFICATION_INBOX_DAYS,
  NOTIFICATION_TOAST_SECONDS,
  PUSH_QUIET_HOURS,
  REMINDER_MINUTES_BEFORE,
} from './notifications';
import {
  COUPON_VALID_DAYS,
  couponExpiresAt,
  OWNER_FAULT_COUPON_AMOUNT,
  OWNER_FAULT_PENALTY_AMOUNT,
} from './owner-fault';
import {
  NOTICE_BANNER_DAYS_DEFAULT,
  NOTICE_BANNER_DAYS_MAX,
  NOTICE_BANNER_DAYS_MIN,
  NOTICE_BODY_MAX,
  NOTICE_DISMISSED_KEEP,
  NOTICE_INBOX_PREVIEW_MAX,
  NOTICE_TITLE_MAX,
} from './notices';
import { NO_SHOW_PENALTY_RATE, REFUND_BANDS } from './refund';
import {
  ADVANCE_LISTING_DAYS,
  BOOKING_CLOSE_MINUTES,
  bookingCutoff,
  HOLD_MINUTES,
  ORDER_SWEEP_BATCH,
  MENU_DURATION_STEP_MINUTES,
  NON_REFUNDABLE_WITHIN_HOURS,
  PUBLISH_WINDOW_HOURS,
  SLOT_START_STEP_MINUTES,
  STALE_CANCEL_MINUTES,
  STALE_ORDER_MINUTES,
} from './slot-time';
import { CHECKOUT_CONSENT_VERSIONS, TERMS_VERSIONS } from './terms';
import {
  BUSINESS_DOC_ALLOWED_TYPES,
  BUSINESS_DOC_KEEP_DAYS,
  BUSINESS_DOC_REVIEW_WAIT_MINUTES,
  BUSINESS_DOC_URL_TTL_SECONDS,
  BUSINESS_DOC_WAIT_DAYS,
  BUSINESS_DOC_WAIT_RETRY_HOURS,
  SHOP_IMAGE_KEEP_DAYS,
  UPLOAD_ALLOWED_TYPES,
  UPLOAD_MAX_BYTES,
} from './upload';
import { WEEKLY_SUGGEST_LOOKBACK_WEEKS, WEEKLY_SUGGEST_MAX_ITEMS } from './weekly-suggest';
import { INVITE_EXPIRY_DAYS } from './members';
import { WITHDRAWAL_RESTORE_DAYS } from './withdrawal';

describe('시간 (#48 1장)', () => {
  it('48시간 게시, 6시간 미만 환불 불가, 10분 홀딩, 시작 시각·소요 시간 30분 단위', () => {
    expect(PUBLISH_WINDOW_HOURS).toBe(48);
    expect(NON_REFUNDABLE_WITHIN_HOURS).toBe(6);
    expect(HOLD_MINUTES).toBe(10);
    expect(SLOT_START_STEP_MINUTES).toBe(30);
    expect(MENU_DURATION_STEP_MINUTES).toBe(30);
  });

  it('새 예약은 시작 20분 전까지만 받고, 결제 시간이 그 안에 끝난다(12/19 회의, #931)', () => {
    expect(BOOKING_CLOSE_MINUTES).toBe(20);
    expect(BOOKING_CLOSE_MINUTES).toBeGreaterThan(HOLD_MINUTES);
    expect(bookingCutoff(new Date('2026-12-21T13:40:00+09:00'))).toEqual(
      new Date('2026-12-21T14:00:00+09:00'),
    );
  });

  it('매물은 14일 뒤까지 미리 올린다(S-205, 11/3)', () => {
    expect(ADVANCE_LISTING_DAYS).toBe(14);
  });

  it('결제 대기 주문은 30분 뒤에 정리하고, 한 번에 20건까지', () => {
    expect(STALE_ORDER_MINUTES).toBe(30);
    expect(STALE_CANCEL_MINUTES).toBe(5);
    expect(ORDER_SWEEP_BATCH).toBe(20);
  });

  it('예약 작업 경고(#373 ⑥, 11/16): 늦음은 결제 정리·등록증 다시 가리기 30분·리마인드·조건 알림 15분·하루 작업 26시간·주간 작업 8일, 3번 이어서 실패, 10분 넘게 안 끝나면 멈춤, 기록 30일', () => {
    expect(CRON_STALE_MINUTES).toEqual({
      'payments-sweep': 30,
      reminders: 15,
      'settlement-batch': 26 * 60,
      'slot-digest': 26 * 60,
      // 주간 매물 권유(S-411, #626)는 일주일 한 번이라 8일
      'weekly-suggest': 8 * 24 * 60,
      // 조건 알림(C-604, #750)은 리마인드처럼 5분마다라 15분
      'condition-alerts': 15,
      // 등록증 다시 가리기(#907)는 결제 정리처럼 10분마다라 30분
      'business-doc-waits': 30,
    });
    expect(CRON_FAILURE_ALERT_COUNT).toBe(3);
    expect(CRON_RUN_TIMEOUT_MINUTES).toBe(10);
    expect(CRON_RUN_KEEP_DAYS).toBe(30);
  });

  it('운영자 결제·환불 확인(#373 ①): 정리 작업이 세 번쯤 돌고도 남은 주문(60분)과 두세 번 돌고도 남은 환불(30분)', () => {
    expect(STUCK_ORDER_MINUTES).toBe(60);
    expect(STUCK_CANCEL_MINUTES).toBe(30);
    // 정리 대상이 된 뒤에야 꼬인 건으로 본다
    expect(STUCK_ORDER_MINUTES).toBeGreaterThan(STALE_ORDER_MINUTES);
    expect(STUCK_CANCEL_MINUTES).toBeGreaterThan(STALE_CANCEL_MINUTES);
    expect(ADMIN_REASON_LIMIT).toBe(1000);
  });
});

describe('환불 (#48 2장)', () => {
  it('24시간 이상 30%, 6시간 이상 50%, 그 미만 100%이고 남은 시간이 긴 구간부터 있다', () => {
    expect(REFUND_BANDS).toEqual([
      { minHoursLeft: 24, penaltyRate: 30 },
      { minHoursLeft: 6, penaltyRate: 50 },
      { minHoursLeft: 0, penaltyRate: 100 },
    ]);
  });

  it('환불 불가(100%) 구간이 시작되는 시간은 환불 불가 뱃지 기준과 같다', () => {
    const lastPartialBand = REFUND_BANDS.at(-2);
    expect(lastPartialBand?.minHoursLeft).toBe(NON_REFUNDABLE_WITHIN_HOURS);
    expect(REFUND_BANDS.at(-1)?.penaltyRate).toBe(100);
  });

  it('노쇼는 위약금 100%', () => {
    expect(NO_SHOW_PENALTY_RATE).toBe(100);
  });
});

describe('쿠폰·원장님 귀책 (#48 5장)', () => {
  it('쿠폰 3,000원·90일, 패널티 5,000원', () => {
    expect(OWNER_FAULT_COUPON_AMOUNT).toBe(3000);
    expect(COUPON_VALID_DAYS).toBe(90);
    expect(OWNER_FAULT_PENALTY_AMOUNT).toBe(5000);
  });

  // 12/19 회의(#931): 받은 시각과 상관없이 90일째 되는 날의 끝까지 쓴다
  it.each([
    ['낮에 받음', '2026-12-21T15:30:00+09:00', '2027-03-21T23:59:59+09:00'],
    ['0시에 받음', '2026-12-21T00:00:00+09:00', '2027-03-21T23:59:59+09:00'],
    ['밤 11시 59분에 받음', '2026-12-21T23:59:59+09:00', '2027-03-21T23:59:59+09:00'],
    ['한국은 다음 날, UTC는 전날', '2026-12-22T08:00:00+09:00', '2027-03-22T23:59:59+09:00'],
    ['윤년 2월을 지남', '2027-12-01T10:00:00+09:00', '2028-02-29T23:59:59+09:00'],
  ])('쿠폰 기한은 90일째 되는 날 23:59:59(한국 시간): %s', (_, issuedAt, expiresAt) => {
    expect(couponExpiresAt(new Date(issuedAt))).toEqual(new Date(expiresAt));
  });
});

describe('알림·동의 (#48 6장)', () => {
  it('리마인드 2시간·15분 전, 관심 지역 13시, 21시~8시 금지, 24개월 재확인', () => {
    expect(REMINDER_MINUTES_BEFORE).toEqual([120, 15]);
    expect(INTEREST_DIGEST_HOUR).toBe(13);
    expect(PUSH_QUIET_HOURS).toEqual({ start: 21, end: 8 });
    expect(MARKETING_CONSENT_RECHECK_MONTHS).toBe(24);
  });

  it('조건 알림은 한 사람 5개까지(C-604, #750)', () => {
    expect(ALERT_CONDITION_MAX).toBe(5);
  });

  it('관심 지역 알림 시각은 야간 금지 시간이 아니다', () => {
    expect(INTEREST_DIGEST_HOUR).toBeGreaterThanOrEqual(PUSH_QUIET_HOURS.end);
    expect(INTEREST_DIGEST_HOUR).toBeLessThan(PUSH_QUIET_HOURS.start);
  });

  it('알림함은 최근 90일, 화면 안내는 위 가운데 5초, 보고 있으면 1분마다 새 알림 확인(#371, 11/13 nnoinn)', () => {
    expect(NOTIFICATION_INBOX_DAYS).toBe(90);
    expect(NOTIFICATION_TOAST_SECONDS).toBe(5);
    expect(NOTIFICATION_CHECK_SECONDS).toBe(60);
  });

  it('열어 둔 원장님 대시보드·예약 현황은 5분마다 새로 읽고, 새 알림 확인보다 드물다(12/25 nnoinn)', () => {
    expect(AUTO_REFRESH_SECONDS).toBe(5 * 60);
    expect(AUTO_REFRESH_SECONDS).toBeGreaterThan(NOTIFICATION_CHECK_SECONDS);
  });

  it('약관 버전은 DB의 약관 종류마다 하나씩 있다', () => {
    expect(Object.keys(TERMS_VERSIONS).sort()).toEqual([...TERMS_TYPES].sort());
  });

  it('결제 버튼 위 필수 동의 2개(환불 규정·예약자 정보 제공)의 문구 버전이 있다', () => {
    expect(Object.keys(CHECKOUT_CONSENT_VERSIONS).sort()).toEqual(['bookerInfo', 'refundPolicy']);
    expect(Object.values(CHECKOUT_CONSENT_VERSIONS).every((v) => v.length > 0)).toBe(true);
  });
});

describe('필터 구간 (#48 7장)', () => {
  it.each([
    ['가격', PRICE_FILTER_RANGES],
    ['시간', TIME_FILTER_RANGES],
  ])('%s 구간은 처음과 끝이 열려 있고 빈틈·겹침 없이 이어진다', (_, ranges) => {
    expect(ranges[0].min).toBeNull();
    expect(ranges.at(-1)?.max).toBeNull();
    for (let i = 1; i < ranges.length; i++) {
      expect(ranges[i].min).toBe(ranges[i - 1].max);
    }
    expect(new Set(ranges.map((r) => r.key)).size).toBe(ranges.length);
  });
});

describe('업로드 (#48 8장)', () => {
  it('5MB는 5,000,000바이트(버킷 5MiB보다 작게), 샵 사진은 jpeg·png·webp, 등록증은 PDF까지, 등록증 주소는 5분', () => {
    expect(UPLOAD_MAX_BYTES).toBe(5_000_000);
    // 쓰이지 않는 등록증은 1일 뒤 지운다(#478, 12/17 #723)
    expect(BUSINESS_DOC_KEEP_DAYS).toBe(1);
    // 쓰이지 않는 샵·디자이너 사진도 1일 뒤 지운다(AUTH-37, #1089)
    expect(SHOP_IMAGE_KEEP_DAYS).toBe(1);
    // 가리기 대기(#907 12/19): 올린 시각부터 1시간·6시간·1일·3일·5일 뒤에 다시 하고 7일이면 지운다
    expect(BUSINESS_DOC_WAIT_RETRY_HOURS).toEqual([1, 6, 24, 72, 120]);
    expect(BUSINESS_DOC_WAIT_DAYS).toBe(7);
    expect(BUSINESS_DOC_REVIEW_WAIT_MINUTES).toBe(30);
    expect(UPLOAD_ALLOWED_TYPES).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(BUSINESS_DOC_ALLOWED_TYPES).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
    ]);
    expect(BUSINESS_DOC_URL_TTL_SECONDS).toBe(300);
  });
});

describe('정산 계좌 은행 (S-107)', () => {
  it('금융결제원 3자리 코드이고 겹치지 않는다', () => {
    expect(BANK_CODES.every((code) => /^\d{3}$/.test(code))).toBe(true);
    expect(new Set(BANK_CODES).size).toBe(BANKS.length);
    expect(BANKS.find((bank) => bank.code === '004')?.name).toBe('KB국민은행');
  });
});

describe('회원 탈퇴 (#154)', () => {
  it('탈퇴한 계정은 30일 안에 되살릴 수 있다(10/29 nnoinn 결정)', () => {
    expect(WITHDRAWAL_RESTORE_DAYS).toBe(30);
  });
});

describe('디자이너 계정 (S-415)', () => {
  it('초대 링크는 7일 동안 쓸 수 있다(12/8 nnoinn)', () => {
    expect(INVITE_EXPIRY_DAYS).toBe(7);
  });
});

describe('주간 매물 등록 권유 (S-411)', () => {
  it('지난 4주 판매를 보고 최대 3개 권한다(명세 🟡, #626)', () => {
    expect(WEEKLY_SUGGEST_LOOKBACK_WEEKS).toBe(4);
    expect(WEEKLY_SUGGEST_MAX_ITEMS).toBe(3);
  });
});

describe('공지 (A-107, 12/1 nnoinn 결정)', () => {
  it('제목 100자, 본문 2,000자, 띠 1~30일(기본 7일), 알림함 내용 100자, 닫은 공지 10개 기억', () => {
    expect([NOTICE_TITLE_MAX, NOTICE_BODY_MAX]).toEqual([100, 2000]);
    expect([NOTICE_BANNER_DAYS_MIN, NOTICE_BANNER_DAYS_MAX, NOTICE_BANNER_DAYS_DEFAULT]).toEqual([
      1, 30, 7,
    ]);
    expect(NOTICE_INBOX_PREVIEW_MAX).toBe(100);
    expect(NOTICE_DISMISSED_KEEP).toBe(10);
  });
});

describe('추가 요금 옵션 (S-111, #659 11/29 nnoinn)', () => {
  it('이름 30자, 묶음 이름 20자, 금액 100원~1,000,000원 10원 단위, 메뉴당 10줄', () => {
    expect(EXTRA_OPTION_NAME_MAX).toBe(30);
    expect(EXTRA_OPTION_GROUP_MAX).toBe(20);
    expect([EXTRA_OPTION_AMOUNT_MIN, EXTRA_OPTION_AMOUNT_MAX, EXTRA_OPTION_AMOUNT_STEP]).toEqual([
      100, 1_000_000, 10,
    ]);
    expect(EXTRA_OPTIONS_PER_MENU).toBe(10);
  });
});

describe('디자이너 이름 (S-110, #615 12/1 nnoinn)', () => {
  it('앞뒤 공백을 뺀 길이로 20자', () => {
    expect(DESIGNER_NAME_MAX).toBe(20);
  });
});
