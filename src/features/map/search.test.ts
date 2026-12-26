import { describe, expect, it } from 'vitest';

import { searchTermsOf } from '@/server/policy';

import {
  containsPattern,
  matchesSearchKeyword,
  parseSearchKeyword,
  SEARCH_MAX_LENGTH,
  SEARCH_MAX_WORDS,
  SEARCH_SPACES,
  type SearchKeyword,
  type SearchMatch,
  searchTerms,
} from './search';

describe('검색어 읽기 (C-210)', () => {
  it('앞뒤 빈칸을 지우고 빈칸을 하나로, 단어로 나눈다', () => {
    expect(parseSearchKeyword('  한대앞   펌 ')).toEqual({
      text: '한대앞 펌',
      words: ['한대앞', '펌'],
    });
  });

  it('비었거나 빈칸뿐이면 null', () => {
    expect(parseSearchKeyword(undefined)).toBeNull();
    expect(parseSearchKeyword('')).toBeNull();
    expect(parseSearchKeyword('   ')).toBeNull();
  });

  it('주소창에 여러 번 오면 첫 번째', () => {
    expect(parseSearchKeyword(['커트', '펌'])?.text).toBe('커트');
  });

  it('같은 단어는 한 번만, 단어 수와 길이는 상한까지', () => {
    expect(parseSearchKeyword('펌 펌 커트')).toEqual({ text: '펌 커트', words: ['펌', '커트'] });
    const many = Array.from({ length: SEARCH_MAX_WORDS + 2 }, (_, i) => `단어${i}`).join(' ');
    expect(parseSearchKeyword(many)?.words).toHaveLength(SEARCH_MAX_WORDS);
    const long = '가'.repeat(SEARCH_MAX_LENGTH + 10);
    expect(parseSearchKeyword(long)?.text).toHaveLength(SEARCH_MAX_LENGTH);
  });

  it('길이 상한은 앞 빈칸을 지운 뒤에 세고, 자른 끝에 남은 빈칸은 지운다(빈 단어를 만들지 않는다)', () => {
    expect(parseSearchKeyword(`   ${'가'.repeat(SEARCH_MAX_LENGTH)}`)?.text).toBe(
      '가'.repeat(SEARCH_MAX_LENGTH),
    );
    const word = '나'.repeat(SEARCH_MAX_LENGTH - 1);
    expect(parseSearchKeyword(`${word} 커트`)).toEqual({ text: word, words: [word] });
  });

  it('DB가 받지 않는 널 글자는 지운다. 주소에만 있을 수 있고, 그대로 찾으면 매물을 아예 불러오지 못한다', () => {
    expect(parseSearchKeyword('\0')).toBeNull();
    expect(parseSearchKeyword(' \0 \0 ')).toBeNull();
    expect(parseSearchKeyword('펌\0')).toEqual({ text: '펌', words: ['펌'] });
    // 지운 자리에 빈 낱말이 남지 않는다(빈 낱말은 모든 매물에 맞는다)
    expect(parseSearchKeyword('한대앞 \0 펌')).toEqual({
      text: '한대앞 펌',
      words: ['한대앞', '펌'],
    });
  });

  it('길이 상한에서 그림 문자가 반으로 잘리면 남은 반쪽을 버린다. 남기면 서버와 화면의 글자가 달라져 오류가 난다', () => {
    const word = 'a'.repeat(SEARCH_MAX_LENGTH - 1);
    expect(parseSearchKeyword(`${word}😀`)).toEqual({ text: word, words: [word] });
    // 자르지 않은 그림 문자는 그대로다(여러 글자를 이은 것도)
    expect(parseSearchKeyword('💇‍♀️ 펌😀')?.words).toEqual(['💇‍♀️', '펌😀']);
  });
});

