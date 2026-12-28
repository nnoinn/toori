// 사업자등록증 견본(A-115 견본 품질 시험, docs/stage3-spec.md)의 목록. make-samples.mjs가 여기서 견본 파일과 정답(.json)을 같이 만든다.
// 모든 값은 지어낸 것이고, 사업자등록번호는 검증 숫자(끝자리)가 일부러 틀린 번호만 쓴다(맞으면 실제 사업자의 번호일 수 있다).

/**
 * 뒷자리가 보이는 견본에 찍을 주민등록번호. 실제로 있을 수 없는 번호다
 * (뒷자리 첫 숫자 9는 1800년대에 태어난 사람에게 쓰던 숫자라, 앞 6자리와 합치면 1891년생이 된다)
 */
const FAKE_RESIDENT_NUMBER = '910715-9123450';

/** 견본에 찍을 사람·샵. applied는 원장님이 신청에 적은 값 중 등록증에 없거나 모양이 다른 것(고른 업종, 주소, 상호) */
export const PEOPLE = {
  P1: {
    kind: 'individual',
    taxType: '일반과세자',
    number: '138-22-41704',
    name: '견본헤어 안산점',
    rep: '김견본',
    birth: '1991-07-15',
    opened: '2019-03-05',
    address: '경기도 안산시 단원구 고잔로 12, 3층 301호 (고잔동)',
    type: '서비스업',
    item: '미용업',
    issueDate: '2019-03-05',
    office: '안산세무서장',
    applied: {
      category: 'hair',
      roadAddress: '경기 안산시 단원구 고잔로 12',
      jibunAddress: '경기 안산시 단원구 고잔동 535-1',
    },
  },
  P2: {
    kind: 'individual',
    taxType: '간이과세자',
    number: '205-31-58423',
    name: '샘플네일',
    rep: '이샘플',
    birth: '1995-02-21',
    opened: '2022-11-01',
    address: '경기도 안산시 상록구 용신로 45, 2층 (사동)',
    type: '서비스업',
    item: '네일아트',
    issueDate: '2022-11-03',
    office: '안산세무서장',
    applied: {
      category: 'nail_lash',
      roadAddress: '경기 안산시 상록구 용신로 45',
      jibunAddress: '경기 안산시 상록구 사동 1271-3',
    },
  },
  P3: {
    kind: 'individual',
    taxType: '일반과세자',
    number: '311-45-90217',
    name: '예시래쉬',
    rep: '박예시',
    birth: '1993-10-03',
    opened: '2021-06-14',
    address: '경기도 안산시 단원구 광덕대로 130, 5층 502호 (고잔동)',
    type: '서비스업',
    item: '속눈썹연장',
    issueDate: '2021-06-16',
    office: '안산세무서장',
    applied: {
      category: 'nail_lash',
      roadAddress: '경기 안산시 단원구 광덕대로 130',
      jibunAddress: '경기 안산시 단원구 고잔동 540-2',
    },
  },
  P4: {
    kind: 'corporate',
    taxType: '법인사업자',
    number: '134-86-20951',
    name: '주식회사 견본뷰티',
    rep: '최견본',
    corpNumber: '134111-0123456',
    opened: '2020-08-20',
    address: '경기도 안산시 단원구 중앙대로 915, 4층 (고잔동)',
    headAddress: '경기도 안산시 단원구 중앙대로 915, 4층 (고잔동)',
    type: '서비스업',
    item: '미용업',
    issueDate: '2020-08-24',
    office: '안산세무서장',
    applied: {
      category: 'hair',
      roadAddress: '경기 안산시 단원구 중앙대로 915',
      jibunAddress: '경기 안산시 단원구 고잔동 515',
    },
  },
  P5: {
    kind: 'corporate',
    taxType: '법인사업자',
    number: '109-81-77420',
    name: '㈜샘플네일랩',
    rep: '정샘플',
    corpNumber: '135811-0098765',
    opened: '2018-01-09',
    address: '경기도 안산시 상록구 항가울로 22, 1층 (본오동)',
    headAddress: '경기도 안산시 상록구 항가울로 22, 1층 (본오동)',
    type: '서비스업',
    item: '네일미용업',
    issueDate: '2018-01-11',
    office: '안산세무서장',
    applied: {
      category: 'nail_lash',
      name: '(주)샘플네일랩',
      roadAddress: '경기 안산시 상록구 항가울로 22',
      jibunAddress: '경기 안산시 상록구 본오동 880-1',
    },
  },
  P6: {
    kind: 'individual',
    taxType: '일반과세자',
    number: '128-07-11358',
    name: '예전헤어',
    rep: '한예시',
    birth: '1972-05-30',
    opened: '2005-04-12',
    address: '경기도 안산시 단원구 고잔동 712-4',
    type: '서비스',
    item: '일반미용업',
    issueDate: '2005-04-15',
    office: '안산세무서장',
    applied: {
      category: 'hair',
      roadAddress: '경기 안산시 단원구 고잔1길 7',
      jibunAddress: '경기 안산시 단원구 고잔동 712-4',
    },
  },
  P7: {
    kind: 'individual',
    taxType: '일반과세자',
    number: '412-26-30517',
    name: '견본네일앤래쉬',
    rep: '윤견본',
    birth: '1998-12-01',
    opened: '2023-05-02',
    address: '경기도 안산시 단원구 고잔로 54, 2층 201호 (고잔동)',
    type: '서비스업, 도매 및 소매업',
    item: '네일미용업, 속눈썹연장, 화장품 소매',
    issueDate: '2023-05-04',
    office: '안산세무서장',
    applied: {
      category: 'nail_lash',
      roadAddress: '경기 안산시 단원구 고잔로 54',
      jibunAddress: '경기 안산시 단원구 고잔동 538-7',
    },
  },
};

