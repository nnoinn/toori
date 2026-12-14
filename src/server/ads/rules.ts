// 광고(A-110, 연결 27 #751) 순수 규칙. 서버 함수와 테스트가 같이 쓴다. DB·요청을 보지 않는다.

import type { AccountType } from '@/db/schema/accounts';
import { AD_PLACEMENTS, type AdPlacement } from '@/db/schema/ads';
import { isUuid } from '@/lib/uuid';
import { STORAGE_BUCKETS } from '@/server/storage/paths';

import { AD_IMPRESSION_BATCH_MAX } from './limits';

/** 화면에 보일 광고 하나(연결 27). 배너 자리는 그림만 쓰고, 목록 사이 카드는 설명 한 줄도 쓴다 */
export type LiveAd = {
  id: string;
  /** 제목. 그림 대체 글(alt)로도 쓴다 */
  title: string;
  /** 설명 한 줄(선택). 목록 사이 카드만 쓴다 */
  description: string | null;
  /** 그림의 공개 주소(배너는 3:1, 목록 사이 카드는 정사각형. next/image에 바로 넣는다) */
  imageUrl: string;
  /** 누르면 열 주소. 누른 수를 센 뒤 운영자가 넣은 주소로 보낸다. 새 창으로 연다 */
  clickHref: string;
};

/** 자리를 보는 계정 종류(고객 자리 → customer, 원장님 자리 → owner) */
export function adAudienceOf(placement: AdPlacement): AccountType {
  return (AD_PLACEMENTS.owner as readonly string[]).includes(placement) ? 'owner' : 'customer';
}

/** 누른 수를 세고 광고 주소로 보내는 우리 주소 */
export function adClickHref(adId: string): string {
  return `/api/ads/${adId}/click`;
}

/** 광고 그림(공개 버킷 ad-images 안의 경로)의 공개 주소 */
export function adImageUrl(supabaseUrl: string, imagePath: string): string {
  return `${supabaseUrl}/storage/v1/object/public/${STORAGE_BUCKETS.adImages}/${imagePath}`;
}

/**
 * 광고 주소로 보내도 되는지: https이고 아이디·비밀번호가 붙지 않은 주소만.
 * 운영자 저장 함수가 이미 보지만, 누를 때 한 번 더 본다(DB 값이 바뀌어도 다른 곳으로 보내지 않게)
 */
export function isSafeAdLink(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
  } catch {
    return false;
  }
}

/** 광고가 끝났거나 꺼졌을 때 보낼 투리 첫 화면(12/10 기본값): 고객 광고는 고객 첫 화면, 원장님 광고는 원장님 첫 화면 */
export function adFallbackPath(audience: AccountType): string {
  return audience === 'owner' ? '/owner' : '/';
}

/** 지금 보일 광고인지: 켜 두었고 시작 ≤ 지금 < 끝 */
export function isAdLive(
  ad: { enabled: boolean; startsAt: Date; endsAt: Date },
  now: Date,
): boolean {
  return (
    ad.enabled && ad.startsAt.getTime() <= now.getTime() && now.getTime() < ad.endsAt.getTime()
  );
}

/**
 * 광고를 눌렀을 때 할 일. 지금 보일 광고이고 주소가 안전하면 누른 수를 세고 그 주소로 보낸다.
 * 끝났거나 꺼졌거나 주소가 안전하지 않으면 세지 않고 투리 첫 화면으로 보낸다(12/10 기본값)
 */
export function decideAdClick(
  ad: {
    audience: AccountType;
    linkUrl: string;
    enabled: boolean;
    startsAt: Date;
    endsAt: Date;
  },
  now: Date,
): { count: boolean; to: string } {
  if (isAdLive(ad, now) && isSafeAdLink(ad.linkUrl)) return { count: true, to: ad.linkUrl };
  return { count: false, to: adFallbackPath(ad.audience) };
}

/**
 * 보인 수로 받은 id 정리: uuid 모양만 남기고 겹치면 하나로, 앞에서부터 AD_IMPRESSION_BATCH_MAX개까지.
 * 로그인 없이 부르는 함수라 모양이 틀린 값이나 너무 많은 값은 DB에 묻지 않는다
 */
export function normalizeImpressionIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const unique = [...new Set(ids.filter((id): id is string => isUuid(id)))];
  return unique.slice(0, AD_IMPRESSION_BATCH_MAX);
}