describe('검색어 맞추기 (C-210)', () => {
  it('% _ \\ 는 글자 그대로 찾는다', () => {
    expect(containsPattern('50%')).toBe('%50\\%%');
    expect(containsPattern('a_b')).toBe('%a\\_b%');
    expect(containsPattern('a\\b')).toBe('%a\\\\b%');
    expect(containsPattern('펌')).toBe('%펌%');
  });

  it('서비스 종류는 이름에 단어가 들어 있거나 그 종류·업종을 뜻하는 말이면 맞는다(정책값 이름, 공통 사전)', () => {
    const typesFound = (text: string) =>
      ['cut', 'perm', 'color', 'gel_nail', 'nail_care', 'pedicure', 'lash_perm'].filter((type) =>
        matchesSearchKeyword(parseSearchKeyword(text)!, { shopName: '샘플', serviceType: type }),
      );
    expect(typesFound('펌')).toEqual(['perm', 'lash_perm']);
    // 종류를 뜻하는 말(12/22 nnoinn): 컬러 → 염색, 네일 → 젤네일·케어·페디
    expect(typesFound('컬러')).toEqual(['color']);
    expect(typesFound('네일')).toEqual(['gel_nail', 'nail_care', 'pedicure']);
    expect(typesFound('없는말')).toEqual([]);
  });

  it('단어마다 샵 이름·메뉴 이름·서비스 종류 중 한 곳에 있으면 맞고, 모든 단어가 맞아야 한다', () => {
    const slot = { shopName: '샘플 헤어 한대앞', menuName: '볼륨 매직', serviceType: 'perm' };
    expect(matchesSearchKeyword(parseSearchKeyword('한대앞')!, slot)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('매직')!, slot)).toBe(true);
    // 메뉴 이름에 없어도 서비스 종류 이름(펌)으로 맞는다
    expect(matchesSearchKeyword(parseSearchKeyword('한대앞 펌')!, slot)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('한대앞 커트')!, slot)).toBe(false);
  });

  it('디자이너 이름(S-110)으로도 맞고, 다른 곳과 섞어 쓸 수 있다. 이름이 없으면 디자이너로는 맞지 않는다', () => {
    const slot = {
      shopName: '샘플 헤어 한대앞',
      menuName: '여성 커트',
      serviceType: 'cut',
      designerName: '지수',
    };
    expect(matchesSearchKeyword(parseSearchKeyword('지수')!, slot)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('지수 커트')!, slot)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('한대앞 지수')!, slot)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('민지')!, slot)).toBe(false);
    expect(matchesSearchKeyword(parseSearchKeyword('지수')!, { ...slot, designerName: null })).toBe(
      false,
    );
  });

  it('영문은 대소문자를 가리지 않는다', () => {
    expect(matchesSearchKeyword(parseSearchKeyword('toori')!, { shopName: 'Toori Hair' })).toBe(
      true,
    );
    expect(matchesSearchKeyword(parseSearchKeyword('TOORI')!, { shopName: 'Toori Hair' })).toBe(
      true,
    );
  });

  it('띄어쓰기를 가리지 않는다(12/19 회의): 붙여 쓴 검색어가 띄어 쓴 샵·메뉴·디자이너·서비스 종류 이름에 맞는다', () => {
    const slot = {
      shopName: '샘플 헤어 한대앞',
      menuName: '여성 커트',
      serviceType: 'lash_perm',
      designerName: '김 지수',
    };
    expect(matchesSearchKeyword(parseSearchKeyword('샘플헤어')!, slot)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('여성커트')!, slot)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('김지수')!, slot)).toBe(true);
    // 서비스 종류 이름은 '속눈썹 펌'(정책값)
    expect(matchesSearchKeyword(parseSearchKeyword('속눈썹펌')!, slot)).toBe(true);
    // 영문은 띄어쓰기·대소문자 모두 보지 않는다
    expect(matchesSearchKeyword(parseSearchKeyword('toorihair')!, { shopName: 'Toori Hair' })).toBe(
      true,
    );
    // 이름이 붙어 있으면 띄어 쓴 검색어도 맞는다
    expect(matchesSearchKeyword(parseSearchKeyword('샘플 헤어')!, { shopName: '샘플헤어' })).toBe(
      true,
    );
    // 붙여 쓴 단어도 모두 맞아야 한다
    expect(matchesSearchKeyword(parseSearchKeyword('샘플헤어 여성커트')!, slot)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('샘플헤어 남성커트')!, slot)).toBe(false);
  });

  it('띄어쓰기를 지워도 여러 칸을 이어 붙여 찾지는 않는다(샵 이름 끝 + 메뉴 이름 앞)', () => {
    const slot = { shopName: '샘플 헤어', menuName: '여성 커트' };
    expect(matchesSearchKeyword(parseSearchKeyword('헤어여성')!, slot)).toBe(false);
  });

  it('DB에서 지우는 빈칸(SEARCH_SPACES)은 메모리에서 지우는 빈칸(\\s)과 같은 글자다', () => {
    const spaces = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter(
      (char) => /\s/.test(char),
    );
    expect(SEARCH_SPACES).toBe(spaces.join(''));
  });

  it('메뉴 이름·서비스 종류·디자이너 이름을 모르면 샵 이름으로만 본다', () => {
    const card = { shopName: '샘플 헤어 한대앞' };
    expect(matchesSearchKeyword(parseSearchKeyword('한대앞')!, card)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('펌')!, card)).toBe(false);
  });
  it('다르게 부르는 말(12/22 nnoinn): 메뉴 이름은 공통 사전으로 넓힌 말로도 찾는다', () => {
    const found = (text: string, menuName: string, serviceType = 'hair_other') =>
      matchesSearchKeyword(parseSearchKeyword(text)!, {
        shopName: '샘플 헤어',
        menuName,
        serviceType,
      });
    expect(found('남자컷', '남성 커트')).toBe(true);
    expect(found('볼륨매직', '볼륨 매직')).toBe(true);
    expect(found('컷', '여성 커트')).toBe(true);
    expect(found('패디', '페디 젤')).toBe(true);
    // 띄어 적은 '뿌리 염색'도 '뿌염' 메뉴를 찾는다(낱말마다 넓힌다: 뿌리 → 뿌염, 염색 → 염색 종류)
    expect(found('뿌리 염색', '뿌염', 'color')).toBe(true);
    expect(found('뿌염', '뿌리 염색 (기장 추가)', 'color')).toBe(true);
    expect(found('새치 커버', '새치 염색', 'color')).toBe(true);
    expect(found('투 블럭', '투블록 커트', 'cut')).toBe(true);
    expect(found('투 블록', '투블럭 커트', 'cut')).toBe(true);
    // 넓힌 말도 낱말은 모두 맞아야 한다
    expect(found('남자컷 펌', '남성 커트')).toBe(false);
  });

  it('샵 이름과 디자이너 이름은 손님이 적은 말로만 찾는다(바꾼 말로는 찾지 않는다)', () => {
    const slot = {
      shopName: '파마 하우스',
      menuName: '여성 커트',
      serviceType: 'cut',
      designerName: '파마 장인',
    };
    expect(matchesSearchKeyword(parseSearchKeyword('파마')!, slot)).toBe(true);
    // '펌'은 '파마'와 같은 말이지만 샵·디자이너 이름에서는 찾지 않는다(메뉴 이름은 찾는다)
    expect(matchesSearchKeyword(parseSearchKeyword('펌')!, slot)).toBe(false);
    expect(matchesSearchKeyword(parseSearchKeyword('펌')!, { ...slot, menuName: '파마' })).toBe(
      true,
    );
  });

  it('낱말마다 넓힌 말은 공통 사전(searchTermsOf)을 낱말 순서대로 쓰고, 같은 검색어로는 한 번만 만든다', () => {
    const keyword = parseSearchKeyword('남자컷 뿌염')!;
    expect(searchTerms(keyword)).toEqual([searchTermsOf('남자컷'), searchTermsOf('뿌염')]);
    expect(searchTerms(keyword)).toBe(searchTerms(keyword));
  });
});

