// 운영자 조회 화면(회원 A-102, 매물·예약 A-103)이 같이 쓰는 검색·목록·표시 모양 (W18).

import type { ReservationStatus, VisitResult } from '@/db/schema';

/** 목록과 긴 기록의 한 쪽 줄 수(기술 가이드 7장 "운영자 목록", 11/15 nnoinn). 운영자 목록은 자르지 않고 쪽으로 끝까지 본다(#1010) */
export const ADMIN_PAGE_SIZE = 20;

/** 한 쪽 결과. page는 실제로 보여 준 쪽(쪽 수보다 큰 쪽을 달라고 하면 마지막 쪽) */
export type PageResult<Row> = { rows: Row[]; total: number; page: number; pageCount: number };

/** 전체 수와 달라고 한 쪽으로 보여 줄 쪽과 건너뛸 줄 수를 정한다. 기록이 없으면 1쪽에 0건 */
export function toPage(
  total: number,
  requestedPage: number,
): { page: number; pageCount: number; offset: number } {
  const pageCount = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);
  return { page, pageCount, offset: (page - 1) * ADMIN_PAGE_SIZE };
}

/** 주소에 적힌 쪽(1부터). 없거나 모양이 틀리면 1쪽. 목록이 둘 이상인 화면은 목록마다 다른 이름으로 적는다(#1010) */
export function toPageNumber(value: string | undefined): number {
  return /^[1-9]\d{0,5}$/.test(value ?? '') ? Number(value) : 1;
}

/**
 * 검색어에 둘 수 없는 글자(손님 검색 src/features/map/search.ts와 같다). 널 글자(주소의 %00)는 DB가 받지 않아
 * 조회와 열람 기록이 실패하고, 반만 남은 이모지는 서버와 화면이 다르게 그려 오류가 난다
 */
const BROKEN_CHARS = /[\0\uD800-\uDFFF]/gu;

/** 검색어를 다듬는다. 없으면 빈 문자열 */
export function toSearchQuery(value: string | undefined): string {
  return (
    (value ?? '')
      .replace(BROKEN_CHARS, '')
      .trim()
      .slice(0, 50)
      // 자르면서 이모지가 반으로 나뉠 수 있어 한 번 더 지운다
      .replace(BROKEN_CHARS, '')
  );
}

/** 입력한 글자를 그대로 찾도록 % _ \ 를 막은 ilike 패턴 */
export function containsPattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, '\\$&')}%`;
}

/**
 * 예약 상태 이름. 노쇼는 상태가 아니라 방문 결과로 기록한다(S-405).
 * 노쇼로 처리한 뒤 원장님 사정 취소로 바꾼 예약(A-104)은 방문 결과가 남아 있어도 취소다
 */
export function labelReservation(status: ReservationStatus, visitResult: VisitResult | null) {
  if (status === 'cancelled') return '취소';
  if (visitResult === 'no_show') return '노쇼';
  if (status === 'completed') return '이용 완료';
  return '예정';
}

/**
 * 예약번호를 찾는 ilike 패턴. 화면은 예약번호를 4자리씩 끊어(1234-5678-9012) 보여 주므로,
 * 복사해 붙여 넣은 하이픈·공백을 빼고 찾는다(저장은 숫자 12자리, 11/22)
 */
export function reservationCodePattern(query: string): string {
  return containsPattern(query.replace(/[-\s]/g, ''));
}
