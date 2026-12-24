// 서비스 이름 사전 (12/22 nnoinn). 한 사전을 두 곳이 같이 쓴다.
// - 메뉴 이름으로 서비스 종류 정하기(S-106): guessServiceType. 원장님은 이름만 적고, 틀릴 때만 종류를 바꾼다
// - 검색어 넓히기(C-210): searchTermsOf. 띄어쓰기가 다르거나 다른 말로 불러도 찾는다(컷 = 커트, 뿌염 = 뿌리 염색)
// 낱말을 더하면 둘이 같이 좋아진다. 출시 뒤에는 '결과 없음' 검색어를 모아 여기에 더한다.
// 사전에 낱말을 더할 때는 service-words.test.ts의 이름 표에도 한 줄을 더해, 다른 이름이 틀려지지 않는지 본다.

import { SERVICE_TYPES_BY_CATEGORY, type ServiceType, type ShopCategory } from './catalog';

/** 비교할 때 쓰는 모양: 빈칸을 모두 빼고 영어는 소문자로. 이름과 검색어를 같은 모양으로 바꿔 비교한다 */
export function compactText(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, '').toLowerCase();
}

type TypeRule = { type: ServiceType; words: readonly (string | RegExp)[] };

/**
 * 업종별 종류 낱말. 위에서부터 보고 낱말이 처음 들어 있는 줄의 종류로 정한다.
 * 묶음 메뉴("펌+커트")는 더 큰 시술이 먼저 오게 순서를 둔다. 영어는 따로 떨어진 낱말일 때만 본다(LATIN)
 */
const TYPE_RULES: Record<ShopCategory, readonly TypeRule[]> = {
  hair: [
    // 머리를 만져 주는 셋팅은 펌이 아니다
    { type: 'hair_other', words: [/드라이[셋세]팅|[셋세]팅드라이|(헤어|롤)[셋세]팅(?!펌)/] },
    {
      type: 'perm',
      words: ['펌', '파마', '퍼머', '매직', '스트레이트', '셋팅', '세팅', '디지털', '뿌리볼륨'],
    },
    {
      type: 'color',
      words: [
        ...['염색', '뿌염', '탈색', '블리치', '컬러', '칼라', '새치', '애쉬', '헤나', '매니큐어'],
        ...['하이라이트', '로우라이트', '옴브레', '브릿지', '브리지', '투톤', '톤다운', '톤업'],
        ...['블랙빼기', '뿌리', /발레[아야][쥬주]/],
      ],
    },
    {
      type: 'clinic',
      words: [
        ...['클리닉', '크리닉', '트리트먼트', '케어', '두피', '스케일링', '헤드스파', '앰플'],
        ...['케라틴', '단백질', '영양'],
      ],
    },
    {
      type: 'cut',
      words: ['커트', '컷', '커팅', '이발', '삭발', '앞머리', '투블럭', '투블록', '페이드', '상고'],
    },
    { type: 'hair_other', words: ['드라이', '스타일링', '고데기'] },
    // 다른 말이 없을 때만 펌으로 본다("볼륨 커트", "웨이브 드라이"는 위에서 끝난다)
    { type: 'perm', words: ['웨이브', '볼륨', /[cs]컬/] },
  ],
  nail_lash: [
    // 속눈썹이 아닌 눈썹, 왁싱·문신은 고를 종류가 없다
    { type: 'nail_lash_other', words: [/(^|[^속])눈썹/, '브로우', '왁싱', '문신', '반영구'] },
    { type: 'lash_perm', words: ['펌', '파마', '퍼머', /(래[쉬시]|속눈썹)리프/] },
    { type: 'lash_extension', words: ['속눈썹', '래쉬', '래시', '증모', '볼륨', '언더'] },
    { type: 'pedicure', words: ['페디', '패디', '발톱', /발(젤|케어|관리|각질)|풋(케어|스파)/] },
    // 지우기만 하는 메뉴는 케어다("젤네일+제거"처럼 같이 하는 메뉴는 아래에서 젤네일이 된다)
    {
      type: 'nail_care',
      words: [/(젤|네일|아트|연장|타샵|자샵)(제거|오프)(?!포함|무료)|[쏙속]오프/],
    },
    {
      type: 'gel_nail',
      words: [
        ...['젤', '아트', '원컬러', '풀컬러', '원톤', '그라데', '프렌치', '글리터', '자석', '시럽'],
        ...['손톱연장', '네일연장', '팁', '아크릴', '오버레이', '보강', '파츠'],
      ],
    },
    {
      type: 'nail_care',
      words: [
        ...['케어', '제거', '큐티클', '각질', '매니큐어', '폴리쉬', '폴리시', '영양', '파라핀'],
        ...['손관리', '핸드스파', '네일스파'],
      ],
    },
    { type: 'gel_nail', words: ['네일'] },
  ],
};

