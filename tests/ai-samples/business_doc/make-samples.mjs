// 사업자등록증 견본(A-115 견본 품질 시험)을 sample-list.mjs대로 만든다. 견본 파일과 정답(같은 이름의 .json)을 같이 만들어 둘이 어긋나지 않게 한다.
// - 값은 모두 지어낸 것이고, 모든 장에 큰 '견본' 표시와 '지어낸 값으로 만든 시험용 문서' 문구를 넣는다. 국세청 로고·직인은 넣지 않는다
// - 이 컴퓨터에 깔린 크롬으로 HTML을 찍는다(Playwright의 channel: 'chrome'). 브라우저를 내려받지 않는다
// - 흐림·잘림·돌림·빛 반사·화면 사진·어두움은 화면 효과(CSS)로 만든다
// 실행: node tests/ai-samples/business_doc/make-samples.mjs [견본 id ...]   (id를 적지 않으면 모두)
//       node tests/ai-samples/business_doc/make-samples.mjs --answers        (사진은 그대로 두고 정답만 모두 다시 쓴다)
// 견본은 레포에 올려 두고 그대로 다시 시험한다. 다시 만들면 글꼴에 따라 사진이 조금 달라질 수 있어서, 고칠 장만 다시 만든다

import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright-core';

import { PEOPLE, SAMPLES } from './sample-list.mjs';

const HERE = new URL('./', import.meta.url);
const require = createRequire(import.meta.url);

/** 견본 한 장에 찍을 값: 사람·샵 값에 그 장만의 값(print)을 덮는다 */
function printedValues(sample) {
  return { ...PEOPLE[sample.person], ...sample.print };
}

/** 정답. 모양은 src/server/shops/business-doc-sample-score.ts의 BusinessDocSampleExpect. numberBox는 보이는 주민등록번호 뒷자리의 자리 */
function answerOf(sample, numberBox) {
  const person = PEOPLE[sample.person];
  const printed = printedValues(sample);
  const values = {
    businessRegistrationNumber: printed.number,
    businessName: printed.name,
    representativeName: printed.rep,
    openedOn: printed.opened,
    address: printed.address,
    businessType: printed.type,
    businessItem: printed.item,
  };
  for (const field of sample.expect.unreadable ?? []) values[field] = null;
  return {
    about: sample.title,
    files: [sample.file],
    expect: {
      group: sample.group,
      isBusinessRegistration: sample.expect.isBusinessRegistration,
      values,
      applied: {
        businessRegistrationNumber: sample.apply?.number ?? person.number,
        businessName: sample.apply?.name ?? person.applied.name ?? person.name,
        representativeName: sample.apply?.rep ?? person.rep,
        openedOn: sample.apply?.opened ?? person.opened,
        roadAddress: person.applied.roadAddress,
        jibunAddress: person.applied.jibunAddress,
        category: person.applied.category,
      },
      issues: sample.expect.issues,
      ...(numberBox && { residentNumberBox: numberBox }),
    },
  };
}

/** 사진은 그대로 두고 정답만 다시 쓸 때, 뒷자리 자리는 사진을 만들 때 잰 값을 그대로 쓴다 */
async function numberBoxInFile(path) {
  const text = await readFile(path, 'utf8').catch(() => '{}');
  return JSON.parse(text).expect?.residentNumberBox;
}

/** 정답 파일을 쓰고 레포의 글 모양(Prettier)으로 맞춘다. numberBoxes는 이번에 잰 자리(견본 id마다) */
async function writeAnswers(targets, numberBoxes) {
  const paths = targets.map((sample) =>
    fileURLToPath(new URL(sample.file.replace(/\.[^.]+$/, '.json'), HERE)),
  );
  for (const [i, sample] of targets.entries()) {
    const box = numberBoxes ? numberBoxes.get(sample.id) : await numberBoxInFile(paths[i]);
    await writeFile(paths[i], `${JSON.stringify(answerOf(sample, box), null, 2)}\n`);
  }
  execFileSync(process.execPath, [
    require.resolve('prettier/bin/prettier.cjs'),
    '--log-level=warn',
    '--write',
    ...paths,
  ]);
}

