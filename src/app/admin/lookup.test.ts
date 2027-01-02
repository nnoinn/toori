// 운영자 조회 화면이 같이 쓰는 검색·목록·표시 모양 (W18). 검색어 다듬기, 검색 패턴, 쪽 나누기, 예약 상태 이름을 본다.

import { describe, expect, it } from 'vitest';

import {
  ADMIN_PAGE_SIZE,
  containsPattern,
  labelReservation,
  reservationCodePattern,
  toPage,
  toPageNumber,
  toSearchQuery,
} from './lookup';

describe('운영자 조회 공통 모양', () => {
  it('검색어는 앞뒤 공백을 지우고 50자까지만', () => {
    expect(toSearchQuery('  김  ')).toBe('김');
    expect(toSearchQuery(undefined)).toBe('');
    expect(toSearchQuery('가'.repeat(60))).toHaveLength(50);
  });

  it('검색어에서 DB가 받지 않는 널 글자(주소의 %00)와 반만 남은 이모지를 뺀다(OPS-44)', () => {
    expect(toSearchQuery('가\0나')).toBe('가나');
    expect(toSearchQuery(' \0 ')).toBe('');
    // 50자에서 자르면서 이모지가 반으로 나뉠 때
    expect(toSearchQuery(`${'가'.repeat(49)}💇`)).toBe('가'.repeat(49));
    expect(toSearchQuery('\uD83D샘플')).toBe('샘플');
    expect(toSearchQuery('💇 샘플')).toBe('💇 샘플');
  });

  it('검색 패턴은 % _ \\ 를 글자 그대로 찾는다', () => {
    expect(containsPattern('샘플')).toBe('%샘플%');
    expect(containsPattern('10%_a\\b')).toBe('%10\\%\\_a\\\\b%');
  });

  it('예약번호 검색은 화면에 보이는 하이픈·공백을 빼고 숫자로 찾는다(11/22)', () => {
    expect(reservationCodePattern('1234-5678-9012')).toBe('%123456789012%');
    expect(reservationCodePattern(' 1234 5678\t9012 ')).toBe('%123456789012%');
    expect(reservationCodePattern('5678')).toBe('%5678%');
  });

  it('쪽 나누기: 한 쪽 20줄, 쪽 수보다 큰 쪽은 마지막 쪽, 기록이 없으면 1쪽(기술 가이드 7장)', () => {
    expect(ADMIN_PAGE_SIZE).toBe(20);
    expect(toPage(45, 1)).toEqual({ page: 1, pageCount: 3, offset: 0 });
    expect(toPage(45, 3)).toEqual({ page: 3, pageCount: 3, offset: 40 });
    expect(toPage(40, 3)).toEqual({ page: 2, pageCount: 2, offset: 20 });
    expect(toPage(45, 99)).toEqual({ page: 3, pageCount: 3, offset: 40 });
    expect(toPage(0, 5)).toEqual({ page: 1, pageCount: 1, offset: 0 });
    expect(toPage(45, 0)).toEqual({ page: 1, pageCount: 3, offset: 0 });
  });

  it('주소에 적힌 쪽: 없거나 모양이 틀리면 1쪽(#1010)', () => {
    expect(toPageNumber('3')).toBe(3);
    expect(toPageNumber('120')).toBe(120);
    for (const wrong of [undefined, '', '0', '-1', '1.5', '2쪽', 'x', '9999999']) {
      expect(toPageNumber(wrong), String(wrong)).toBe(1);
    }
  });

  it('예약 상태 이름. 노쇼는 이용 완료보다 먼저 본다', () => {
    expect(labelReservation('confirmed', null)).toBe('예정');
    expect(labelReservation('completed', 'visited')).toBe('이용 완료');
    expect(labelReservation('completed', 'no_show')).toBe('노쇼');
    expect(labelReservation('cancelled', null)).toBe('취소');
    // 노쇼로 처리한 뒤 원장님 사정 취소로 바꾼 예약(A-104)은 방문 결과가 남아 있어도 취소
    expect(labelReservation('cancelled', 'no_show')).toBe('취소');
  });
});
