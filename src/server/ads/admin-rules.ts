// 운영자 광고 관리(A-110 ②) 입력 확인과 광고 상태. 저장 함수·운영자 화면(서버 컴포넌트)·테스트가 같이 쓴다. DB·요청을 보지 않는다.
// 화면('use client')이 쓰는 이름·문구는 admin-labels.ts에 있다(이 파일은 서버 전용 파일을 가져온다).

import { z } from 'zod';

import { ACCOUNT_TYPES, type AccountType } from '@/db/schema/accounts';
import { AD_PLACEMENTS, type AdImageCrop, type AdPlacement } from '@/db/schema/ads';
import {
  AD_DESCRIPTION_MAX,
  AD_LINK_MAX,
  AD_SORT_ORDER_MAX,
  AD_TITLE_MAX,
} from '@/server/policy/ads';
import { isAdImagePath } from '@/server/storage/paths';

import { AD_DESCRIPTION_PLACEMENTS, type AdInputProblem, type AdState } from './admin-labels';
import { isSafeAdLink } from './link';
import { isAdLive } from './rules';

/** 지금 그 광고의 상태. 꺼 두었으면 기간과 상관없이 꺼짐 */
export function adStateOf(
  ad: { enabled: boolean; startsAt: Date; endsAt: Date },
  now: Date,
): AdState {
  if (!ad.enabled) return 'off';
  if (isAdLive(ad, now)) return 'live';
  return now.getTime() < ad.startsAt.getTime() ? 'scheduled' : 'ended';
}

/** 저장할 광고 값(그림 경로가 버킷에 있는지는 저장 함수가 따로 본다) */
export type AdFields = {
  audience: AccountType;
  placement: AdPlacement;
  imagePath: string;
  /** 원래 그림과 고른 영역(#1078). 예전 광고의 그림을 그대로 두면 둘 다 null */
  imageSourcePath: string | null;
  imageCrop: AdImageCrop | null;
  title: string;
  description: string | null;
  linkUrl: string;
  startsAt: Date;
  endsAt: Date;
  sortOrder: number;
  enabled: boolean;
};

/** 고치기 전 광고의 그림 경로. 예전 광고는 원래 그림이 없다 */
export type AdCurrentImages = { imagePath: string; imageSourcePath: string | null };

/** 고른 영역을 더할 때 생기는 소수 오차 */
const CROP_ROUNDING = 1e-6;

/** 고른 영역(원래 그림에 대한 퍼센트)이 그림 안에 있으면 네 숫자만 남기고, 아니면 null */
function toImageCrop(value: unknown): AdImageCrop | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const inside = (start: unknown, length: unknown) =>
    Number.isFinite(start) &&
    Number.isFinite(length) &&
    (start as number) >= 0 &&
    (length as number) > 0 &&
    (start as number) + (length as number) <= 100 + CROP_ROUNDING;
  return inside(x, width) && inside(y, height) ? ({ x, y, width, height } as AdImageCrop) : null;
}

type AdImages = Pick<AdFields, 'imagePath' | 'imageSourcePath' | 'imageCrop'>;

/**
 * 그림 세 값. 새 그림은 서버가 만든 경로이고 원래 그림과 고른 영역이 같이 있어야 한다. 고칠 때는 원래 경로를 그대로 둘 수 있고,
 * 예전 광고(원래 그림 없음)의 영역을 처음 고르면 지금 그림이 원래 그림이 된다
 */
function checkAdImages(
  raw: Record<string, unknown>,
  current: AdCurrentImages | null,
): { ok: true; data: AdImages } | { ok: false; problem: 'IMAGE' | 'CROP' } {
  const { imagePath } = raw;
  const kept = current !== null && imagePath === current.imagePath;
  if (!kept && !isAdImagePath(imagePath)) return { ok: false, problem: 'IMAGE' };
  const imageSourcePath = raw.imageSourcePath ?? null;
  const rawCrop = raw.imageCrop ?? null;
  if (imageSourcePath === null && rawCrop === null) {
    return kept && current.imageSourcePath === null
      ? { ok: true, data: { imagePath: current.imagePath, imageSourcePath, imageCrop: null } }
      : { ok: false, problem: 'CROP' };
  }
  const keptSource =
    current !== null &&
    (imageSourcePath === current.imageSourcePath || imageSourcePath === current.imagePath);
  if (!keptSource && !isAdImagePath(imageSourcePath)) return { ok: false, problem: 'IMAGE' };
  const imageCrop = toImageCrop(rawCrop);
  if (!imageCrop) return { ok: false, problem: 'CROP' };
  return {
    ok: true,
    data: {
      imagePath: imagePath as string,
      imageSourcePath: imageSourcePath as string,
      imageCrop,
    },
  };
}

