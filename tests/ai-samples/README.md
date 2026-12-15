# AI 읽기 견본 시험

진짜 AI를 붙인 읽기(S-109 메뉴판 사진, A-115 사업자등록증)가 제대로 읽는지 직접 만든 견본으로 시험한다(12/13 nnoinn, #851). 지금(3-B)과 출시 전에 같은 견본으로 다시 돌린다. 진짜 AI를 불러 돈이 들기 때문에 `npm test`·GitHub 검사에서는 돌지 않는다.

## 폴더

- `menu_photo/`: 메뉴판 사진 견본(정민석). `make-samples.mjs`가 사진과 정답을 같이 만든다
- `business_doc/`: 사업자등록증 견본(강규민, 나중에 더함)

견본 하나는 파일(사진·PDF)과 같은 이름의 정답 파일(`.json`)이다.

```json
{ "about": "두 단 메뉴판, 소요 시간 없음", "files": ["02-hair-two-columns.jpg"], "expect": {} }
```

`expect`만 목적마다 다르다. 메뉴판은 `menu-photo-sample-score.ts`의 `MenuSampleExpect`를 따른다. 모두 지어낸 이름·가격·번호로 만들고 '견본' 표시를 넣는다. 남의 사진·진짜 서류는 올리지 않는다(레포 공개).

## 돌리기

`.env.local`에 `ANTHROPIC_API_KEY`가 있어야 한다. 팀 규칙대로 가장 싼 모델(Haiku)로 몇 장부터 돌리고, 결과와 사용량을 본 뒤 늘린다.

```bash
npm run ai-samples -- menu-photo
```

- 기본은 앞의 3장만 돈다. 모두: `AI_SAMPLE_COUNT=all`, 장수: `AI_SAMPLE_COUNT=10`
- 고른 견본만: `AI_SAMPLE_ONLY=05,10` (id 앞 번호)
- 모델 바꾸기: `AI_MODEL_OVERRIDE=sonnet` (Haiku가 틀린 견본만 Sonnet으로, 기술 가이드 2장)
- 결과표를 파일로도: `AI_SAMPLE_REPORT=/경로/결과.md`

결과표에는 견본마다 맞은 줄·지어낸 줄·틀린 곳과, 부른 횟수·토큰 합, 업종(헤어·네일·속눈썹·메뉴판 아님)별 요약이 나온다. 업종은 견본 이름에 든 `-hair-`·`-nail-`·`-lash-`·`-not-menu-`로 나눈다. 메뉴판 하나를 나눠 찍은 견본은 정답 파일의 `files`에 사진을 여러 장 적으면, 원장님이 여러 장을 고른 것처럼 한 장씩 읽어 차례대로 잇는다. 모두 돌렸을 때만 통과 기준(메뉴판: 이름·정가 98% 이상, 지어낸 줄 0개, 메뉴판이 아닌 사진은 '읽지 못함')으로 판단한다. 시험은 원장님 한도를 세지 않고 DB에 기록하지 않는다.
