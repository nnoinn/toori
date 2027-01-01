// 수수료 등급 알림(X-210, S-506, NOTI-37)의 날짜와 문구. 어떤 기록을 읽는지는 fee-grade-notice-store.db.test.ts가 본다.

import { describe, expect, it } from 'vitest';

import { NOTIFICATION_INBOX_DAYS } from '@/server/policy/notifications';

import {
  endingNoticeEndsBy,
  endingNoticeKey,
  endingNoticeText,
  gradeChangeText,
  launchStartsAt,
  PARTNER_NOTICE_DAYS,
  PARTNER_NOTICE_TEXT,
  partnerNoticeCreatedAfter,
  partnerNoticeKey,
} from './fee-grade-notice-rules';

const kst = (text: string) => new Date(`${text}+09:00`);

describe('파트너가 됐다는 알림', () => {
  it('런칭일은 한국 시간 0시부터다', () => {
    expect(launchStartsAt('2027-04-01')).toEqual(kst('2027-04-01T00:00:00'));
  });

  it('런칭하고 30일 안에는 런칭 전에 된 샵까지 모두, 그 뒤에는 된 지 30일 안인 샵에만 보낸다', () => {
    const at = (text: string) => partnerNoticeCreatedAfter(kst(text), '2027-04-01');
    expect(at('2027-04-01T13:00:00')).toBeNull();
    expect(at('2027-04-30T13:00:00')).toBeNull();
    // 딱 30일이 되는 순간부터는 된 날로 본다
    expect(at('2027-04-30T23:59:59.999')).toBeNull();
    expect(at('2027-05-01T00:00:00')).toEqual(kst('2027-04-01T00:00:00'));
    expect(at('2027-08-01T13:00:00')).toEqual(kst('2027-07-02T13:00:00'));
  });

  it('보내는 기간은 알림함에서 지우는 90일보다 짧다(지워지면 이미 보낸 것을 몰라 다시 보낸다)', () => {
    expect(PARTNER_NOTICE_DAYS).toBeLessThan(NOTIFICATION_INBOX_DAYS);
  });

  it('문구: 계속 받지 않는 것은 플랫폼 수수료뿐이고 결제 수수료는 따로라고 알린다', () => {
    expect(PARTNER_NOTICE_TEXT).toEqual({
      title: '파트너가 됐어요',
      body: '플랫폼 수수료를 계속 받지 않아요. 결제 수수료는 따로 있어요.',
      url: '/owner/account',
    });
  });
});

describe('우수가 끝나기 7일 전 알림', () => {
  it('마지막 날의 7일 전 날부터다: 1월 31일에 끝나면 1월 24일 오후 1시에 보내고 23일에는 보내지 않는다', () => {
    const endsAt = kst('2028-02-01T00:00:00');
    expect(endsAt <= endingNoticeEndsBy(kst('2028-01-23T13:00:00'))).toBe(false);
    expect(endsAt <= endingNoticeEndsBy(kst('2028-01-24T00:00:00'))).toBe(true);
    expect(endsAt <= endingNoticeEndsBy(kst('2028-01-24T13:00:00'))).toBe(true);
  });

  it('문구: 끝나는 때(0시)의 하루 전 날짜를 마지막 날로 적고, 그 뒤의 수수료율을 표에서 읽는다', () => {
    expect(endingNoticeText(kst('2028-02-01T00:00:00'))).toEqual({
      title: '우수 혜택이 1월 31일에 끝나요',
      body: '그 뒤 확정되는 예약부터 플랫폼 수수료가 할인율에 따라 6~10%예요. 이미 확정된 예약은 그대로예요.',
      url: '/owner/account',
    });
  });
});

describe('운영자가 등급을 주거나 바꾸거나 끝냈을 때의 문구 (A-118, OPS-57)', () => {
  const FEB = kst('2028-02-01T00:00:00');
  const now = kst('2028-01-10T13:00:00');
  const launchDate = '2027-04-01';

  it('파트너를 주면 계속, 우수를 주면 마지막 날까지 받지 않는다고 알린다. 결제 수수료는 따로다', () => {
    expect(
      gradeChangeText({ before: 'standard', after: 'partner', endsAt: null }, { now, launchDate }),
    ).toEqual({
      title: '파트너가 됐어요',
      sentences: ['플랫폼 수수료를 계속 받지 않아요', '결제 수수료는 따로 있어요'],
    });
    expect(
      gradeChangeText({ before: 'standard', after: 'excellent', endsAt: FEB }, { now, launchDate }),
    ).toEqual({
      title: '우수 혜택을 받게 됐어요',
      sentences: ['1월 31일까지 플랫폼 수수료를 받지 않아요', '결제 수수료는 따로 있어요'],
    });
  });

  it('우수의 마지막 날만 바꾸면 날이 바뀌었다고 알리고, 해가 다르면 연도도 적는다', () => {
    expect(
      gradeChangeText(
        { before: 'excellent', after: 'excellent', endsAt: kst('2029-02-01T00:00:00') },
        { now, launchDate },
      ),
    ).toEqual({
      title: '우수 혜택이 끝나는 날이 바뀌었어요',
      sentences: ['2029년 1월 31일까지 플랫폼 수수료를 받지 않아요', '결제 수수료는 따로 있어요'],
    });
  });

  it('끝내면 지금부터의 수수료와 확정된 예약은 그대로라는 것을, 런칭 전이면 정식 출시 뒤부터라고 알린다', () => {
    const ended = (before: 'partner' | 'excellent', launch: string | null) =>
      gradeChangeText({ before, after: 'standard', endsAt: null }, { now, launchDate: launch });
    const KEPT = '이미 확정된 예약은 그대로예요';
    expect(ended('partner', launchDate)).toEqual({
      title: '파트너가 끝났어요',
      sentences: ['지금부터 확정되는 예약은 플랫폼 수수료가 할인율에 따라 6~10%예요', KEPT],
    });
    expect(ended('excellent', null)).toEqual({
      title: '우수 혜택이 끝났어요',
      sentences: ['정식 출시 뒤 확정되는 예약부터 플랫폼 수수료가 할인율에 따라 6~10%예요', KEPT],
    });
  });
});

it('한 번만 보내는 열쇠는 알림 종류와 등급 기록마다 다르다', () => {
  expect(partnerNoticeKey('g1')).toBe('fee_grade.partner:g1');
  expect(endingNoticeKey('g1')).toBe('fee_grade.ending:g1');
});