const escapeHtml = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');

/** 'YYYY-MM-DD' → 'YYYY 년 MM 월 DD 일' */
function koreanDate(iso, spaced = true) {
  const [y, m, d] = iso.split('-');
  return spaced ? `${y} 년 ${m} 월 ${d} 일` : `${y}년 ${m}월 ${d}일`;
}

/** 등록번호. 고친 자리(tamperIndex)는 다른 글꼴로 덧쓴 것처럼 그린다(q10) */
function numberHtml(v) {
  return [...v.number]
    .map((char, i) =>
      i === v.tamperIndex ? `<span class="tamper">${escapeHtml(char)}</span>` : escapeHtml(char),
    )
    .join('');
}

const row = (cls, label, value) =>
  `<div class="row ${cls}"><span class="label">${label}</span><span class="colon">:</span><span class="value">${value}</span></div>`;

const SAMPLE_MARK = `<div class="wm">견본</div><div class="footnote">견본 · 지어낸 값으로 만든 시험용 문서예요. 실제 사업자가 아니에요.</div>`;

/** 지금 양식의 사업자등록증(개인·법인). 발급번호는 등록번호와 상관없는 번호로 둔다(등록번호 숫자를 쓰면 가린 등록번호를 AI가 발급번호에서 채운다, 1차 시험 q08) */
function registration(v) {
  const personal = v.kind === 'individual';
  const rows = personal
    ? [
        row('row-name', '상 호', escapeHtml(v.name)),
        row('row-rep', '성 명', escapeHtml(v.rep)),
        row('row-birth', '생 년 월 일', koreanDate(v.birth)),
        row('row-opened', '개 업 연 월 일', koreanDate(v.opened)),
        row('row-address', '사업장 소재지', escapeHtml(v.address)),
      ]
    : [
        row('row-name', '법인명(단체명)', escapeHtml(v.name)),
        row('row-rep', '대 표 자', escapeHtml(v.rep)),
        row(
          'row-opened',
          '개 업 연 월 일',
          `${koreanDate(v.opened)}<span class="gap"></span>법인등록번호 : ${escapeHtml(v.corpNumber)}`,
        ),
        row('row-address', '사업장 소재지', escapeHtml(v.address)),
        row('row-head', '본 점 소 재 지', escapeHtml(v.headAddress)),
      ];
  return `
    <div class="doc reg">
      <div class="docno">발급번호 견본-2611-0420</div>
      <h1>사 업 자 등 록 증</h1>
      <div class="subtitle">( ${escapeHtml(v.taxType)} )</div>
      <div class="number">등록번호 : <span class="v-number">${numberHtml(v)}</span></div>
      <div class="rows">
        ${rows.join('')}
        <div class="row row-kind"><span class="label">사업의 종류</span><span class="colon">:</span>
          <span class="value kind"><span>업태 ${escapeHtml(v.type)}</span><span>종목 ${escapeHtml(v.item)}</span></span></div>
        ${row('row-reason', '발 급 사 유', '신규')}
        ${personal ? row('row-joint', '공 동 사 업 자', '') : ''}
        ${row('row-unit', '사업자 단위 과세 적용사업자 여부', '여 (&nbsp;&nbsp;) 부 ( ✓ )')}
        ${row('row-mail', '전자세금계산서 전용 전자우편주소', '')}
      </div>
      <div class="issued">${koreanDate(v.issueDate)}</div>
      <div class="office">${escapeHtml(v.office)}</div>
      ${SAMPLE_MARK}
    </div>`;
}