/** 영어로 적은 이름. 다른 낱말 속에 들어 있는 글자(cute의 cut)는 보지 않는다. 우리말 낱말이 없을 때만 쓴다 */
const LATIN: Record<ShopCategory, readonly [RegExp, ServiceType][]> = {
  hair: [
    [/\bperm\b/, 'perm'],
    [/\b(color|colour)\b/, 'color'],
    [/\b(clinic|treatment)\b/, 'clinic'],
    [/\b(cut|haircut)\b/, 'cut'],
  ],
  nail_lash: [
    [/\b(lash|eyelash) ?(perm|lift)\b/, 'lash_perm'],
    [/\b(lash|eyelash)(es)?\b/, 'lash_extension'],
    [/\b(pedi|pedicure)\b/, 'pedicure'],
    [/\b(gel|nail art)\b/, 'gel_nail'],
    [/\b(care|manicure)\b/, 'nail_care'],
  ],
};

const OTHER_TYPES = { hair: 'hair_other', nail_lash: 'nail_lash_other' } as const satisfies Record<
  ShopCategory,
  ServiceType
>;

/** 그 업종의 '기타' */
export function otherServiceType(category: ShopCategory): ServiceType {
  return OTHER_TYPES[category];
}

function matchRules(category: ShopCategory, text: string): ServiceType | null {
  const compact = compactText(text);
  const rule = TYPE_RULES[category].find(({ words }) =>
    words.some((word) => (typeof word === 'string' ? compact.includes(word) : word.test(compact))),
  );
  if (rule) return rule.type;
  const lower = text.toLowerCase();
  return LATIN[category].find(([pattern]) => pattern.test(lower))?.[1] ?? null;
}

/**
 * 종류를 정할 때 빼고 보는 것: 괄호 안, "커트 포함"처럼 곁들인 것, "젤제거+원컬러"처럼 먼저 지우는 것,
 * "탈색모"처럼 머리 상태를 적은 말. 다 빼고 남는 것이 없으면 이름 전체로 다시 본다(guessServiceType)
 */
function mainPart(name: string): string {
  return name
    .replace(/[([{【（［][^)\]}】）］]*[)\]}】）］]/g, ' ')
    .replace(/[^\s+·,/&]+\s*(포함|무료|별도|제외)/g, ' ')
    .replace(/(젤|네일|아트|연장|타샵|자샵)+\s*(제거|오프)|[쏙속]\s*오프/g, ' ')
    .replace(/(탈색|염색|펌)모/g, ' ');
}

/**
 * 메뉴 이름으로 서비스 종류를 정한다(S-106). 예: 미용실 '볼륨 매직' → 펌, '뿌염' → 염색, '커트(샴푸 포함)' → 커트.
 * 아는 낱말이 없으면 null이다. 화면은 그때 '기타'(otherServiceType)로 두고 원장님에게 고르게 안내한다
 */
export function guessServiceType(category: ShopCategory, name: string): ServiceType | null {
  return matchRules(category, mainPart(name)) ?? matchRules(category, name);
}

/** 서로 바꿔 불러도 같은 뜻인 말과 자주 틀리는 말. 검색어 안에 들어 있으면 서로 바꿔서도 찾는다(남자컷 → 남성커트) */
const SYNONYMS: readonly (readonly string[])[] = [
  ['남자', '남성'],
  ['여자', '여성'],
  ['어린이', '아동', '키즈'],
  ['커트', '컷', '컷트'],
  ['펌', '파마', '퍼머'],
  ['매직', '스트레이트'],
  ['셋팅', '세팅'],
  ['뿌염', '뿌리염색'],
  ['새치커버', '새치염색'],
  ['염색', '컬러', '칼라'],
  ['탈색', '블리치'],
  ['발레아쥬', '발레아주', '발레야쥬', '발레야주'],
  ['브릿지', '브리지'],
  ['클리닉', '크리닉', '트리트먼트'],
  ['투블럭', '투블록'],
  ['페디', '패디'],
  ['래쉬', '래시', '속눈썹'],
  ['폴리쉬', '폴리시'],
  ['제거', '오프'],
];

/** 한 낱말을 넓힌 말의 최대 개수. 묶음의 말을 길게 이어 적어도 조회 조건이 끝없이 늘지 않게 한다 */
const MAX_VARIANTS = 16;

/**
 * 띄어 적으면 한쪽 말만 남는 것. '뿌리 염색'으로 '뿌염'을, '새치 커버'로 '새치염색'을, '투 블럭'으로 '투블록'을 찾게 한다.
 * '투'는 종류를 알려 주려고 둔다. 없으면 '투 블럭'의 비슷한 결과에 다른 커트가 나오지 않는다
 */
const ALSO: ReadonlyMap<string, readonly string[]> = new Map([
  ['뿌리', ['뿌염']],
  ['커버', ['새치염색']],
  ['블럭', ['투블록']],
  ['블록', ['투블럭']],
  ['투', ['투블럭']],
]);

