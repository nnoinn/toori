// DB 테스트 준비 (vitest globalSetup, docs/tech-guide.md 3-4 "DB 테스트").
// TEST_DATABASE_URL이 있을 때만 돈다. 테스트가 같이 쓰는 DB에 마이그레이션을 모두 적용한다(prepare-db.ts)

import { prepareDb } from './prepare-db';

export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;
  await prepareDb(url);
}