describe('비슷한 결과 (C-210, 12/22 nnoinn)', () => {
  const similar: SearchMatch = { kind: 'similar' };
  const as = (text: string, match: SearchMatch): SearchKeyword => ({
    ...parseSearchKeyword(text)!,
    match,
  });
  const anyColor = { shopName: '샘플 헤어', menuName: '전체 염색', serviceType: 'color' };
  const rootColor = { shopName: '샘플 헤어', menuName: '뿌리 염색', serviceType: 'color' };
  const cut = { shopName: '샘플 헤어', menuName: '여성 커트', serviceType: 'cut' };

  it('그 말이 들어가는 종류의 다른 매물만 비슷한 결과다. 딱 맞는 매물은 비슷한 결과가 아니다', () => {
    // '뿌염' → 이름에 뿌염이 없는 염색 매물
    expect(matchesSearchKeyword(as('뿌염', similar), anyColor)).toBe(true);
    expect(matchesSearchKeyword(parseSearchKeyword('뿌염')!, anyColor)).toBe(false);
    expect(matchesSearchKeyword(as('뿌염', similar), rootColor)).toBe(false);
    expect(matchesSearchKeyword(parseSearchKeyword('뿌염')!, rootColor)).toBe(true);
    expect(matchesSearchKeyword(as('뿌염', similar), cut)).toBe(false);
    // '매직' → 다른 펌 매물
    const digital = { shopName: '샘플 헤어', menuName: '디지털 펌', serviceType: 'perm' };
    expect(matchesSearchKeyword(as('매직', similar), digital)).toBe(true);
    // 종류를 뜻하는 말은 그 종류가 딱 맞는 결과라 비슷한 결과가 따로 없다('컬러' → 염색)
    expect(matchesSearchKeyword(as('컬러', similar), anyColor)).toBe(false);
  });

  it('낱말마다 딱 맞거나 그 말이 들어가는 종류여야 한다(샵 이름처럼 종류가 없는 낱말은 딱 맞아야 한다)', () => {
    const handae = { ...anyColor, shopName: '샘플 한대앞' };
    expect(matchesSearchKeyword(as('한대앞 뿌염', similar), handae)).toBe(true);
    expect(matchesSearchKeyword(as('한대앞 뿌염', similar), anyColor)).toBe(false);
    expect(
      matchesSearchKeyword(as('한대앞 뿌염', similar), { ...cut, shopName: '샘플 한대앞' }),
    ).toBe(false);
  });

  it("'새치 커버'·'투 블럭'처럼 띄어 써도 붙여 쓴 것과 같은 매물이 딱 맞고, 같은 매물이 비슷한 결과다", () => {
    const menus = [
      ['새치 염색', 'color'],
      ['뿌리 염색', 'color'],
      ['남성 투블럭', 'cut'],
      ['투블록 커트', 'cut'],
      ['여성 커트', 'cut'],
      ['디지털 펌', 'perm'],
    ] as const;
    const found = (text: string, match?: SearchMatch) =>
      menus
        .filter(([menuName, serviceType]) =>
          matchesSearchKeyword(
            { ...parseSearchKeyword(text)!, match },
            { shopName: '샘플 헤어', menuName, serviceType },
          ),
        )
        .map(([menuName]) => menuName);
    for (const text of ['새치커버', '새치 커버']) {
      expect(found(text), text).toEqual(['새치 염색']);
      expect(found(text, similar), text).toEqual(['뿌리 염색']);
    }
    for (const text of ['투블럭', '투 블럭', '투블록', '투 블록']) {
      expect(found(text), text).toEqual(['남성 투블럭', '투블록 커트']);
      expect(found(text, similar), text).toEqual(['여성 커트']);
    }
  });

  it('낱말 N개 이상(atLeast): 딱 맞는 낱말 수로 세고, 그 말이 들어가는 종류는 세지 않는다', () => {
    const handaeCut = { ...cut, shopName: '샘플 한대앞' };
    const digital = { shopName: '샘플 중앙', menuName: '디지털 펌', serviceType: 'perm' };
    const magic = { shopName: '샘플 중앙', menuName: '남성 매직', serviceType: 'perm' };
    const atLeast = (words: number): SearchMatch => ({ kind: 'atLeast', words });
    // '한대앞 매직 남자': 한대앞 샵의 커트는 1개, 남성 매직은 2개(매직·남자→남성)가 맞는다
    expect(matchesSearchKeyword(as('한대앞 매직 남자', atLeast(1)), handaeCut)).toBe(true);
    expect(matchesSearchKeyword(as('한대앞 매직 남자', atLeast(2)), handaeCut)).toBe(false);
    expect(matchesSearchKeyword(as('한대앞 매직 남자', atLeast(2)), magic)).toBe(true);
    expect(matchesSearchKeyword(as('한대앞 매직 남자', atLeast(3)), magic)).toBe(false);
    // 펌은 '매직'이 들어가는 종류일 뿐 딱 맞지 않는다
    expect(matchesSearchKeyword(as('한대앞 매직 남자', atLeast(1)), digital)).toBe(false);
  });
});