const HAIR_TYPES = SERVICE_TYPES_BY_CATEGORY.hair.map((type) => type.key);
const NAIL_TYPES = ['gel_nail', 'nail_care', 'pedicure'] as const;

/** 여러 종류나 업종 전체를 뜻하는 말. 검색어 전체가 이 말일 때만 본다('앞머리'는 '머리'가 아니다) */
const WHOLE_WORDS = new Map<string, readonly ServiceType[]>([
  ...['미용실', '헤어', '헤어샵', '머리'].map((word) => [word, HAIR_TYPES] as const),
  ...['네일', '네일샵'].map((word) => [word, NAIL_TYPES] as const),
  ['손톱', ['gel_nail', 'nail_care']],
  ['이발', ['cut']],
  ['페디큐어', ['pedicure']],
  ['패디큐어', ['pedicure']],
]);

/** 이 말이 있으면 네일·속눈썹 쪽 검색어로 본다. 없으면 미용실 쪽부터 본다('다운펌'은 속눈썹 펌이 아니다) */
const NAIL_LASH_HINT =
  /네일|젤|손톱|발톱|큐티클|페디|패디|아트|원컬러|매니큐어|드라이케어|속눈썹|래[쉬시]|증모/;

export type SearchTerm = {
  /** 메뉴 이름에서 찾을 말(compactText 모양). 첫 번째는 손님이 적은 말이고, 샵·디자이너 이름은 이것으로만 찾는다 */
  names: string[];
  /** 적은 말이 종류를 뜻하면 그 종류. 이 종류의 매물은 딱 맞는 결과다(컷 → 커트, 네일 → 젤네일·케어·페디) */
  types: ServiceType[];
  /**
   * 적은 말이 들어가는 종류. 딱 맞는 결과 아래 '비슷한 결과'에 쓴다(뿌염 → 염색, 매직 → 펌).
   * 적은 말로 종류를 모를 때만 넓힌 말로 본다(커버 → 새치염색 → 염색, 12/23 nnoinn)
   */
  similarTypes: ServiceType[];
};

/**
 * 묶음의 말이 들어 있으면 다른 말로 바꾼 것까지 준다(첫 번째는 적은 말). 묶음이 둘이면 둘 다 바꾼다(남자컷 → 남성커트).
 * 긴 말부터 보아 '컷트'가 '커트트'가 되지 않게 한다
 */
function swapSynonyms(word: string): string[] {
  let variants = [word];
  for (const group of SYNONYMS) {
    const found = [...group]
      .sort((a, b) => b.length - a.length)
      .find((item) => word.includes(item));
    if (!found) continue;
    if (variants.length * group.length > MAX_VARIANTS) break;
    const others = group.filter((item) => item !== found);
    variants = variants.flatMap((variant) => [
      variant,
      ...others.map((item) => variant.replace(found, item)),
    ]);
  }
  return variants;
}

/** 그 말이 들어가는 종류. 네일·속눈썹 말이 있으면 그쪽 업종부터 본다. 아는 낱말이 없으면 null */
function typeOfWord(word: string): ServiceType | null {
  return NAIL_LASH_HINT.test(word)
    ? (matchRules('nail_lash', word) ?? matchRules('hair', word))
    : (matchRules('hair', word) ?? matchRules('nail_lash', word));
}

/**
 * 검색어 한 낱말을 비슷한 말로 넓힌다(C-210). 빈칸으로 나눈 낱말마다 부른다.
 * 예: '뿌염' → 이름에서 '뿌염'·'뿌리염색', 비슷한 종류 염색
 */
export function searchTermsOf(word: string): SearchTerm {
  const typed = compactText(word);
  if (!typed) return { names: [], types: [], similarTypes: [] };

  const all = [...new Set([...swapSynonyms(typed), ...(ALSO.get(typed) ?? [])])];
  // 더 짧은 말이 들어 있는 말은 빼도 결과가 같다('컷'으로 찾으면 '컷트'도 나온다). 적은 말은 늘 남긴다
  const names = all.filter(
    (item, index) => index === 0 || !all.some((other) => other !== item && item.includes(other)),
  );

  const labeled = Object.values(SERVICE_TYPES_BY_CATEGORY)
    .flat()
    .filter((type) => all.some((item) => compactText(type.label).includes(item)))
    .map((type) => type.key);
  const types = [...new Set<ServiceType>([...labeled, ...(WHOLE_WORDS.get(typed) ?? [])])];

  // all의 첫 번째가 적은 말이라, 적은 말로 종류가 나오면 넓힌 말은 보지 않는다
  const similar = all.map(typeOfWord).find((type) => type);
  const others: readonly ServiceType[] = Object.values(OTHER_TYPES);
  const similarTypes =
    similar && !types.includes(similar) && !others.includes(similar) ? [similar] : [];

  return { names, types, similarTypes };
}
