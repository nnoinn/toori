// 검색어 (C-210). 매물 목록 주소창 ?q= 에 두고, 목록 조회(slot-list/queries.ts)와 화면이 같은 함수로 읽는다.
// 범위는 지금 고른 동네이고 필터·정렬과 같이 쓴다(🟡 docs/stage3-spec.md C-210).
// 찾는 곳: 샵 이름, 메뉴 이름(원장님이 정한 이름), 서비스 종류(커트·펌 같은 고정 목록, 정책값), 디자이너 이름(S-110).
// 띄어 쓴 낱말은 모두 맞아야 한다(낱말마다 네 곳 중 한 곳에 들어 있으면 된다).
// 예: "한대앞 펌" → 샵 이름에 '한대앞'이 있고 메뉴나 서비스 종류에 '펌'이 있는 매물, "지수 커트" → 지수(디자이너 이름)의 커트
// 찾는 곳의 띄어쓰기와 대소문자는 보지 않는다(12/19 회의). 예: "샘플헤어" → 샵 이름 '샘플 헤어', "여성커트" → 메뉴 '여성 커트'
// 낱말마다 공통 사전(searchTermsOf, 기술 가이드 4장 37)으로 다르게 부르는 말까지 넓힌다(12/22 nnoinn).
//   - 메뉴 이름은 바꾼 말로도 찾는다("남자컷" → '남성 커트'). 샵 이름과 디자이너 이름은 손님이 적은 말로만 찾는다
//   - 종류를 뜻하는 말이면 그 종류의 매물도 딱 맞는다("컬러" → 염색, "네일" → 젤네일·케어·페디)
// 딱 맞는 결과 아래에는 '비슷한 결과'를 나눠 보여 준다(SearchMatch).

import { compactText, type SearchTerm, searchTermsOf } from '@/server/policy';

export const SEARCH_PARAM = 'q';

/** 검색어 길이와 단어 수 상한. 넘는 부분은 버린다(조회 조건이 너무 길어지지 않게) */
export const SEARCH_MAX_LENGTH = 50;
export const SEARCH_MAX_WORDS = 5;

/**
 * 딱 맞는 결과가 아닌 것을 찾을 때(C-210 '비슷한 결과', 12/22 nnoinn).
 * - similar: 낱말마다 딱 맞거나 그 말이 들어가는 종류인데, 딱 맞지는 않는 매물. 예: "뿌염" → 이름에 뿌염이 없는 염색 매물
 * - atLeast: 낱말 가운데 words개 이상이 딱 맞는 매물. 딱 맞는 매물도 similar도 없을 때 쓴다. 예: "한대앞 매직 남자" → 한대앞 샵의 매물, 매직 매물
 */
export type SearchMatch = { kind: 'similar' } | { kind: 'atLeast'; words: number };

export type SearchKeyword = {
  /** 화면에 보여 주고 주소창에 두는 검색어(앞뒤 빈칸을 지우고 빈칸을 하나로) */
  text: string;
  /** 하나씩 맞춰 보는 단어(겹치지 않게, SEARCH_MAX_WORDS개까지) */
  words: string[];
  /** 없으면 딱 맞는 결과(낱말이 모두 맞는다). 주소창에서 읽은 검색어에는 없고, 비슷한 결과를 찾을 때만 붙인다 */
  match?: SearchMatch;
};

type SearchValue = string | string[] | undefined;

/**
 * 검색어에 둘 수 없는 글자. 널 글자(주소의 %00)는 DB가 받지 않아 조회가 실패하고, 반만 남은 그림 문자는
 * 서버와 화면이 다르게 그려 오류가 난다. u가 있어서 짝이 맞는 그림 문자는 지우지 않는다
 */
const BROKEN_CHARS = /[\0\uD800-\uDFFF]/gu;

/** 주소창 값(또는 입력한 글자)을 검색어로 읽는다. 비었으면 null */
export function parseSearchKeyword(value: SearchValue): SearchKeyword | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const trimmed = raw
    .replace(BROKEN_CHARS, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, SEARCH_MAX_LENGTH)
    // 자르면서 그림 문자가 반으로 나뉠 수 있어 한 번 더 지운다
    .replace(BROKEN_CHARS, '')
    .trim();
  if (!trimmed) return null;
  const words = [...new Set(trimmed.split(' '))].slice(0, SEARCH_MAX_WORDS);
  return { text: words.join(' '), words };
}

