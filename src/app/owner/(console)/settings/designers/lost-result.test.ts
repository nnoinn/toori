// 디자이너 화면에서 저장하다 답을 받지 못한 뒤, 새로 읽은 목록으로 이미 끝난 일인지 보는 판단 (ERR-05, S-414·S-415)

import { describe, expect, it } from 'vitest';

import type { DesignerItem } from './designer-store';
import {
  accountDone,
  designerListDone,
  type LostSave,
  savedDesigner,
  type MembersAndInvites,
} from './lost-result';

const item = (id: string, patch: Partial<DesignerItem> = {}): DesignerItem => ({
  id,
  name: id,
  title: null,
  intro: null,
  photoPath: null,
  hidden: false,
  ...patch,
});

describe('savedDesigner', () => {
  const adding: LostSave = {
    designerId: null,
    values: { name: '민지', title: '실장', intro: null },
    photo: { kind: 'keep' },
    knownIds: ['a'],
  };

  it('새 디자이너는 누르기 전에 없던 디자이너가 적은 값 그대로 있을 때만 더해진 것으로 본다', () => {
    const added = item('new', { name: '민지', title: '실장' });
    expect(savedDesigner(adding, [item('a'), added])).toEqual(added);
    expect(savedDesigner(adding, [item('a')])).toBeNull();
    // 누르기 전부터 있던 디자이너, 숨긴 디자이너, 다른 사람이 같은 이름으로 더한 디자이너
    expect(savedDesigner(adding, [item('a', { name: '민지', title: '실장' })])).toBeNull();
    expect(savedDesigner(adding, [{ ...added, hidden: true }])).toBeNull();
    expect(savedDesigner(adding, [{ ...added, title: '원장' }])).toBeNull();
  });

  it('고친 디자이너는 이름·직급·소개가 모두 적은 값과 같을 때만 저장된 것으로 본다', () => {
    const editing: LostSave = { ...adding, designerId: 'a' };
    expect(savedDesigner(editing, [item('a', { name: '민지', title: '실장' })])?.id).toBe('a');
    expect(savedDesigner(editing, [item('a', { name: '민지' })])).toBeNull();
    expect(savedDesigner(editing, [])).toBeNull();
  });

  it('사진을 바꿨으면 올린 사진이 들어가 있어야, 뺐으면 사진이 없어야 저장된 것으로 본다', () => {
    const base = { name: '민지', title: '실장' };
    const set: LostSave = {
      ...adding,
      designerId: 'a',
      photo: { kind: 'set', path: 'shop/new.webp', consent: true },
    };
    const removed: LostSave = { ...set, photo: { kind: 'remove' } };
    const withPhoto = (photoPath: string | null) => [item('a', { ...base, photoPath })];
    expect(savedDesigner(set, withPhoto('shop/new.webp'))).not.toBeNull();
    expect(savedDesigner(set, withPhoto('shop/old.webp'))).toBeNull();
    expect(savedDesigner(removed, withPhoto(null))).not.toBeNull();
    expect(savedDesigner(removed, withPhoto('shop/old.webp'))).toBeNull();
  });
});

describe('designerListDone', () => {
  it('숨기기는 숨긴 목록에, 다시 보이기는 보이는 목록에 있어야 끝난 것이다', () => {
    const shown = [item('a')];
    const hidden = [item('a', { hidden: true })];
    expect(designerListDone({ kind: 'hide', designerId: 'a' }, hidden)).toBe(true);
    expect(designerListDone({ kind: 'hide', designerId: 'a' }, shown)).toBe(false);
    expect(designerListDone({ kind: 'show', designerId: 'a' }, shown)).toBe(true);
    expect(designerListDone({ kind: 'show', designerId: 'a' }, hidden)).toBe(false);
  });

  it('순서는 보이는 디자이너가 놓은 순서 그대로일 때만 저장된 것이다', () => {
    const lost = { kind: 'order', designerIds: ['b', 'a'] } as const;
    const hidden = item('c', { hidden: true });
    expect(designerListDone(lost, [item('b'), item('a'), hidden])).toBe(true);
    expect(designerListDone(lost, [item('a'), item('b'), hidden])).toBe(false);
    expect(designerListDone(lost, [item('b'), item('a'), item('d')])).toBe(false);
  });
});

describe('accountDone', () => {
  const view: MembersAndInvites = {
    members: [{ memberId: 'm', isManager: true }],
    openInvites: [{ inviteId: 'i' }],
  };

  it('링크 취소와 내보내기는 목록에서 없어졌을 때, 매니저는 바꾼 값이 됐을 때 끝난 것이다', () => {
    expect(accountDone({ kind: 'cancel', inviteId: 'i' }, view)).toBe(false);
    expect(accountDone({ kind: 'cancel', inviteId: 'gone' }, view)).toBe(true);
    expect(accountDone({ kind: 'remove', memberId: 'm' }, view)).toBe(false);
    expect(accountDone({ kind: 'remove', memberId: 'gone' }, view)).toBe(true);
    expect(accountDone({ kind: 'manager', memberId: 'm', isManager: true }, view)).toBe(true);
    expect(accountDone({ kind: 'manager', memberId: 'm', isManager: false }, view)).toBe(false);
    // 그사이 샵에서 나간 계정은 매니저를 바꾼 것으로 보지 않는다
    expect(accountDone({ kind: 'manager', memberId: 'gone', isManager: true }, view)).toBe(false);
  });
});