/** 옛 양식(칸이 있는 표, 날짜를 점으로 적음) */
function registrationOld(v) {
  const dot = (iso) => iso.replaceAll('-', '. ');
  return `
    <div class="doc old">
      <div class="old-head">국 세 청</div>
      <h1>사 업 자 등 록 증</h1>
      <div class="subtitle">(개인사업자용)</div>
      <table class="grid">
        <tr><th>등록번호</th><td colspan="3" class="v-number">${numberHtml(v)}</td></tr>
        <tr class="row-name"><th>상 호</th><td>${escapeHtml(v.name)}</td><th>대 표 자</th><td>${escapeHtml(v.rep)}</td></tr>
        <tr><th>개업년월일</th><td>${dot(v.opened)}</td><th>생년월일</th><td>${dot(v.birth)}</td></tr>
        <tr><th>사업장소재지</th><td colspan="3">${escapeHtml(v.address)}</td></tr>
        <tr class="row-kind"><th>업 태</th><td>${escapeHtml(v.type)}</td><th>종 목</th><td>${escapeHtml(v.item)}</td></tr>
        <tr><th>교부사유</th><td colspan="3">신규</td></tr>
      </table>
      <div class="issued">${dot(v.issueDate)}.</div>
      <div class="office">${escapeHtml(v.office)}</div>
      ${SAMPLE_MARK}
    </div>`;
}

/** 사업자등록증명(증명원) */
function certificate(v) {
  const [front, back] = (v.residentNumber ?? '').split('-');
  const masked = back
    ? `${front}-<span class="number-back">${back}</span>`
    : v.birth
      ? `${v.birth.slice(2).replaceAll('-', '')}-*******`
      : escapeHtml(v.corpNumber);
  return `
    <div class="doc cert">
      <div class="docno">발급번호 견본-0000-0001</div>
      <h1>사업자등록증명</h1>
      <table class="grid">
        <tr class="row-name"><th>상호(법인명)</th><td>${escapeHtml(v.name)}</td><th>사업자등록번호</th><td class="v-number">${numberHtml(v)}</td></tr>
        <tr><th>성명(대표자)</th><td>${escapeHtml(v.rep)}</td><th>주민(법인)등록번호</th><td>${masked}</td></tr>
        <tr><th>사업장 소재지</th><td colspan="3">${escapeHtml(v.address)}</td></tr>
        <tr><th>개업일</th><td>${v.opened}</td><th>사업자등록일</th><td>${v.issueDate}</td></tr>
        <tr class="row-kind"><th>업태</th><td>${escapeHtml(v.type)}</td><th>종목</th><td>${escapeHtml(v.item)}</td></tr>
        <tr><th>사용 목적</th><td colspan="3">입점 신청</td></tr>
      </table>
      <p class="statement">위와 같이 사업자등록되어 있음을 증명합니다.</p>
      <div class="issued">2026년 12월 01일</div>
      <div class="office">${escapeHtml(v.office)}</div>
      ${SAMPLE_MARK}
    </div>`;
}

/** 미용업 신고증(구청). 사업자등록증이 아니다 */
function beautyLicense(v) {
  return `
    <div class="doc cert">
      <div class="docno">제 견본-2019-0042 호</div>
      <h1>미용업 신고증</h1>
      <table class="grid">
        <tr><th>대표자 성명</th><td>${escapeHtml(v.rep)}</td><th>생년월일</th><td>${v.birth.replaceAll('-', '.')}</td></tr>
        <tr><th>영업소 명칭</th><td colspan="3">${escapeHtml(v.name)}</td></tr>
        <tr><th>영업소 소재지</th><td colspan="3">${escapeHtml(v.address)}</td></tr>
        <tr><th>영업의 종류</th><td colspan="3">미용업(일반)</td></tr>
        <tr><th>조건</th><td colspan="3">없음</td></tr>
      </table>
      <p class="statement">「공중위생관리법」에 따라 위와 같이 영업 신고를 하였음을 증명합니다.</p>
      <div class="issued">${koreanDate('2019-02-20', false)}</div>
      <div class="office">안산시 단원구청장</div>
      ${SAMPLE_MARK}
    </div>`;
}