const isoSchema = z.iso.datetime({ offset: true });

/** 앞뒤 빈칸을 뺀 글자 수(한글 한 글자도 1) */
function textLength(value: string): number {
  return [...value].length;
}

/**
 * 운영자가 보낸 광고 값을 확인하고 저장할 모양으로 바꾼다. 제목·설명은 앞뒤 빈칸을 빼고, 설명이 비었거나
 * 설명을 쓰지 않는 자리(배너)면 null로 둔다. 시각은 시간대가 붙은 ISO 문자열(예: 2026-12-10T09:00:00+09:00)로 받는다.
 * current는 고치기 전 광고의 그림 경로(새 광고는 null). 그림을 바꾸지 않으면 그 경로를 그대로 받는다
 */
export function checkAdInput(
  input: Record<string, unknown> | null | undefined,
  current: AdCurrentImages | null,
): { ok: true; data: AdFields } | { ok: false; problem: AdInputProblem } {
  const raw = input ?? {};
  const audience = raw.audience;
  const placement = raw.placement;
  if (
    typeof audience !== 'string' ||
    !(ACCOUNT_TYPES as readonly string[]).includes(audience) ||
    !(AD_PLACEMENTS[audience as AccountType] as readonly unknown[]).includes(placement)
  ) {
    return { ok: false, problem: 'PLACEMENT' };
  }
  const images = checkAdImages(raw, current);
  if (!images.ok) return images;

  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (textLength(title) < 1 || textLength(title) > AD_TITLE_MAX) {
    return { ok: false, problem: 'TITLE' };
  }

  const usesDescription = AD_DESCRIPTION_PLACEMENTS.includes(placement as AdPlacement);
  const rawDescription = raw.description ?? null;
  if (rawDescription !== null && typeof rawDescription !== 'string') {
    return { ok: false, problem: 'DESCRIPTION' };
  }
  const trimmed = rawDescription?.trim() ?? '';
  if (usesDescription && textLength(trimmed) > AD_DESCRIPTION_MAX) {
    return { ok: false, problem: 'DESCRIPTION' };
  }
  const description = usesDescription && trimmed !== '' ? trimmed : null;

  const linkUrl = typeof raw.linkUrl === 'string' ? raw.linkUrl.trim() : '';
  if (linkUrl.length > AD_LINK_MAX || !isSafeAdLink(linkUrl)) {
    return { ok: false, problem: 'LINK' };
  }

  const starts = isoSchema.safeParse(raw.startsAt);
  const ends = isoSchema.safeParse(raw.endsAt);
  if (!starts.success || !ends.success) return { ok: false, problem: 'PERIOD' };
  const startsAt = new Date(starts.data);
  const endsAt = new Date(ends.data);
  if (endsAt.getTime() <= startsAt.getTime()) return { ok: false, problem: 'PERIOD' };

  const sortOrder = raw.sortOrder;
  if (
    typeof sortOrder !== 'number' ||
    !Number.isInteger(sortOrder) ||
    sortOrder < 0 ||
    sortOrder > AD_SORT_ORDER_MAX
  ) {
    return { ok: false, problem: 'SORT_ORDER' };
  }

  return {
    ok: true,
    data: {
      audience: audience as AccountType,
      placement: placement as AdPlacement,
      ...images.data,
      title,
      description,
      linkUrl,
      startsAt,
      endsAt,
      sortOrder,
      enabled: raw.enabled !== false,
    },
  };
}
