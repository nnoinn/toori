import { describe, expect, it } from 'vitest';

import {
  isServiceTypeOf,
  SERVICE_TYPES_BY_CATEGORY,
  type ServiceType,
  type ShopCategory,
} from './catalog';
import {
  compactText,
  guessServiceType,
  otherServiceType,
  type SearchTerm,
  searchTermsOf,
} from './service-words';

// 샵들이 실제로 적는 이름 모양으로 만든 표. 사전에 낱말을 더하면 여기에도 한 줄을 더한다
const HAIR_NAMES: [string, ServiceType | null][] = [
  // 커트
  ['커트', 'cut'],
  ['여성 커트', 'cut'],
  ['여성 컷트', 'cut'],
  ['남성컷', 'cut'],
  ['디자인커트', 'cut'],
  ['앞머리', 'cut'],
  ['학생 커트 (샴푸 포함)', 'cut'],
  ['커트+드라이', 'cut'],
  ['드라이 커트', 'cut'],
  ['볼륨 커트', 'cut'],
  ['투블럭', 'cut'],
  ['스킨 페이드', 'cut'],
  ['Hair Cut', 'cut'],
  // 펌
  ['일반펌', 'perm'],
  ['디지털 펌', 'perm'],
  ['매직', 'perm'],
  ['볼륨 매직', 'perm'],
  ['매직셋팅', 'perm'],
  ['세팅 (기장 추가 별도)', 'perm'],
  ['파마', 'perm'],
  ['남자 다운펌', 'perm'],
  ['다운펌+커트', 'perm'],
  ['커트 포함 디지털펌', 'perm'],
  ['디지털펌(커트, 클리닉 포함)', 'perm'],
  ['앞머리 펌', 'perm'],
  ['뿌리펌', 'perm'],
  ['뿌리 볼륨', 'perm'],
  ['매직 클리닉', 'perm'],
  ['영양펌', 'perm'],
  ['C컬', 'perm'],
  ['웨이브', 'perm'],
  ['탈색모 펌', 'perm'],
  // 염색
  ['염색', 'color'],
  ['뿌염', 'color'],
  ['뿌리 (3cm)', 'color'],
  ['새치 커버', 'color'],
  ['전체 컬러', 'color'],
  ['애쉬 브라운', 'color'],
  ['탈색 1회', 'color'],
  ['발레아쥬', 'color'],
  ['발레야주', 'color'],
  ['시크릿 투톤', 'color'],
  ['블랙빼기', 'color'],
  ['뿌리염색+클리닉', 'color'],
  ['커트 + 염색', 'color'],
  ['헤어 매니큐어', 'color'],
  // 클리닉
  ['클리닉', 'clinic'],
  ['크리닉', 'clinic'],
  ['트리트먼트', 'clinic'],
  ['두피 스케일링', 'clinic'],
  ['손상모 케어', 'clinic'],
  ['탈색모 클리닉', 'clinic'],
  ['염색모발 전용 클리닉', 'clinic'],
  ['커트+클리닉', 'clinic'],
  // 기타(고를 종류가 없다)
  ['드라이', 'hair_other'],
  ['웨이브 드라이', 'hair_other'],
  ['셋팅 드라이', 'hair_other'],
  ['헤어 셋팅', 'hair_other'],
  // 아는 낱말이 없다
  ['붙임머리', null],
  ['샴푸', null],
  ['업스타일', null],
  ['디자이너 추천', null],
  ['', null],
];

const NAIL_LASH_NAMES: [string, ServiceType | null][] = [
  // 젤네일
  ['젤네일', 'gel_nail'],
  ['젤 원컬러', 'gel_nail'],
  ['원컬러 (케어 포함)', 'gel_nail'],
  ['젤네일 원컬러(자샵 제거 무료)', 'gel_nail'],
  ['젤네일+제거', 'gel_nail'],
  ['젤네일 제거 포함', 'gel_nail'],
  ['젤제거+원컬러', 'gel_nail'],
  ['타샵 제거 후 젤네일', 'gel_nail'],
  ['쏙오프 + 이달의 아트', 'gel_nail'],
  ['이달의 아트', 'gel_nail'],
  ['그라데이션', 'gel_nail'],
  ['손톱 연장', 'gel_nail'],
  ['기본 케어 + 원컬러', 'gel_nail'],
  ['웨딩 네일', 'gel_nail'],
  // 케어
  ['손톱 케어', 'nail_care'],
  ['네일 케어', 'nail_care'],
  ['큐티클 정리', 'nail_care'],
  ['젤 제거', 'nail_care'],
  ['젤네일 제거', 'nail_care'],
  ['타샵 제거', 'nail_care'],
  ['쏙오프', 'nail_care'],
  ['젤 제거 + 케어', 'nail_care'],
  // 페디
  ['젤 페디큐어', 'pedicure'],
  ['패디 원컬러', 'pedicure'],
  ['페디 젤 제거', 'pedicure'],
  ['발 각질 케어', 'pedicure'],
  ['풋 케어', 'pedicure'],
  // 속눈썹
  ['속눈썹 연장', 'lash_extension'],
  ['래쉬 연장', 'lash_extension'],
  ['볼륨 연장 100가닥', 'lash_extension'],
  ['속눈썹 제거', 'lash_extension'],
  ['속눈썹 연장 제거', 'lash_extension'],
  ['속눈썹 펌', 'lash_perm'],
  ['래쉬펌', 'lash_perm'],
  ['래쉬 리프트', 'lash_perm'],
  ['속눈썹 펌 + 영양', 'lash_perm'],
  ['펌', 'lash_perm'],
  ['Lash Lift', 'lash_perm'],
  // 기타(고를 종류가 없다)
  ['눈썹 정리', 'nail_lash_other'],
  ['눈썹펌', 'nail_lash_other'],
  ['왁싱', 'nail_lash_other'],
  // 아는 낱말이 없다
  ['핸드 마사지', null],
  ['상담', null],
];