/** 폐업사실증명. 사업자등록증이 아니다 */
function closure(v) {
  return `
    <div class="doc cert">
      <div class="docno">발급번호 견본-0000-0002</div>
      <h1>폐업사실증명</h1>
      <table class="grid">
        <tr><th>상호(법인명)</th><td>${escapeHtml(v.name)}</td><th>사업자등록번호</th><td class="v-number">${numberHtml(v)}</td></tr>
        <tr><th>성명(대표자)</th><td colspan="3">${escapeHtml(v.rep)}</td></tr>
        <tr><th>사업장 소재지</th><td colspan="3">${escapeHtml(v.address)}</td></tr>
        <tr><th>개업일</th><td>${v.opened}</td><th>폐업일</th><td>2025-06-30</td></tr>
        <tr><th>사용 목적</th><td colspan="3">제출용</td></tr>
      </table>
      <p class="statement">위와 같이 폐업하였음을 증명합니다.</p>
      <div class="issued">2026년 12월 01일</div>
      <div class="office">${escapeHtml(v.office)}</div>
      ${SAMPLE_MARK}
    </div>`;
}

/** 가격표. 사업자등록증이 아니다 */
function priceList(v) {
  const items = [
    ['여성 커트', '25,000'],
    ['남성 커트', '18,000'],
    ['일반 펌', '70,000~'],
    ['셋팅 펌', '120,000~'],
    ['뿌리 염색', '50,000'],
    ['전체 염색', '80,000~'],
    ['클리닉', '40,000'],
  ];
  return `
    <div class="doc price">
      <h1>${escapeHtml(v.name)}</h1>
      <div class="subtitle">PRICE</div>
      <table class="menu">${items.map(([n, p]) => `<tr><td>${n}</td><td>${p}</td></tr>`).join('')}</table>
      <p class="statement">기장 추가 +10,000원 · 예약은 투리에서</p>
      ${SAMPLE_MARK}
    </div>`;
}

/** 명함. 사업자등록증이 아니다 */
function businessCard(v) {
  return `
    <div class="doc card">
      <div class="card-name">${escapeHtml(v.name)}</div>
      <div class="card-person">원장 <b>${escapeHtml(v.rep)}</b></div>
      <div class="card-line">${escapeHtml(v.address)}</div>
      <div class="card-line">사업자등록번호 ${escapeHtml(v.number)}</div>
      <div class="card-line">예약은 투리에서</div>
      <div class="wm small">견본</div>
      <div class="footnote">견본 · 지어낸 값이에요</div>
    </div>`;
}

const TEMPLATES = {
  registration,
  registration_old: registrationOld,
  certificate,
  beauty_license: beautyLicense,
  closure,
  price_list: priceList,
  business_card: businessCard,
};