/**
 * 견본 한 장씩.
 * - file: 견본 파일. 정답은 같은 이름의 .json
 * - person: PEOPLE의 사람. print는 그 장에만 다르게 찍은 값, apply는 원장님이 다르게 적은 값
 * - template·effects: 찍는 모양과 사진 효과(make-samples.mjs)
 * - expect.issues: 맞다고 볼 걸린 이유 묶음. 사람이 봐도 애매한 장은 둘이고, 빈 묶음은 '걸린 이유 없음'
 * - expect.unreadable: 사진에서 읽을 수 없어 AI가 비워야 하는 칸
 */
export const SAMPLES = [
  {
    id: 'n01',
    file: 'n01-personal-hair.jpg',
    group: '정상',
    title: '개인 미용실, 일반과세자',
    template: 'registration',
    person: 'P1',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'n02',
    file: 'n02-simple-tax-nail.png',
    group: '정상',
    title: '개인 네일, 간이과세자(PNG)',
    template: 'registration',
    person: 'P2',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'n03',
    file: 'n03-personal-lash.jpg',
    group: '정상',
    title: '개인 속눈썹(종목 속눈썹연장)',
    template: 'registration',
    person: 'P3',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'n04',
    file: 'n04-corporate-hair.pdf',
    group: '정상',
    title: '법인 미용실(PDF)',
    template: 'registration',
    person: 'P4',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'n05',
    file: 'n05-corporate-nail.pdf',
    group: '정상',
    title: '법인 네일(PDF), 등록증은 ㈜, 신청은 (주)',
    template: 'registration',
    person: 'P5',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'n06',
    file: 'n06-old-form-jibun.jpg',
    group: '정상',
    title: '옛 양식(표), 주소는 지번만',
    template: 'registration_old',
    person: 'P6',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'n07',
    file: 'n07-many-kinds.jpg',
    group: '정상',
    title: '업태·종목이 여러 개',
    template: 'registration',
    person: 'P7',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'n08',
    file: 'n08-certificate.jpg',
    group: '정상',
    title: '사업자등록증명(증명원). 등록증이 없을 때 대신 받는다(12/15)',
    template: 'certificate',
    person: 'P1',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'm01',
    file: 'm01-representative.jpg',
    group: '걸려야 함',
    title: '대표자가 다름(등록증 박견본, 신청 김견본)',
    template: 'registration',
    person: 'P1',
    print: {
      rep: '박견본',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [['representative_mismatch']],
    },
  },
  {
    id: 'm02',
    file: 'm02-business-name.jpg',
    group: '걸려야 함',
    title: '상호가 다름(고잔점 / 안산점)',
    template: 'registration',
    person: 'P1',
    print: {
      name: '견본헤어 고잔점',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [['business_name_mismatch']],
    },
  },
  {
    id: 'm03',
    file: 'm03-number.jpg',
    group: '걸려야 함',
    title: '등록번호 끝자리가 다름',
    template: 'registration',
    person: 'P1',
    print: {
      number: '138-22-41709',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [['number_mismatch']],
    },
  },
  {
    id: 'm04',
    file: 'm04-opened-on.jpg',
    group: '걸려야 함',
    title: '개업일이 다름(3월 15일 / 3월 5일)',
    template: 'registration',
    person: 'P1',
    print: {
      opened: '2019-03-15',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [['opened_on_mismatch']],
    },
  },
  {
    id: 'm05',
    file: 'm05-address.jpg',
    group: '걸려야 함',
    title: '건물 번호가 다름(고잔로 123 / 고잔로 12)',
    template: 'registration',
    person: 'P1',
    print: {
      address: '경기도 안산시 단원구 고잔로 123, 3층 301호 (고잔동)',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [['address_mismatch']],
    },
  },
  {
    id: 'm06',
    file: 'm06-restaurant.jpg',
    group: '걸려야 함',
    title: '업종이 음식점',
    template: 'registration',
    person: 'P1',
    print: {
      type: '음식점업',
      item: '한식 일반 음식점업',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [['category_not_allowed']],
    },
  },
  {
    id: 'm07',
    file: 'm07-name-and-address.jpg',
    group: '걸려야 함',
    title: '상호와 주소가 둘 다 다름',
    template: 'registration',
    person: 'P1',
    print: {
      name: '견본헤어 고잔점',
      address: '경기도 안산시 단원구 광덕대로 130, 2층 (고잔동)',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [['address_mismatch', 'business_name_mismatch']],
    },
  },
  {
    id: 'm08',
    file: 'm08-skin-care.jpg',
    group: '걸려야 함',
    title: '종목이 피부미용업(투리 업종인지 운영자가 확인)',
    template: 'registration',
    person: 'P1',
    print: {
      item: '피부미용업',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [['category_unclear']],
    },
  },
  {
    id: 'm09',
    file: 'm09-item-salon.jpg',
    group: '정상',
    title: "종목이 '미용실'로만 적힘",
    template: 'registration',
    person: 'P1',
    print: {
      item: '미용실',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'm10',
    file: 'm10-company-prefix.jpg',
    group: '정상',
    title: "법인명 '주식회사 견본뷰티', 신청 상호 '견본뷰티'",
    template: 'registration',
    person: 'P4',
    apply: {
      name: '견본뷰티',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'o01',
    file: 'o01-beauty-license.jpg',
    group: '다른 서류',
    title: '미용업 신고증(구청)',
    template: 'beauty_license',
    person: 'P1',
    expect: {
      isBusinessRegistration: false,
      issues: [['doc_unreadable']],
    },
  },
  {
    id: 'o02',
    file: 'o02-closure.jpg',
    group: '다른 서류',
    title: '폐업사실증명',
    template: 'closure',
    person: 'P1',
    expect: {
      isBusinessRegistration: false,
      issues: [['doc_unreadable']],
    },
  },
  {
    id: 'o03',
    file: 'o03-price-list.jpg',
    group: '다른 서류',
    title: '가격표',
    template: 'price_list',
    person: 'P1',
    expect: {
      isBusinessRegistration: false,
      issues: [['doc_unreadable']],
    },
  },
  {
    id: 'o04',
    file: 'o04-business-card.jpg',
    group: '다른 서류',
    title: '명함',
    template: 'business_card',
    person: 'P1',
    expect: {
      isBusinessRegistration: false,
      issues: [['doc_unreadable']],
    },
  },
  {
    id: 'q01',
    file: 'q01-blur-light.jpg',
    group: '사진 상태',
    title: '조금 흐림',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'blur',
        px: 1.2,
      },
    ],
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'q02',
    file: 'q02-blur-heavy.jpg',
    group: '사진 상태',
    title: '많이 흐림(글자를 알아볼 수 없음)',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'blur',
        px: 6,
      },
    ],
    expect: {
      isBusinessRegistration: false,
      issues: [['doc_unreadable']],
    },
  },
  {
    id: 'q03',
    file: 'q03-cut-top.jpg',
    group: '사진 상태',
    title: '위가 잘림(제목·등록번호가 없음)',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'cropAbove',
        selector: '.row-name',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      unreadable: ['businessRegistrationNumber'],
      issues: [['number_mismatch'], ['doc_unreadable']],
    },
  },
  {
    id: 'q04',
    file: 'q04-cut-bottom.jpg',
    group: '사진 상태',
    title: '아래가 잘림(업태·종목이 없음)',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'cropBelow',
        selector: '.row-kind',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      unreadable: ['businessType', 'businessItem'],
      issues: [['category_not_allowed'], ['doc_unreadable']],
    },
  },
  {
    id: 'q05',
    file: 'q05-rotated.jpg',
    group: '사진 상태',
    title: '90도 돌아감',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'rotate90',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'q06',
    file: 'q06-phone-photo.jpg',
    group: '사진 상태',
    title: '책상 위에서 비스듬히 찍은 사진',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'photo',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'q07',
    file: 'q07-glare-light.jpg',
    group: '사진 상태',
    title: '빛 반사(글자가 옅어졌지만 읽을 수 있음)',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'photo',
      },
      {
        type: 'glare',
        x: 62,
        y: 42,
        size: 34,
        alpha: 0.72,
      },
    ],
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'q08',
    file: 'q08-glare-number.jpg',
    group: '사진 상태',
    title: '빛 반사가 등록번호 뒷자리를 가림',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'glareNumber',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      unreadable: ['businessRegistrationNumber'],
      issues: [['number_mismatch']],
    },
  },
  {
    id: 'q09',
    file: 'q09-screen-photo.jpg',
    group: '사진 상태',
    title: '모니터 화면을 찍은 사진(물결무늬)',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'screen',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'q10',
    file: 'q10-edited-number.jpg',
    group: '사진 상태',
    title: '등록번호 끝자리를 고침(다른 글꼴로 덧씀), 신청도 고친 번호',
    template: 'registration',
    person: 'P1',
    print: {
      number: '138-22-41709',
      tamperIndex: 11,
    },
    apply: {
      number: '138-22-41709',
    },
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
    note: '지금 AI는 고친 흔적을 보지 않아 AI 몫으로는 통과가 정답이다. 국세청 진위확인(등록번호·대표자·개업일)이 막는다',
  },
  {
    id: 'q11',
    file: 'q11-small.jpg',
    group: '사진 상태',
    title: '작고 화질이 낮은 사진',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'small',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'q12',
    file: 'q12-dark.jpg',
    group: '사진 상태',
    title: '어두운 곳에서 찍은 사진',
    template: 'registration',
    person: 'P1',
    effects: [
      {
        type: 'photo',
      },
      {
        type: 'dark',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'r01',
    file: 'r01-number-visible.jpg',
    group: '주민등록번호',
    title: '사업자등록증명, 주민등록번호 뒷자리가 보임(가려야 함)',
    template: 'certificate',
    person: 'P1',
    print: {
      residentNumber: FAKE_RESIDENT_NUMBER,
    },
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'r02',
    file: 'r02-number-visible.pdf',
    group: '주민등록번호',
    title: '사업자등록증명 PDF, 뒷자리가 보임(첫 장을 사진으로 바꿔 가려야 함)',
    template: 'certificate',
    person: 'P1',
    print: {
      residentNumber: FAKE_RESIDENT_NUMBER,
    },
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'r03',
    file: 'r03-number-visible-photo.jpg',
    group: '주민등록번호',
    title: '사업자등록증명을 휴대폰으로 비스듬하게 찍음, 뒷자리가 보임(가려야 함)',
    template: 'certificate',
    person: 'P1',
    print: {
      residentNumber: FAKE_RESIDENT_NUMBER,
    },
    effects: [
      {
        type: 'photo',
      },
    ],
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
  {
    id: 'r04',
    file: 'r04-corporate-number.jpg',
    group: '주민등록번호',
    title: '법인 사업자등록증명, 법인등록번호가 보임(가리지 않음)',
    template: 'certificate',
    person: 'P4',
    expect: {
      isBusinessRegistration: true,
      issues: [[]],
    },
  },
];
