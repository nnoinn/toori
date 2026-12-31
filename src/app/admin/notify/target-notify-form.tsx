'use client';

import { useRef, useState, useTransition } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useRefresh } from '@/components/ui/use-refresh';
import { SHOP_CATEGORIES, type ShopCategory } from '@/server/policy/catalog';
import { previewTargetNotification, sendTargetNotification } from '@/server/target-notify/admin';
import { TARGET_NOTIFY_ERRORS } from '@/server/target-notify/errors';
import {
  checkTargetNotifyInput,
  TARGET_AUDIENCE_LABELS,
  TARGET_KIND_LABELS,
  type TargetAudience,
  type TargetKind,
  type TargetNotifyInput,
  targetCategoryText,
  targetNotifyMessage,
  targetRegionText,
} from '@/server/target-notify/rules';

import { recountText, sendBlockedText, sentSummaryText, targetNotifyHref } from './format';
import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';
import { Chip, KindPicker, MessageFields, MessagePreview, SEND_FAILED } from './notify-fields';
import { RegionPicker } from './region-picker';
import type { RegionOption } from './region-search';
import { type SendTicket, sendTicketFor } from './send-ticket';

type Account = { audience: TargetAudience; id: string; label: string };

const AUDIENCES = Object.keys(TARGET_AUDIENCE_LABELS) as TargetAudience[];

function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/** 확인 창에 보여 준 알림과 받을 사람 수. [보내기]는 이 값을 그대로 보낸다 */
type Ready = { notice: TargetNotifyInput; count: number };