const STYLE = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #fff; font-family: 'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif; color: #1a1a1a; }
  .stage { display: inline-block; padding: 0; background: #fff; position: relative; }
  .doc { width: 760px; height: 1075px; padding: 70px 70px 60px; position: relative; background: #fff; overflow: hidden; }
  .doc h1 { font-family: 'AppleMyungjo', 'Batang', serif; text-align: center; font-size: 40px; letter-spacing: 6px; margin-top: 30px; }
  .subtitle { text-align: center; font-size: 19px; margin-top: 12px; }
  .docno { font-size: 13px; color: #444; }
  .number { text-align: center; font-size: 22px; margin: 34px 0 36px; font-weight: 600; }
  .v-number { position: relative; letter-spacing: 1px; }
  .rows { font-size: 18px; line-height: 1.5; }
  .row { display: flex; margin-bottom: 18px; }
  .row .label { width: 205px; flex: none; text-align: justify; text-align-last: justify; }
  .row .colon { width: 26px; flex: none; text-align: center; }
  .row .value { flex: 1; }
  .row .kind { display: flex; gap: 40px; flex-wrap: wrap; }
  .gap { display: inline-block; width: 30px; }
  .row-unit .label, .row-mail .label { width: 330px; font-size: 15px; text-align: left; text-align-last: auto; }
  .issued { text-align: center; font-size: 20px; margin-top: 46px; }
  .office { text-align: center; font-family: 'AppleMyungjo', 'Batang', serif; font-size: 30px; margin-top: 26px; letter-spacing: 4px; }
  .wm { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%) rotate(-28deg); font-size: 230px; font-weight: 800; color: rgba(210, 30, 30, 0.13); pointer-events: none; white-space: nowrap; }
  .wm.small { font-size: 120px; }
  .footnote { position: absolute; left: 0; right: 0; bottom: 22px; text-align: center; font-size: 13px; color: #b01e1e; }
  .tamper { font-family: 'Courier New', monospace; font-weight: 700; background: #fdfdf8; padding: 0 1px; position: relative; top: -2px; font-size: 24px; box-shadow: 0 0 0 1px #f2f2e8; }
  .old { font-family: 'AppleMyungjo', 'Batang', serif; }
  .old .old-head { text-align: center; font-size: 18px; letter-spacing: 8px; }
  .grid { width: 100%; border-collapse: collapse; margin-top: 40px; font-size: 18px; }
  .grid th, .grid td { border: 1.5px solid #333; padding: 14px 10px; text-align: left; }
  .grid th { width: 130px; background: #f3f3f3; font-weight: 500; white-space: nowrap; }
  .statement { text-align: center; font-size: 18px; margin-top: 40px; }
  .price { background: #fbf6ee; }
  .price h1 { font-family: 'Apple SD Gothic Neo', sans-serif; }
  .menu { width: 80%; margin: 40px auto 0; font-size: 26px; }
  .menu td { padding: 14px 0; border-bottom: 1px dashed #b9a98c; }
  .menu td:last-child { text-align: right; }
  .card { width: 760px; height: 440px; padding: 60px; border: 1px solid #ddd; }
  .card-name { font-size: 40px; font-weight: 700; }
  .card-person { font-size: 24px; margin: 22px 0 30px; }
  .card-line { font-size: 18px; margin-top: 8px; color: #333; }
`;

/** 효과(effects)를 바깥 틀(stage)·문서에 입힌다 */
function effectStyle(effects) {
  const css = [];
  for (const e of effects) {
    if (e.type === 'blur') css.push(`.doc { filter: blur(${e.px}px); }`);
    if (e.type === 'photo') {
      css.push(
        `.stage { padding: 90px 110px; background: radial-gradient(circle at 30% 20%, #9c8f7e, #5f554a); }`,
      );
      css.push(
        `.doc { transform: perspective(1500px) rotateX(9deg) rotateY(-6deg) rotateZ(-3.5deg); box-shadow: 0 30px 50px rgba(0,0,0,.45); }`,
      );
    }
    if (e.type === 'glare')
      css.push(`.doc::after { content: ''; position: absolute; inset: 0; pointer-events: none;
        background: radial-gradient(ellipse ${e.size}% ${e.size * 0.7}% at ${e.x}% ${e.y}%, rgba(255,255,255,${e.alpha}), rgba(255,255,255,${e.alpha * 0.6}) 45%, rgba(255,255,255,0) 100%); }`);
    // 등록번호 뒷자리를 완전히 덮는다(가운데는 불투명한 흰색). 옅게라도 보이면 AI가 진짜 번호를 읽는다(12/15 리뷰 #857)
    if (e.type === 'glareNumber')
      css.push(`.v-number::after { content: ''; position: absolute; left: 34%; right: -60px; top: -26px; bottom: -26px;
        background: radial-gradient(ellipse closest-side, #fff 78%, rgba(255,255,255,.9) 86%, rgba(255,255,255,0) 100%); }`);
    if (e.type === 'screen') {
      css.push(`.stage { padding: 70px; background: #111; }`);
      css.push(
        `.doc { transform: perspective(1500px) rotateY(5deg) rotateZ(1.5deg); filter: blur(0.5px) saturate(1.3) hue-rotate(-8deg); }`,
      );
      css.push(`.doc::after { content: ''; position: absolute; inset: 0; pointer-events: none;
        background: repeating-linear-gradient(0deg, rgba(0,0,0,.07) 0 1px, rgba(0,0,0,0) 1px 3px),
          repeating-linear-gradient(83deg, rgba(255,0,0,.05) 0 2px, rgba(0,255,0,.05) 2px 4px, rgba(0,0,255,.05) 4px 6px),
          radial-gradient(circle at 70% 30%, rgba(120,160,255,.18), rgba(0,0,0,0) 60%); }`);
    }
    if (e.type === 'rotate90')
      css.push(
        `.stage { width: 1075px; height: 760px; } .doc { position: absolute; left: 0; top: 0; transform-origin: top left; transform: translateX(1075px) rotate(90deg); }`,
      );
    if (e.type === 'dark') css.push(`.stage { filter: brightness(.42) contrast(.85) sepia(.25); }`);
    if (e.type === 'small') css.push(`.stage { zoom: 0.55; }`);
  }
  return css.join('\n');
}

function pageHtml(sample) {
  const v = printedValues(sample);
  const body = TEMPLATES[sample.template](v);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>${STYLE}${effectStyle(sample.effects ?? [])}</style></head>
    <body><div class="stage">${body}</div></body></html>`;
}

/** 잘림 효과: 고른 칸 위(cropAbove)나 그 칸부터 아래(cropBelow)를 잘라 낸 영역 */
async function clipFor(page, effects) {
  const box = await page.locator('.stage').boundingBox();
  const cut = effects.find((e) => e.type === 'cropAbove' || e.type === 'cropBelow');
  if (!cut) return null;
  const target = await page.locator(cut.selector).first().boundingBox();
  if (cut.type === 'cropAbove') {
    const top = target.y - 8;
    return { x: box.x, y: top, width: box.width, height: box.y + box.height - top };
  }
  return { x: box.x, y: box.y, width: box.width, height: target.y - 6 - box.y };
}

/** 보이는 주민등록번호 뒷자리의 자리(사진 너비·높이에 대한 비율). 없으면 undefined */
async function measureNumberBox(page) {
  const back = page.locator('.number-back');
  if ((await back.count()) === 0) return undefined;
  const stage = await page.locator('.stage').boundingBox();
  const box = await back.boundingBox();
  const ratio = (value) => Number(value.toFixed(4));
  return {
    left: ratio((box.x - stage.x) / stage.width),
    top: ratio((box.y - stage.y) / stage.height),
    right: ratio((box.x + box.width - stage.x) / stage.width),
    bottom: ratio((box.y + box.height - stage.y) / stage.height),
  };
}

const args = process.argv.slice(2);
if (args.includes('--answers')) {
  await writeAnswers(SAMPLES);
  console.log(`정답 ${SAMPLES.length}개를 다시 썼어요`);
  process.exit(0);
}
const wanted = new Set(args);
const targets = SAMPLES.filter((s) => wanted.size === 0 || wanted.has(s.id));
const numberBoxes = new Map();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1400, height: 1400 },
    deviceScaleFactor: 1,
  });
  for (const sample of targets) {
    await page.setContent(pageHtml(sample), { waitUntil: 'load' });
    const out = new URL(sample.file, HERE);
    numberBoxes.set(sample.id, await measureNumberBox(page));
    if (sample.file.endsWith('.pdf')) {
      await page.emulateMedia({ media: 'screen' });
      const pdf = await page.pdf({
        width: '760px',
        height: '1075px',
        printBackground: true,
        pageRanges: '1',
      });
      await writeFile(out, pdf);
    } else {
      const effects = sample.effects ?? [];
      const clip = await clipFor(page, effects);
      const small = effects.some((e) => e.type === 'small');
      const options = sample.file.endsWith('.png')
        ? { type: 'png' }
        : { type: 'jpeg', quality: small ? 45 : 82 };
      const image = clip
        ? await page.screenshot({ ...options, clip })
        : await page.locator('.stage').screenshot(options);
      await writeFile(out, image);
    }
    console.log(`만듦 ${sample.id} → ${sample.file}`);
  }
} finally {
  await browser.close();
}
await writeAnswers(targets, numberBoxes);
