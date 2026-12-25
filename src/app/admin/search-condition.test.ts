// 운영자 목록 검색 조건(#1075)이 어떤 조건을 만드는지 본다. 실제로 찾아지는지는 목록마다 queries.db.test.ts가 실제 DB로 본다.

import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { reservations, shops, slots } from '@/db/schema';

import {
  businessNumberMatches,
  menuMatches,
  phoneMatches,
  reservationCodeMatches,
  searchCondition,
  textMatches,
} from './search-condition';

const dialect = new PgDialect();
/** 조건에 들어간 값(지우는 빈칸 목록은 뺀다) */
const paramsOf = (condition: SQL | undefined) =>
  condition
    ? dialect.sqlToQuery(condition).params.filter((param) => !String(param).startsWith('\t'))
    : [];

const byShopName = (query: string) =>
  searchCondition(query, { word: (term) => textMatches(term, shops.name) });

describe('운영자 목록 검색 조건', () => {
  it('검색어가 없거나 빈칸뿐이면 조건이 없다(모두 보인다)', () => {
    expect(byShopName('')).toBeUndefined();
    expect(byShopName(' \t ')).toBeUndefined();
  });

  it('띄어 쓴 낱말마다 하나씩 조건을 만들고 모두 맞게 묶는다. % _ 는 글자로 찾는다', () => {
    const condition = byShopName('샘플  10%');
    expect(paramsOf(condition)).toEqual(['%샘플%', '%10\\%%']);
    expect(dialect.sqlToQuery(condition!).sql).toContain(' and ');
  });

  it('메뉴는 바꿔 부르는 말과 그 말이 뜻하는 종류로도, 이름은 적은 말로만 찾는다', () => {
    const menu = searchCondition('컷', { word: (term) => menuMatches(term, slots) });
    expect(paramsOf(menu)).toEqual(expect.arrayContaining(['%컷%', '%커트%', 'cut']));
    expect(paramsOf(byShopName('컷'))).toEqual(['%컷%']);
  });

  it('번호는 검색어 전체와 낱말 하나로 찾는다', () => {
    const condition = searchCondition('샘플 1234-5678', {
      word: (term) => textMatches(term, shops.name),
      number: reservationCodeMatches(reservations.code),
    });
    expect(paramsOf(condition)).toEqual([
      '%샘플%',
      '%샘플%',
      '%1234-5678%',
      '%12345678%',
      '%샘플12345678%',
    ]);
  });

  it('예약번호: 하이픈이나 빈칸만 적으면 모든 번호에 맞지 않게 찾지 않는다', () => {
    const code = reservationCodeMatches(reservations.code);
    expect(code('-')).toBeUndefined();
    expect(code(' - - ')).toBeUndefined();
    expect(paramsOf(code('5678-9'))).toEqual(['%56789%']);
  });

  it('휴대폰과 사업자등록번호는 전체 번호일 때만 찾는다. 하이픈과 빈칸은 있어도 된다', () => {
    const phone = phoneMatches(shops.phone);
    expect(paramsOf(phone('010 1234 5678'))).toEqual(['010-1234-5678']);
    expect(phone('1234')).toBeUndefined();
    const business = businessNumberMatches(shops.businessRegistrationNumber);
    expect(paramsOf(business('123-45 67891'))).toEqual(['1234567891']);
    expect(business('123-45')).toBeUndefined();
    expect(business('12345678912')).toBeUndefined();
    expect(business('123456789가')).toBeUndefined();
  });
});
