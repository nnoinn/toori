// 사업자 정보 화면의 등록증 안내(A-115 '가리기 대기', AIREVIEW-12, #897). 문구는 명세(docs/stage3-spec.md A-115)에서 가져왔다

import { describe, expect, it } from 'vitest';

import type { ShopDocWait } from '@/server/shops/business-doc-wait-store';

import { ownerDocWaitNotice } from './doc-wait-rules';

const waiting = (keepsOldDoc: boolean): ShopDocWait => ({
  state: 'waiting',
  reason: 'ai_unavailable',
  uploadedAt: new Date('2027-01-01T03:00:00.000Z'),
  deadline: new Date('2027-01-08T03:00:00.000Z'),
  keepsOldDoc,
});
const gaveUp: ShopDocWait = { state: 'gave_up', gaveUpAt: new Date('2027-01-08T03:00:00.000Z') };

describe('ownerDocWaitNotice: 사업자 정보 화면의 등록증 안내', () => {
  it('기다리는 등록증이 없으면 안내가 없다', () => {
    expect(ownerDocWaitNotice(null, 'pending')).toBeNull();
    expect(ownerDocWaitNotice(null, 'approved')).toBeNull();
  });

  it('승인 전 샵의 새 등록증을 가리는 중이면 확인하고 있다고 알린다', () => {
    expect(ownerDocWaitNotice(waiting(false), 'pending')).toEqual({
      title: '새 등록증을 확인하고 있어요',
      detail: null,
      reissue: false,
    });
  });

  it('승인된 샵이면 그동안 지금 등록증을 그대로 쓴다고 같이 알린다', () => {
    expect(ownerDocWaitNotice(waiting(true), 'approved')).toEqual({
      title: '새 등록증을 확인하고 있어요',
      detail: '그동안 지금 등록증을 그대로 써요',
      reissue: false,
    });
  });

  it('승인 전 샵의 새 등록증을 끝내 가리지 못해 지웠으면 다시 발급해 올려 달라고 하고 [홈택스에서 발급하기]를 둔다', () => {
    for (const status of ['pending', 'rejected'] as const) {
      expect(ownerDocWaitNotice(gaveUp, status)).toEqual({
        title: '[홈택스]에서 [사업자등록증]을 다시 발급해서 올려 주세요.',
        detail: null,
        reissue: true,
      });
    }
  });

  it('승인된 샵은 이 화면에서 등록증을 올릴 수 없어서 투리 카카오톡 채널로 보내 달라고 하고 [홈택스에서 발급하기]를 둔다', () => {
    expect(ownerDocWaitNotice(gaveUp, 'approved')).toEqual({
      title: '[홈택스]에서 [사업자등록증]을 다시 발급해서 투리 카카오톡 채널로 보내 주세요.',
      detail: null,
      reissue: true,
    });
  });
});