const cases = [
  ...HAIR_NAMES.map(([name, type]) => ({ category: 'hair' as const, name, type })),
  ...NAIL_LASH_NAMES.map(([name, type]) => ({ category: 'nail_lash' as const, name, type })),
];

describe('메뉴 이름으로 서비스 종류 정하기 (S-106)', () => {
  it.each(cases)('$category "$name" → $type', ({ category, name, type }) => {
    expect(guessServiceType(category, name)).toBe(type);
  });

  it('띄어쓰기와 영어 대소문자가 달라도 같은 종류다', () => {
    for (const { category, name, type } of cases) {
      expect(guessServiceType(category, `  ${name.toUpperCase()}  `), name).toBe(type);
      if (!/[a-z]/i.test(name)) {
        expect(guessServiceType(category, compactText(name)), `붙여 쓴 ${name}`).toBe(type);
      }
    }
  });

  it('그 업종의 종류만 준다. 고를 종류가 없는 업종의 이름은 다른 업종 종류로 가지 않는다', () => {
    const names = cases.map((item) => item.name);
    for (const category of ['hair', 'nail_lash'] satisfies ShopCategory[]) {
      for (const name of names) {
        const type = guessServiceType(category, name);
        expect(type === null || isServiceTypeOf(category, type), `${category} ${name}`).toBe(true);
      }
    }
    expect(guessServiceType('hair', '속눈썹 연장')).toBeNull();
    expect(guessServiceType('nail_lash', '커트')).toBeNull();
  });

  it('종류 이름을 그대로 적으면 그 종류다', () => {
    for (const [category, types] of Object.entries(SERVICE_TYPES_BY_CATEGORY)) {
      for (const { key, label } of types) {
        if (label === '기타') continue;
        expect(guessServiceType(category as ShopCategory, label), label).toBe(key);
      }
    }
  });

  it('업종마다 기타가 하나씩 있다', () => {
    expect(otherServiceType('hair')).toBe('hair_other');
    expect(otherServiceType('nail_lash')).toBe('nail_lash_other');
  });
});

