import { formatKstDateTime } from '@/lib/time';

// 공지 본문 (A-107, 공통 UI, 연결 24). 고객 /notices/[id]·원장님 /owner/notices/[id] 화면이 getNotice로 읽은 공지를 넘겨 그린다.
// 바깥 틀(제목 줄, 뒤로 가기)은 화면마다 정한다. 본문은 운영자가 쓴 줄바꿈 그대로 보인다.
// headingLevel: 바깥 틀에 이미 화면 제목(h1)이 있으면 'h2'로 넘겨 공지 제목을 한 단계 아래 제목으로 그린다(원장님 화면, #683)
export function NoticeArticle({
  notice,
  headingLevel = 'h1',
}: {
  notice: { title: string; body: string; createdAt: Date };
  headingLevel?: 'h1' | 'h2';
}) {
  const Heading = headingLevel;
  return (
    <article className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <p className="text-xs font-semibold text-primary">공지</p>
        <Heading className="text-lg font-bold">{notice.title}</Heading>
        <p className="text-xs text-muted-foreground">{formatKstDateTime(notice.createdAt)}</p>
      </header>
      <p className="text-sm leading-relaxed break-words whitespace-pre-line">{notice.body}</p>
    </article>
  );
}
