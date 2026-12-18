# AI 읽기 견본 시험

진짜 AI를 붙인 읽기(S-109 메뉴판 사진, A-115 사업자등록증)가 제대로 읽는지 직접 만든 견본으로 시험한다(12/13 nnoinn, #851). 지금(3-B)과 출시 전에 같은 견본으로 다시 돌린다. 진짜 AI를 불러 돈이 들기 때문에 `npm test`·GitHub 검사에서는 돌지 않는다.

## 폴더

- `menu_photo/`: 메뉴판 사진 견본(정민석). `make-samples.mjs`가 사진과 정답을 같이 만든다
- `business_doc/`: 사업자등록증 견본(강규민). `sample-list.mjs`에 적은 목록으로 `make-samples.mjs`가 파일과 정답을 같이 만든다

견본 하나는 파일(사진·PDF)과 같은 이름의 정답 파일(`.json`)이다.

```json
{ "about": "두 단 메뉴판, 소요 시간 없음", "files": ["02-hair-two-columns.jpg"], "expect": {} }
```

`expect`만 목적마다 다르다. 메뉴판은 `menu-photo-sample-score.ts`의 `MenuSampleExpect`를 따른다. 사진에 커트·펌 같은 소제목이 있으면 `headings`에 적는다. AI가 소제목을 정가 없이 메뉴 줄로 읽으면 지어낸 줄이 아니라 '소제목 줄'로 따로 센다(12/16, #869). 모두 지어낸 이름·가격·번호로 만들고 '견본' 표시를 넣는다. 남의 사진·진짜 서류는 올리지 않는다(레포 공개).

## 돌리기

`.env.local`에 `ANTHROPIC_API_KEY`가 있어야 한다. 팀 규칙대로 가장 싼 모델(Haiku)로 몇 장부터 돌리고, 결과와 사용량을 본 뒤 늘린다.

```bash
npm run ai-samples -- menu-photo
```

- 기본은 앞의 3장만 돈다. 모두: `AI_SAMPLE_COUNT=all`, 장수: `AI_SAMPLE_COUNT=10`
- 고른 견본만: `AI_SAMPLE_ONLY=05,10` (id 앞 번호)
- 모델 바꾸기: `AI_MODEL_OVERRIDE=sonnet` (Haiku가 틀린 견본만 Sonnet으로, 기술 가이드 2장)
- 운영과 같은 방식: `AI_SAMPLE_MODEL=cascade`. Haiku로 읽고 2차 확인이 필요한 사진(메뉴 줄 없음·읽지 못함, 가격·가격 범위가 모두 빈 줄, 흐려서 확실하지 않은 줄)만 Sonnet으로 한 번 더 읽는다(메뉴판 12/16 #869, 등록증 #857). 결과표에 다시 읽은 사진 수와 최종 결과에 남은 '확실하지 않음' 줄 수가 나온다
- 결과표를 파일로도: `AI_SAMPLE_REPORT=/경로/결과.md`. Claude Code에서 돌리면 Vitest가 통과한 시험의 화면 출력을 숨기므로 꼭 적는다

### 메뉴판 캡처 시험: `menu_photo/real/`

12/15 nnoinn(#722): 지어낸 견본 대신 네이버 플레이스의 미용실·네일샵 메뉴판을 사람이 한 장씩 화면 캡처해 시험한다(프로그램으로 모으지 않는다). 장수는 100장쯤(헤어 50·네일 35·속눈썹 15)이다.

- 캡처와 정답은 `tests/ai-samples/menu_photo/real/`에 둔다. 이 폴더는 git이 무시해서 커밋되지 않는다(남의 사진이라 레포에 올리지 않는다)
- 정답 파일 모양과 견본 이름(`01-hair-…`처럼 업종을 넣는다)은 지어낸 견본과 같다. 샵 이름은 견본 이름에도 적지 않는다
- 돌리기: `AI_SAMPLE_SET=real AI_SAMPLE_COUNT=all AI_SAMPLE_MODEL=cascade npm run ai-samples -- menu-photo` (처음에는 장수를 줄여 Haiku로 3~5장부터)
- 커밋하는 건 채점 요약(맞은 비율, 지어낸 줄 수, 모델·장수·사용량)만이다. 시험이 끝나면 캡처를 지운다

결과표에는 견본마다 맞은 줄·지어낸 줄·틀린 곳과, 부른 횟수·토큰 합, 업종(헤어·네일·속눈썹·메뉴판 아님)별 요약이 나온다. 업종은 견본 이름에 든 `-hair-`·`-nail-`·`-lash-`·`-not-menu-`로 나눈다. 메뉴판 하나를 나눠 찍은 견본은 정답 파일의 `files`에 사진을 여러 장 적으면, 원장님이 여러 장을 고른 것처럼 한 장씩 읽어 차례대로 잇는다. 모두 돌렸을 때만 통과 기준(메뉴판: 이름·정가 98% 이상, 지어낸 줄 0개, 메뉴판이 아닌 사진은 '읽지 못함')으로 판단한다. 시험은 원장님 한도를 세지 않고 DB에 기록하지 않는다.

## 사업자등록증(A-115): `business_doc/`

견본 38장이다. 정상 10장, 걸려야 하는 것 8장, 비슷한 다른 서류 4장, 주민등록번호 4장(뒷자리가 보이는 증명 3장과 법인등록번호 1장, 정답의 `residentNumberBox` 자리가 검게 칠해졌는지 본다), 사진 상태 12장(흐림·잘림·돌림·비스듬함·빛 반사·화면 사진·숫자 고침·작음·어두움). 정답(`expect`)은 `business-doc-sample-score.ts`의 `BusinessDocSampleExpect`를 따른다: 등록증인지, AI가 읽어야 할 일곱 칸(읽을 수 없는 칸은 null), 원장님이 적은 값, 받아 주는 걸린 이유 묶음.

```bash
# Haiku로 5장
AI_SAMPLE_ONLY=n01,n04,m01,o02,q06 npm run ai-samples -- business-doc

# 모두, 운영과 같은 방식: Haiku로 읽고 걸린 장만 Sonnet으로 한 번 더(12/15 nnoinn, #857)
AI_SAMPLE_COUNT=all AI_SAMPLE_MODEL=cascade npm run ai-samples -- business-doc
```

- 통과 기준(🟡 stage3-spec A-115): 걸려야 하는데 걸린 이유가 하나도 없는 장(잘못 자동 승인) 0건, 걸린 이유가 정답과 같은 장 90% 이상. 칸 정확도와 지어낸 칸은 기록만 한다
- 걸린 이유는 심사와 같은 코드(`compareBusinessDoc`)가 만든다. AI가 정답대로 읽었을 때 규칙이 정답과 같은 이유로 거는지는 `npm test`가 견본마다 본다(`business-doc-sample-score.test.ts`, 돈이 들지 않는다). 업종·상호 규칙을 바꾸면 여기서 먼저 걸린다
- **사업자등록번호는 검증 숫자(끝자리)가 일부러 틀린 번호만 쓴다.** 맞으면 실제 사업자의 번호일 수 있다. `npm test`가 확인한다
- 견본은 `sample-list.mjs`에 한 번만 적고, 거기서 파일과 정답을 같이 만든다. 글꼴에 따라 사진이 조금 달라질 수 있어서 고칠 장만 다시 만든다. 이 컴퓨터에 깔린 Chrome을 쓴다

```bash
# 고른 장만 다시 만들기
node tests/ai-samples/business_doc/make-samples.mjs q07 q11

# 사진은 그대로 두고 정답만 모두 다시 쓰기
node tests/ai-samples/business_doc/make-samples.mjs --answers
```