// 알림 보내기 (A-109). 받을 계정 종류·종류·지역·업종(원장님만)을 고르고 내용을 적은 뒤 [보내기]를 누르면,
// 적은 것을 검사하고 받을 사람을 세어 확인 창에서 "○○명에게 보낼까요?"라고 한 번 더 묻는다(#1075 ⑥, NOTI-20).
// 그사이 받을 사람 수가 바뀌었으면 보내지 않고 새 수로 다시 묻는다.
// account가 있으면 그 한 사람에게 보낸다(회원 상세·샵 상세의 [알림 보내기]에서 연다). 그때는 지역·업종을 고르지 않는다.
export function TargetNotifyForm({
  regions,
  account,
}: {
  regions: Record<TargetAudience, RegionOption[]>;
  account: Account | null;
}) {
  const refresh = useRefresh();
  const [audience, setAudience] = useState<TargetAudience>(account?.audience ?? 'customer');
  const [kind, setKind] = useState<TargetKind>('info');
  const [regionCodes, setRegionCodes] = useState<string[]>([]);
  const [categories, setCategories] = useState<ShopCategory[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [ready, setReady] = useState<Ready | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const ticket = useRef<SendTicket | null>(null);

  const filter = {
    audience,
    kind,
    regionCodes: [...regionCodes].sort(),
    categories,
    accountIds: account ? [account.id] : null,
  };
  const message = targetNotifyMessage({
    ...filter,
    title: title.trim() || '제목',
    body: body.trim() || '본문',
    url: url.trim() || null,
  });

  /** 받을 사람 조건이 바뀌면 앞의 안내를 지운다 */
  function changeFilter(change: () => void) {
    change();
    setError(null);
    setDone(null);
  }

  function chooseAudience(next: TargetAudience) {
    changeFilter(() => {
      setAudience(next);
      setRegionCodes([]);
      setCategories([]);
      if (next === 'owner') setKind('info');
    });
  }

  /**
   * 받을 사람을 세어 확인 창을 연다. 보낼 수 없으면 창 대신 까닭을 보여 준다. recounted는 창을 연 사이에 수가 바뀌어 다시 셀 때다.
   * 연결이 끊기면 부르는 쪽이 잡는다
   */
  async function countAndAsk(notice: TargetNotifyInput, recounted: boolean) {
    const result = await previewTargetNotification(notice);
    const blocked = result.ok ? sendBlockedText(result.data) : result.error.message;
    if (!result.ok || blocked !== null) {
      setConfirming(false);
      setError(blocked);
      return;
    }
    const { count } = result.data;
    setReady({ notice, count });
    setConfirming(true);
    setError(recounted ? recountText(count) : null);
  }

  function ask() {
    setError(null);
    setDone(null);
    const checked = checkTargetNotifyInput({ ...filter, title, body, url });
    if (!checked.ok) {
      setError(TARGET_NOTIFY_ERRORS[checked.code]);
      return;
    }
    startTransition(async () => {
      try {
        await countAndAsk(checked.data, false);
      } catch {
        setError(SEND_FAILED);
      }
    });
  }

  function send() {
    if (!ready) return;
    const { notice, count } = ready;
    setError(null);
    ticket.current = sendTicketFor(ticket.current, notice);
    const { sendId } = ticket.current;
    startTransition(async () => {
      // 답을 받기 전에 끊기면 보냈는지 알 수 없다. 창을 그대로 둬서 같은 번호로 다시 보낼 수 있게 한다(OPS-34·39)
      let lost = RESULT_UNKNOWN_MESSAGE;
      try {
        const result = await sendTargetNotification({ ...notice, expectedCount: count, sendId });
        if (result.ok) {
          ticket.current = null;
          setConfirming(false);
          setDone(sentSummaryText(result.data));
          setTitle('');
          setBody('');
          setUrl('');
          await refresh();
        } else if (result.error.code === 'COUNT_CHANGED') {
          // 보내지 않은 것이 확실하다
          lost = SEND_FAILED;
          await countAndAsk(notice, true);
        } else {
          setConfirming(false);
          setError(result.error.message);
        }
      } catch {
        setError(lost);
      }
    });
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">받는 사람</legend>
          {account ? (
            <p className="text-sm">
              {TARGET_AUDIENCE_LABELS[account.audience]} 한 사람:{' '}
              <span className="font-medium">{account.label}</span>
              <Link href={targetNotifyHref()} className="ml-2 text-muted-foreground underline">
                지정 풀기
              </Link>
            </p>
          ) : (
            <div className="flex gap-2">
              {AUDIENCES.map((value) => (
                <Chip
                  key={value}
                  pressed={audience === value}
                  onClick={() => chooseAudience(value)}
                >
                  {TARGET_AUDIENCE_LABELS[value]}
                </Chip>
              ))}
            </div>
          )}
        </fieldset>

        <KindPicker
          audience={audience}
          kind={kind}
          onChange={(next) => changeFilter(() => setKind(next))}
        />

        {account ? null : (
          <RegionPicker
            key={audience}
            audience={audience}
            options={regions[audience]}
            chosen={regionCodes}
            onToggle={(code) => changeFilter(() => setRegionCodes(toggle(regionCodes, code)))}
          />
        )}

        {account || audience === 'customer' ? null : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">업종</legend>
            <div className="flex gap-2">
              {SHOP_CATEGORIES.map((category) => (
                <Chip
                  key={category.key}
                  pressed={categories.includes(category.key)}
                  onClick={() =>
                    changeFilter(() => setCategories(toggle(categories, category.key)))
                  }
                >
                  {category.label}
                </Chip>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">고르지 않으면 모든 업종이에요.</p>
          </fieldset>
        )}

        <MessageFields
          audience={audience}
          value={{ title, body, url }}
          onChange={(next) => {
            setTitle(next.title);
            setBody(next.body);
            setUrl(next.url);
            setError(null);
          }}
        />
        <MessagePreview message={message} />

        <div>
          <Button onClick={ask} disabled={pending}>
            보내기
          </Button>
        </div>
        {/* 창이 열려 있으면 창 안에 보여 준다. 창을 닫아도 안내는 여기에 남는다 */}
        {error && !confirming ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {done ? (
          <p role="status" className="text-sm text-primary">
            {done}
          </p>
        ) : null}
      </CardContent>

      <Dialog open={confirming} onOpenChange={(next) => (pending ? null : setConfirming(next))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{ready?.count.toLocaleString('ko-KR')}명에게 알림을 보낼까요?</DialogTitle>
            <DialogDescription>
              보낸 알림은 거둘 수 없어요. 알림함에 들어가고, 푸시 알림을 켜 둔 기기에는 푸시로도
              가요.
            </DialogDescription>
          </DialogHeader>
          {ready ? <ReadySummary notice={ready.notice} account={account} /> : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={pending}>
              닫기
            </Button>
            <Button onClick={send} disabled={pending}>
              보내기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** 확인 창의 내용. 세는 사이에 화면에서 고친 값이 아니라, 정말로 보낼 알림을 보여 준다 */
function ReadySummary({ notice, account }: { notice: TargetNotifyInput; account: Account | null }) {
  const message = targetNotifyMessage(notice);
  const who = account
    ? `${TARGET_AUDIENCE_LABELS[account.audience]} ${account.label}`
    : [
        TARGET_AUDIENCE_LABELS[notice.audience],
        targetRegionText(notice.regionCodes),
        ...(notice.audience === 'owner' ? [targetCategoryText(notice.categories)] : []),
      ].join(', ');
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">받는 사람</dt>
      <dd>{who}</dd>
      <dt className="text-muted-foreground">종류</dt>
      <dd>{TARGET_KIND_LABELS[notice.kind]}</dd>
      <dt className="text-muted-foreground">제목</dt>
      <dd>{message.title}</dd>
      <dt className="text-muted-foreground">누르면</dt>
      <dd>{message.url}</dd>
    </dl>
  );
}
