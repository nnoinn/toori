// DB 테스트 준비 (vitest globalSetup, docs/tech-guide.md 3-4 "DB 테스트").
// TEST_DATABASE_URL이 있을 때만 돈다. 테스트가 같이 쓰는 DB와 진짜로 저장하는 테스트의 DB에 마이그레이션을 모두 적용한다(prepare-db.ts)

import { prepareCommittedDb, prepareDb } from './prepare-db';

export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;
  // 둘 다 접속 계정의 search_path를 바꾸므로 한꺼번에 하지 않고 차례로 한다
  await prepareDb(url);
  await prepareCommittedDb(url);
}
