// 두 사람(원장님과 매니저 등)이 같은 것을 같이 열어 고칠 때, 늦게 저장한 쪽에 알리는 문구(SLOT-19, 12/25 nnoinn).
// 저장하지 않고 이 문구만 보여 주고, 먼저 바꾼 값은 그대로 둔다. 화면을 연 때의 값과 비교한다(수정 시각은 손님이 홀딩만 해도 바뀐다)

export const EDITED_BY_OTHER = {
  code: 'EDITED_BY_OTHER',
  message: '그사이 다른 사람이 바꿨어요. 새로 보고 다시 해 주세요',
} as const;
