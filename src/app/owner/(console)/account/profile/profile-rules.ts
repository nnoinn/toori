// 내 디자이너 프로필 (S-415, 12/20 nnoinn, #795) 주소와 문구. 화면('use client')과 서버가 같이 쓴다.
// 디자이너로 초대를 받으면 들어가자마자 이 화면(?welcome=1)으로 와서 사진·직급·소개를 정한다. 매니저로만 들어오면 오지 않는다.
// 이름은 원장님·매니저가 정한 그대로라 여기서 고치지 않는다(권한 표).

import { DEFAULT_NEXT } from '@/server/auth/paths';

export const MY_PROFILE_PATH = '/owner/account/profile';

/** 들어가자마자 보는 프로필 단계 주소 */
export const MY_PROFILE_WELCOME_PATH = `${MY_PROFILE_PATH}?welcome=1`;

/** 프로필 단계를 마치거나 건너뛰면 가는 곳(원장님 화면) */
export const AFTER_PROFILE_PATH = DEFAULT_NEXT.owner;

export const MY_PROFILE_TEXT = {
  pageTitle: '내 디자이너 프로필',
  description: '사진·직급·소개는 손님에게 보이는 디자이너 프로필에 나와요.',
  welcome: '샵에 들어왔어요. 손님에게 보일 내 프로필을 정해 주세요',
  welcomeHint: '원장님이 적어 둔 내용을 채워 두었어요. 나중에 고쳐도 돼요',
  nameHint: '이름은 원장님이 정해요',
  photoHint: '사진은 지금은 원장님·매니저가 바꿔요',
  noPhoto: '사진 없음',
  save: '저장',
  saveAndStart: '저장하고 시작하기',
  later: '나중에 하기',
  saved: '저장했어요',
  notDesigner: '디자이너로 연결된 계정만 고칠 수 있어요',
} as const;

/**
 * 초대를 받고 들어간 뒤 갈 곳. 디자이너로 들어왔으면(매니저 권한도 받았어도) 프로필 단계로,
 * 매니저로만 들어왔으면 바로 원장님 화면으로 간다
 */
export function afterAcceptPath(hasDesigner: boolean): string {
  return hasDesigner ? MY_PROFILE_WELCOME_PATH : AFTER_PROFILE_PATH;
}

/** 주소의 ?welcome=1 이면 들어가자마자 보는 단계다(여러 개거나 다른 값이면 그냥 고치는 화면) */
export function isWelcomeStep(welcome: string | string[] | undefined): boolean {
  return welcome === '1';
}