/** 입력한 글자를 그대로 찾는 ilike 패턴(% _ \ 는 글자로 찾는다) */
export function containsPattern(word: string): string {
  return `%${word.replace(/[\\%_]/g, '\\$&')}%`;
}

/**
 * 찾는 곳에서 지우고 보는 빈칸. JS의 \s와 같은 글자 전부다(search.test.ts가 지킨다).
 * DB(slot-list/queries.ts)는 이 글자들을 지우고 본다. DB의 \s는 서버 언어 설정마다 범위가 달라서 글자를 직접 적었다
 */
export const SEARCH_SPACES =
  '\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

// 같은 검색어로 매물·서비스를 많이 맞춰 보므로, 낱말 넓히기는 검색어마다 한 번만 한다
const termsByKeyword = new WeakMap<SearchKeyword, SearchTerm[]>();

/** 검색어 낱말마다 공통 사전으로 넓힌 말(낱말 순서 그대로). DB 조건(slot-list/queries.ts)도 이것으로 만든다 */
export function searchTerms(keyword: SearchKeyword): SearchTerm[] {
  let terms = termsByKeyword.get(keyword);
  if (!terms) {
    terms = keyword.words.map(searchTermsOf);
    termsByKeyword.set(keyword, terms);
  }
  return terms;
}

/** 맞춰 보는 것: 매물 하나, 또는 시간대의 서비스 하나 */
type SearchTarget = {
  shopName: string;
  menuName?: string;
  serviceType?: string;
  /** 디자이너 이름(S-110). 비어 있으면 null */
  designerName?: string | null;
};

/** 그 글자에 넓힌 말(compactText 모양)이 들어 있는지. 글자도 같은 모양으로 바꿔 본다 */
function includesTerm(text: string, term: string): boolean {
  return compactText(text).includes(term);
}

/**
 * 낱말 하나가 딱 맞는지. 샵 이름·디자이너 이름은 적은 말로, 메뉴 이름은 넓힌 말로, 서비스 종류는 그 말이 뜻하는 종류로 본다.
 * 메뉴 이름·서비스 종류·디자이너 이름을 모르거나 비었으면 그곳은 보지 않는다. DB 조건(slot-list/queries.ts)도 같은 규칙이다
 */
function wordMatches(term: SearchTerm, target: SearchTarget): boolean {
  const [typed] = term.names;
  const { menuName, serviceType, designerName } = target;
  return (
    includesTerm(target.shopName, typed) ||
    (designerName ? includesTerm(designerName, typed) : false) ||
    (menuName !== undefined && term.names.some((name) => includesTerm(menuName, name))) ||
    (serviceType !== undefined && (term.types as readonly string[]).includes(serviceType))
  );
}

/** 그 말이 들어가는 종류인지('비슷한 결과', 예: "뿌염" → 염색) */
function similarTypeMatches(term: SearchTerm, target: SearchTarget): boolean {
  return (
    target.serviceType !== undefined &&
    (term.similarTypes as readonly string[]).includes(target.serviceType)
  );
}

/**
 * 검색어에 맞는지 메모리에서 본다(목록 조회의 DB 조건과 같은 규칙). DB 조건으로 거르지 못하는 것(시간대 서비스)에 쓴다.
 * 검색어에 match가 있으면 그 방법으로 본다(SearchMatch)
 */
export function matchesSearchKeyword(keyword: SearchKeyword, target: SearchTarget): boolean {
  const terms = searchTerms(keyword);
  const exact = terms.map((term) => wordMatches(term, target));
  const { match } = keyword;
  if (!match) return exact.every(Boolean);
  if (match.kind === 'atLeast') return exact.filter(Boolean).length >= match.words;
  return (
    !exact.every(Boolean) &&
    terms.every((term, index) => exact[index] || similarTypeMatches(term, target))
  );
}