describe('검색어 한 낱말 넓히기 (C-210)', () => {
  const SAECHI = ['새치염색', '새치컬러', '새치칼라', '새치커버'];
  const LASH_PERM = ['펌', '파마', '퍼머'].flatMap((perm) =>
    ['래쉬', '래시', '속눈썹'].map((lash) => `${lash}${perm}`),
  );
  const table: [string, SearchTerm][] = [
    // 종류를 뜻하는 말과 다르게 부르는 말: 그 종류의 매물이 딱 맞는 결과다
    ['커트', { names: ['커트', '컷'], types: ['cut'], similarTypes: [] }],
    ['컷', { names: ['컷', '커트'], types: ['cut'], similarTypes: [] }],
    ['컷트', { names: ['컷트', '커트', '컷'], types: ['cut'], similarTypes: [] }],
    ['펌', { names: ['펌', '파마', '퍼머'], types: ['perm', 'lash_perm'], similarTypes: [] }],
    ['컬러', { names: ['컬러', '염색', '칼라'], types: ['color'], similarTypes: [] }],
    ['패디', { names: ['패디', '페디'], types: ['pedicure'], similarTypes: [] }],
    ['패디큐어', { names: ['패디큐어', '페디큐어'], types: ['pedicure'], similarTypes: [] }],
    [
      '래쉬',
      {
        names: ['래쉬', '래시', '속눈썹'],
        types: ['lash_extension', 'lash_perm'],
        similarTypes: [],
      },
    ],
    ['네일', { names: ['네일'], types: ['gel_nail', 'nail_care', 'pedicure'], similarTypes: [] }],
    [
      '미용실',
      {
        names: ['미용실'],
        types: ['cut', 'perm', 'color', 'clinic', 'hair_other'],
        similarTypes: [],
      },
    ],
    // 종류 안의 한 가지: 이름에 그 말이 있는 매물이 딱 맞고, 같은 종류는 비슷한 결과다
    ['뿌염', { names: ['뿌염', '뿌리염색'], types: [], similarTypes: ['color'] }],
    ['뿌리', { names: ['뿌리', '뿌염'], types: [], similarTypes: ['color'] }],
    // 띄어 적은 '새치 커버'·'투 블럭'·'투 블록'의 뒷말도 붙여 적은 것처럼 찾는다. 적은 말로는 종류를 몰라서 넓힌 말로 본다
    ['커버', { names: ['커버', '새치염색'], types: [], similarTypes: ['color'] }],
    ['블럭', { names: ['블럭', '투블록'], types: [], similarTypes: ['cut'] }],
    ['블록', { names: ['블록', '투블럭'], types: [], similarTypes: ['cut'] }],
    // 앞말 '투'에도 종류가 있어야 '투 블럭'의 비슷한 결과에 커트가 나온다(낱말마다 맞아야 한다)
    ['투', { names: ['투'], types: [], similarTypes: ['cut'] }],
    ['매직', { names: ['매직', '스트레이트'], types: [], similarTypes: ['perm'] }],
    ['새치염색', { names: SAECHI, types: [], similarTypes: ['color'] }],
    // 남자/남성, 컷/커트를 둘 다 바꿔서 '남성 커트'도 딱 맞게 찾는다
    [
      '남자컷',
      { names: ['남자컷', '남자커트', '남성컷', '남성커트'], types: [], similarTypes: ['cut'] },
    ],
    ['여성', { names: ['여성', '여자'], types: [], similarTypes: [] }],
    // '펌'이 들어 있어도 속눈썹 말이 없으면 속눈썹 펌이 아니다
    ['다운펌', { names: ['다운펌', '다운파마', '다운퍼머'], types: [], similarTypes: ['perm'] }],
    ['네일아트', { names: ['네일아트'], types: [], similarTypes: ['gel_nail'] }],
    // 미용실에서도 쓰는 말(컬러·펌·케어)이 들어 있어도 네일·속눈썹 말이 있으면 그쪽 종류다.
    // 적은 말로 종류가 나오면 넓힌 말('원염색' → 염색)로는 보지 않는다
    ['원컬러', { names: ['원컬러', '원염색', '원칼라'], types: [], similarTypes: ['gel_nail'] }],
    ['손톱케어', { names: ['손톱케어'], types: [], similarTypes: ['nail_care'] }],
    ['래쉬펌', { names: LASH_PERM, types: ['lash_perm'], similarTypes: [] }],
    ['제거', { names: ['제거', '오프'], types: [], similarTypes: ['nail_care'] }],
    ['오프', { names: ['오프', '제거'], types: [], similarTypes: ['nail_care'] }],
    // 두 업종에서 쓰는 말
    ['케어', { names: ['케어'], types: ['nail_care'], similarTypes: ['clinic'] }],
    // '기타'에 드는 말은 비슷한 결과를 넓히지 않는다(기타끼리는 비슷하지 않다)
    ['드라이', { names: ['드라이'], types: [], similarTypes: [] }],
    // 사전에 없는 말(샵·디자이너 이름)은 적은 그대로만 찾는다
    ['한대앞', { names: ['한대앞'], types: [], similarTypes: [] }],
    ['지수', { names: ['지수'], types: [], similarTypes: [] }],
  ];

  it.each(table)('%s', (word, expected) => {
    expect(searchTermsOf(word)).toEqual(expected);
  });

  it('빈칸은 빼고 영어는 소문자로 본다. 빈 말은 아무것도 찾지 않는다', () => {
    expect(searchTermsOf(' 뿌리 염색 ')).toEqual(searchTermsOf('뿌리염색'));
    expect(searchTermsOf('Pedi').names).toEqual(['pedi']);
    expect(searchTermsOf('  ')).toEqual({ names: [], types: [], similarTypes: [] });
  });

  it('첫 번째 이름은 늘 적은 말이고, 겹치는 이름이나 종류를 주지 않는다', () => {
    const words = [...table.map(([word]) => word), '컷트', '볼륨스트레이트', '젤네일', '기타'];
    for (const word of words) {
      const { names, types, similarTypes } = searchTermsOf(word);
      expect(names[0], word).toBe(compactText(word));
      expect(new Set(names).size, word).toBe(names.length);
      expect(new Set([...types, ...similarTypes]).size, word).toBe(
        types.length + similarTypes.length,
      );
    }
  });

  it('묶음의 말을 길게 이어 적어도 찾는 말이 끝없이 늘지 않는다', () => {
    const { names } = searchTermsOf(
      '남자여자어린이커트펌매직셋팅뿌염컬러탈색브릿지클리닉페디래쉬제거',
    );
    expect(names.length).toBeLessThanOrEqual(16);
  });

  it('자바스크립트가 미리 가진 이름을 적어도 멈추지 않는다', () => {
    for (const word of ['constructor', '__proto__', 'toString']) {
      expect(searchTermsOf(word)).toEqual({
        names: [word.toLowerCase()],
        types: [],
        similarTypes: [],
      });
    }
  });
});
