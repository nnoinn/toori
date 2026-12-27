// 운영자 목록 검색 조건 (#1075). 손님 검색(C-210, src/features/map/search.ts)과 같은 규칙으로 찾는다.
// - 띄어쓰기와 대소문자는 보지 않는다. 예: '샘플헤어' → '샘플 헤어'
// - 띄어 쓴 낱말은 모두 맞아야 하고, 낱말마다 맞는 칸이 달라도 된다. 예: '중앙역 커트' → 샵 이름에 중앙역, 메뉴에 커트
// - 메뉴는 공통 사전(searchTermsOf)으로 넓힌 말과 그 말이 뜻하는 종류로도 찾는다(컷 → 커트, 컬러 → 염색). 샵·사람 이름은 적은 말로만 찾는다
// - 번호(예약번호·휴대폰·사업자등록번호)는 검색어 전체나 낱말 하나로 찾는다. 예: '010 1234 5678', '샘플 1234'
// 손님 화면의 '비슷한 결과'는 두지 않는다. 운영자는 정해진 것을 찾는 일이 많다

import 'server-only';

import { and, eq, exists, ilike, inArray, or, type SQL, sql, type SQLWrapper } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import type { getDb } from '@/db';
import { slotWindowMenus } from '@/db/schema';
import { parseSearchKeyword, SEARCH_SPACES, searchTerms } from '@/features/map/search';
import { BUSINESS_NUMBER_DIGITS } from '@/lib/business-number';
import { normalizePhone } from '@/lib/phone';
import type { SearchTerm } from '@/server/policy';

import { containsPattern, reservationCodePattern } from './lookup';

type DbReader = Pick<ReturnType<typeof getDb>, 'select'>;

type SearchFields = {
  /** 낱말 하나를 찾는 칸들. 하나라도 맞으면 그 낱말은 맞은 것이다 */
  word: (term: SearchTerm) => SQL[];
  /** 번호로 찾는 조건. 번호 모양이 아니면 undefined */
  number?: (text: string) => SQL | undefined;
};

/** 검색어 → 조건. 검색어가 없으면 undefined(모두) */
export function searchCondition(query: string, fields: SearchFields): SQL | undefined {
  const keyword = parseSearchKeyword(query);
  if (!keyword) return undefined;
  const everyWord = and(
    ...searchTerms(keyword).map((term) => or(...fields.word(term), fields.number?.(term.names[0]))),
  );
  return or(everyWord, fields.number?.(query));
}

function columnIncludes(column: SQLWrapper, word: string): SQL {
  return ilike(sql`translate(${column}, ${SEARCH_SPACES}, '')`, containsPattern(word));
}

/** 샵·사람 이름, 이메일, 문의 내용처럼 적은 말 그대로 찾는 칸 */
export function textMatches(term: SearchTerm, ...columns: SQLWrapper[]): SQL[] {
  return columns.map((column) => columnIncludes(column, term.names[0]));
}

/** 메뉴 이름(넓힌 말로)과 서비스 종류(그 말이 뜻하는 종류로) */
export function menuMatches(
  term: SearchTerm,
  menu: { menuName: AnyPgColumn; serviceType: AnyPgColumn },
): SQL[] {
  return [
    ...term.names.map((name) => columnIncludes(menu.menuName, name)),
    ...(term.types.length > 0 ? [inArray(menu.serviceType, term.types)] : []),
  ];
}

/** 시간대 매물에 담긴 서비스 중 하나라도 맞는지 */
export function windowMenuMatches(db: DbReader, term: SearchTerm, windowId: AnyPgColumn): SQL {
  return exists(
    db
      .select({ found: sql`1` })
      .from(slotWindowMenus)
      .where(
        and(eq(slotWindowMenus.windowId, windowId), or(...menuMatches(term, slotWindowMenus))),
      ),
  );
}

/** 예약번호 일부. 하이픈만 적으면 모든 번호에 맞으므로 찾지 않는다 */
export function reservationCodeMatches(column: AnyPgColumn): (text: string) => SQL | undefined {
  return (text) =>
    /^[-\s]*$/.test(text) ? undefined : ilike(column, reservationCodePattern(text));
}

/** 휴대폰 전체 번호 */
export function phoneMatches(column: AnyPgColumn): (text: string) => SQL | undefined {
  return (text) => {
    const phone = normalizePhone(text);
    return phone ? eq(column, phone) : undefined;
  };
}

/** 사업자등록번호 전체. 하이픈·공백은 있어도 된다 */
export function businessNumberMatches(column: AnyPgColumn): (text: string) => SQL | undefined {
  return (text) => {
    const digits = text.replace(/[-\s]/g, '');
    return digits.length === BUSINESS_NUMBER_DIGITS && /^\d+$/.test(digits)
      ? eq(column, digits)
      : undefined;
  };
}
