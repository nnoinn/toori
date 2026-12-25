import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { DB_CONNECT_TIMEOUT_SECONDS } from '../server/policy/connections';
import * as schema from './schema';

// 서버 전용 DB 접속. 브라우저 코드(use client)에서 가져다 쓰지 않는다.
// Supabase 트랜잭션 풀러(포트 6543)에 접속하므로 prepared statement를 끈다(prepare: false).

/**
 * postgres.js 접속 설정.
 * - prepare: false — 트랜잭션 풀러는 prepared statement를 쓸 수 없다.
 * - max_pipeline: 0 — 한 연결에 조회를 겹쳐 보내지 않는다(11/20). 동시에 보내는 조회가 연결 수(기본 10개)를 넘으면
 *   postgres.js는 쓰고 있는 연결에 다음 조회를 겹쳐 보내는데, 트랜잭션 풀러에서는 그렇게 겹쳐 보낸 조회 일부가
 *   오류도 없이 끝나지 않았다(운영자 첫 화면이 30초 멈춤. 세션 모드 5432에서는 멈추지 않음). 0이면 넘친 조회는
 *   연결이 빌 때까지 postgres.js 안에서 기다렸다가 보낸다.
 *   max_pipeline은 postgres.js 3.4 코드에 있는 설정이지만 타입 정의에 빠져 있어서, 글자 그대로 넘기지 않고 이 변수로 넘긴다.
 *   빠지지 않게 index.test.ts가 지킨다
 * - connect_timeout — DB에 접속이 되지 않으면 이만큼만 기다리고 실패한다(3-1 공-6)
 */
const CLIENT_OPTIONS = {
  prepare: false,
  max_pipeline: 0,
  connect_timeout: DB_CONNECT_TIMEOUT_SECONDS,
};

/**
 * 트랜잭션용 접속 설정(#538, 11/22). max_pipeline 0인 접속에서는 postgres.js가 트랜잭션(sql.begin)에 연결을 잡아 두지 못해
 * 모든 트랜잭션이 UNSAFE_TRANSACTION으로 실패했다(connection.js의 execute가 sent.length < max_pipeline일 때만 onexecute로
 * 연결을 잡는다). 그래서 트랜잭션만 이 접속으로 연다. 트랜잭션 밖의 조회는 위 접속만 써서 겹쳐 보내지 않고, 트랜잭션 안에서는
 * 풀러가 서버 연결 하나를 붙잡아 두므로 다른 조회와 섞이지 않는다. 빠지지 않게 index.test.ts와 index.db.test.ts가 지킨다
 */
const TRANSACTION_CLIENT_OPTIONS = {
  prepare: false,
  max_pipeline: 1,
  connect_timeout: DB_CONNECT_TIMEOUT_SECONDS,
};

/**
 * 서버 DB 접속. 조회는 위 조회용 접속으로, 트랜잭션(db.transaction은 client.begin을 부른다)은 트랜잭션용 접속으로 연다.
 * drizzle은 감싼 접속(client)의 값 변환만 바꾼다(json·jsonb는 drizzle이 이미 글자로 바꿔 넘기므로 그대로 보내고,
 * 날짜·시각은 drizzle이 직접 바꾼다). 트랜잭션용 접속에도 같은 변환을 넣지 않으면 트랜잭션 안에서는 json·jsonb가
 * 한 번 더 글자로 감싸져 `[]`가 jsonb 문자열 `"[]"`로 저장되고, 날짜·시각을 읽은 값의 모양도 트랜잭션 밖과 달라진다(#699).
 * DB 테스트(tests/db/test-db.ts)는 drizzle로 감싼 접속 하나만 써서 이 차이를 보지 못하므로 index.test.ts와 index.db.test.ts가 지킨다
 */
export function createDb(url: string) {
  const client = postgres(url, CLIENT_OPTIONS);
  const transactionClient = postgres(url, TRANSACTION_CLIENT_OPTIONS);
  client.begin = transactionClient.begin;
  const db = drizzle(client, { schema, casing: 'snake_case' });
  // postgres.js는 접속마다 이 두 목록을 그대로 들고 쓰므로, 새 객체로 바꾸지 않고 안에 덮어쓴다
  Object.assign(transactionClient.options.serializers, client.options.serializers);
  Object.assign(transactionClient.options.parsers, client.options.parsers);
  return Object.assign(db, {
    /** 트랜잭션용 접속(설정 확인과 테스트에서 닫을 때 쓴다) */
    $transactionClient: transactionClient,
  });
}

let db: ReturnType<typeof createDb> | undefined;

export function getDb() {
  if (!db) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error('DATABASE_URL이 없어요. 레포 최상위의 .env.local을 확인해 주세요.');
    }
    db = createDb(url);
  }
  return db;
}
