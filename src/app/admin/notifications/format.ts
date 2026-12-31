// 운영자 '알림' 메뉴의 탭(#1075 ⑥)과 알림 목록 화면(#373 ⑤)의 주소와 문구. 화면('use client' 포함)이 쓴다.
// 두 화면의 주소는 합치기 전 그대로 둔다. 회원·샵 상세와 운영자 기록의 링크가 계속 열린다

import {
  isQueuedMark,
  isSendingMark,
  QUIET_PUSH_ERROR,
  TOO_LATE_PUSH_ERROR,
} from '@/server/notifications/push-sending';

import { targetNotifyHref } from '../notify/format';
import type { SectionTab } from '../section-tabs';

/** 화면 제목. 왼쪽 메뉴(admin-nav.tsx)와 같은 이름이다 */
export const NOTIFICATIONS_TITLE = '알림';

/** 알림 목록 주소. 탭·검색·거르기·정렬 값은 list-params.ts가 붙인다 */
export const NOTIFICATION_ISSUES_PATH = '/admin/notifications';

/** 알림 상세 주소 */
export function notificationHref(notificationId: string): string {
  return `${NOTIFICATION_ISSUES_PATH}/${notificationId}`;
}

/** '알림' 메뉴의 탭: 보내기 / 목록 */
export type NotificationSection = 'send' | 'list';

/** 탭 순서와 주소. 목록 탭에는 보내지 못한 알림 수를 적는다(아직 읽는 중이면 null) */
export function notificationSections(
  failedCount: number | null,
): SectionTab<NotificationSection>[] {
  return [
    { key: 'send', href: targetNotifyHref(), label: '보내기' },
    { key: 'list', href: NOTIFICATION_ISSUES_PATH, label: '목록', count: failedCount },
  ];
}

/** 목록 종류: 푸시 알림을 보냈는데 한 기기도 받지 못함 / 받을 기기가 없어서 알림함에만 남음 */
export const NOTIFICATION_ISSUE_TABS = ['failed', 'no_device'] as const;
export type NotificationIssueTab = (typeof NOTIFICATION_ISSUE_TABS)[number];

export const NOTIFICATION_ISSUE_TAB_LABELS: Record<NotificationIssueTab, string> = {
  failed: '보내지 못함',
  no_device: '기기 없음',
};

const PUSH_RESULT_LABELS: Record<string, string> = {
  expired: '구독 끝남',
  failed: '보내기 실패',
  no_device: '보내기 전에 푸시를 끔',
  error: '보내다 오류',
  [QUIET_PUSH_ERROR]: '밤 9시가 지나 광고성 푸시를 보내지 않음',
  [TOO_LATE_PUSH_ERROR]: '차례를 기다리다 때가 지나 보내지 않음',
};
const STOPPED_LABEL = '보내다 멈춤';
const QUEUED_LABEL = '차례를 기다리다 아직 보내지 못함';

/** 보내지 못한 이유로 거르기(주소 ?reason=). stopped와 queued는 시각이 붙은 표시라서 따로 찾는다(queries.ts) */
export const ISSUE_REASONS = [
  'expired',
  'failed',
  'no_device',
  'error',
  'stopped',
  'queued',
  QUIET_PUSH_ERROR,
  TOO_LATE_PUSH_ERROR,
] as const;
export type IssueReason = (typeof ISSUE_REASONS)[number];

/** 고르기 칸의 이유. 표의 '이유' 칸과 같은 말을 쓴다 */
export const ISSUE_REASON_LABELS = {
  ...PUSH_RESULT_LABELS,
  stopped: STOPPED_LABEL,
  queued: QUEUED_LABEL,
} as Record<IssueReason, string>;

/** 기기마다 결과(쉼표로 이어 붙인 값)를 읽기 쉬운 말로. 없으면 '-' */
export function labelPushErrors(error: string | null): string {
  if (!error) return '-';
  // 받은 뒤에 멈췄을 수도 있어서 못 받았다고 하지 않는다(#1023 서-12)
  if (isSendingMark(error)) return `${STOPPED_LABEL}(받았을 수도 있음)`;
  if (isQueuedMark(error)) return QUEUED_LABEL;
  return error
    .split(',')
    .map((result) => PUSH_RESULT_LABELS[result] ?? result)
    .join(', ');
}

/**
 * 알림 상세의 '보낸 결과'와 딱지 색. 보내지 못한 것만 주황이다(#587, 상태를 빨간색으로 적지 않는다).
 * inProgress: 지금 보내는 중이거나 차례를 기다리는 중. DB에는 '보내지 못함'으로 적혀 있지만 아직 결과가 아니다(push-sending.ts)
 */
export function notificationResult(input: {
  status: string;
  error: string | null;
  inProgress: boolean;
}): { label: string; badge: 'soft' | 'warning' | 'muted' } {
  if (input.inProgress) {
    const queued = input.error !== null && isQueuedMark(input.error);
    return { label: queued ? '차례를 기다리는 중' : '보내는 중', badge: 'muted' };
  }
  if (input.status === 'sent') return { label: '보냄', badge: 'soft' };
  if (input.status === 'failed') {
    return { label: NOTIFICATION_ISSUE_TAB_LABELS.failed, badge: 'warning' };
  }
  if (input.status === 'no_device') {
    return { label: NOTIFICATION_ISSUE_TAB_LABELS.no_device, badge: 'muted' };
  }
  return { label: '알림함에만 보냄', badge: 'muted' };
}

/** 제목이 빈 알림 */
export const NO_TITLE_LABEL = '(제목 없음)';

/** [다시 보내기] 결과 안내 */
export const RESEND_RESULT_TEXT = {
  sent: '다시 보냈어요. 지금 그 계정의 푸시 알림 기기로 갔어요.',
  failed:
    '다시 보냈지만 한 기기도 받지 못했어요. 끝난 구독은 지웠고, 이 알림은 "보내지 못함"에 남아요.',
} as const;
