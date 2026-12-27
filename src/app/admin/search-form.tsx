import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * 운영자 목록의 검색 칸(#1075). 검색하면 1쪽부터 다시 본다.
 * hidden은 검색해도 지킬 거르기·정렬(주소에 적는 이름과 값)이고, 비어 있으면 주소에 넣지 않는다.
 * 목록에 거르기 줄(FilterForm)이 있으면 이 칸 대신 SearchField를 쓴다
 */
export function SearchForm({
  action,
  query,
  label,
  placeholder,
  hidden = {},
}: {
  action: string;
  query: string;
  label: string;
  placeholder: string;
  hidden?: Record<string, string | null | undefined>;
}) {
  return (
    <form action={action} className="flex w-full max-w-md gap-2">
      {Object.entries(hidden).map(([name, value]) =>
        value ? <input key={name} type="hidden" name={name} value={value} /> : null,
      )}
      <SearchInput query={query} label={label} placeholder={placeholder} />
    </form>
  );
}

/** 거르기 줄(FilterForm)과 떨어진 자리에 두는 검색 칸. formId의 거르기 조건과 검색어를 한 번에 보낸다 */
export function SearchField({
  formId,
  ...input
}: {
  formId: string;
  query: string;
  label: string;
  placeholder: string;
}) {
  return (
    <div className="flex w-full max-w-md gap-2">
      <SearchInput formId={formId} {...input} />
    </div>
  );
}

function SearchInput({
  formId,
  query,
  label,
  placeholder,
}: {
  formId?: string;
  query: string;
  label: string;
  placeholder: string;
}) {
  return (
    <>
      {/* 메뉴를 다시 눌러 검색어 없는 목록으로 가면 칸도 비운다 */}
      <Input
        key={query}
        form={formId}
        name="q"
        defaultValue={query}
        maxLength={50}
        placeholder={placeholder}
        aria-label={label}
      />
      <Button type="submit" form={formId} variant="outline">
        검색
      </Button>
    </>
  );
}
