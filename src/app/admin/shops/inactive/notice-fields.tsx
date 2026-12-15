'use client';

// 활동이 줄어든 샵 [알림 보내기]·[선택한 샵에 알림 보내기] 확인 창의 '보낼 알림' 칸(A-112, 12/15 nnoinn).
// 정해 둔 양식(INACTIVE_SHOP_TEMPLATES)을 고르면 원장님에게 보일 제목·본문과 누르면 열 화면을 보여 주고,
// '직접 쓰기'를 고르면 제목·본문을 쓰고 누르면 열 화면을 고른다. 보내는 문구는 서버가 다시 정한다(checkInactiveShopNotice)

import { useId } from 'react';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import {
  CUSTOM_NOTICE_KEY,
  INACTIVE_SHOP_NOTICE_LINKS,
  INACTIVE_SHOP_TEMPLATES,
  type InactiveShopNoticeKey,
  noticeLinkLabel,
} from '@/server/admin/inactive-shops-rules';
import { TARGET_NOTIFY_BODY_MAX, TARGET_NOTIFY_TITLE_MAX } from '@/server/policy/target-notify';

/** 확인 창에서 고른 알림. 서버에 그대로 넘긴다(url ''이면 원장님 알림함) */
export type NoticeChoice = {
  template: InactiveShopNoticeKey;
  title: string;
  body: string;
  url: string;
};

/** 처음에는 첫 양식, 직접 쓰기의 누르면 열 화면은 매물 등록 */
export const DEFAULT_NOTICE_CHOICE: NoticeChoice = {
  template: INACTIVE_SHOP_TEMPLATES[0].key,
  title: '',
  body: '',
  url: INACTIVE_SHOP_NOTICE_LINKS[0].url,
};

function length(text: string): number {
  return Array.from(text.trim()).length;
}

export function NoticeFields({
  value,
  onChange,
  disabled = false,
}: {
  value: NoticeChoice;
  onChange: (next: NoticeChoice) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const template = INACTIVE_SHOP_TEMPLATES.find((item) => item.key === value.template);
  const set = (patch: Partial<NoticeChoice>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-template`}>보낼 알림</Label>
        <NativeSelect
          id={`${id}-template`}
          value={value.template}
          disabled={disabled}
          onChange={(event) => set({ template: event.target.value as InactiveShopNoticeKey })}
        >
          {INACTIVE_SHOP_TEMPLATES.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
          <option value={CUSTOM_NOTICE_KEY}>직접 쓰기</option>
        </NativeSelect>
      </div>
      {template ? (
        <div className="flex flex-col gap-1 rounded-lg bg-muted p-3 text-sm">
          <p className="font-medium">{template.title}</p>
          <p className="text-muted-foreground">{template.body}</p>
          <p className="text-xs text-muted-foreground">
            누르면 {noticeLinkLabel(template.url)} 화면이 열려요
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg bg-muted p-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-title`}>제목</Label>
            <Input
              id={`${id}-title`}
              value={value.title}
              disabled={disabled}
              maxLength={TARGET_NOTIFY_TITLE_MAX}
              onChange={(event) => set({ title: event.target.value })}
              className="bg-card"
            />
            <p className="text-right text-xs text-muted-foreground">
              {length(value.title)}/{TARGET_NOTIFY_TITLE_MAX}자
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-body`}>본문</Label>
            <Textarea
              id={`${id}-body`}
              value={value.body}
              disabled={disabled}
              rows={3}
              maxLength={TARGET_NOTIFY_BODY_MAX}
              onChange={(event) => set({ body: event.target.value })}
              className="bg-card"
            />
            <p className="text-right text-xs text-muted-foreground">
              {length(value.body)}/{TARGET_NOTIFY_BODY_MAX}자
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-url`}>누르면 열 화면</Label>
            <NativeSelect
              id={`${id}-url`}
              value={value.url}
              disabled={disabled}
              onChange={(event) => set({ url: event.target.value })}
              className="bg-card"
            >
              {INACTIVE_SHOP_NOTICE_LINKS.map((link) => (
                <option key={link.url} value={link.url}>
                  {link.label}
                </option>
              ))}
              <option value="">알림함만</option>
            </NativeSelect>
          </div>
          <p className="text-xs text-muted-foreground">
            서비스 이용 안내만 보내요. 할인 행사 같은 광고는 보내지 않아요(원장님에게는 광고성 알림
            동의를 받지 않아요).
          </p>
        </div>
      )}
    </div>
  );
}
