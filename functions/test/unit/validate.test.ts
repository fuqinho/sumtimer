import { describe, expect, it } from 'vitest';
import { parseRequest } from '../../src/imports/validate';
import { now } from '../times';

const iso = (ms: number) => new Date(ms).toISOString();
const hour = 3600000;

function item(over: Record<string, unknown> = {}) {
  return {
    id: 'gha_1',
    kind: 'exercise',
    type: 'walking',
    start: iso(now - 2 * hour),
    end: iso(now - hour),
    ...over,
  };
}

function parseOne(over: Record<string, unknown> = {}) {
  const parsed = parseRequest(
    { version: 1, source: 'healthconnector', items: [item(over)] },
    now
  );
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.items[0];
}

describe('parseRequest', () => {
  it('accepts a valid item', () => {
    expect(parseOne({ title: ' Walk ', priority: 1 })).toEqual({
      ok: true,
      item: {
        id: 'gha_1',
        kind: 'exercise',
        src: {
          startMs: now - 2 * hour,
          endMs: now - hour,
          deleted: false,
          priority: 1,
          type: 'walking',
          title: 'Walk',
        },
      },
    });
  });

  it('refuses a request it cannot read as a whole', () => {
    const refuse = (body: unknown) => expect(parseRequest(body, now).ok).toBe(false);
    refuse(null);
    refuse({ version: 2, source: 'a', items: [] });
    refuse({ version: 1, source: 'A B', items: [] });
    refuse({ version: 1, source: 'a', items: 'x' });
    refuse({ version: 1, source: 'a', items: new Array(51).fill(item()) });
  });

  it('rejects ids that cannot be part of a document path', () => {
    for (const id of ['a/b', '', '..', 'a b', 'x'.repeat(129), 5, null]) {
      expect(parseOne({ id })).toMatchObject({ ok: false, status: 'rejected' });
    }
  });

  it('answers an unknown kind for the item alone', () => {
    expect(parseOne({ kind: 'meal' })).toMatchObject({
      ok: false,
      status: 'unsupported',
    });
  });

  it('rejects times without a time zone, and other formats', () => {
    for (const start of [
      '2026-11-22T10:00:00',
      '2026-11-22 10:00:00.000Z',
      '+275760-09-13T00:00:00Z',
      1763805600000,
    ]) {
      expect(parseOne({ start })).toMatchObject({
        ok: false,
        status: 'rejected',
        reason: 'invalid start',
        key: { id: 'gha_1', kind: 'exercise' },
      });
    }
  });

  it('rejects times out of range', () => {
    const reason = (over: Record<string, unknown>) => {
      const parsed = parseOne(over);
      return parsed.ok ? null : parsed.reason;
    };
    expect(reason({ end: iso(now - 2 * hour) })).toBe('too short');
    expect(reason({ start: iso(now - 26 * hour) })).toBe('too long');
    expect(reason({ start: iso(now + hour), end: iso(now + 2 * hour) })).toBe(
      'in the future'
    );
    const longAgo = now - 11 * 365 * 24 * hour;
    expect(reason({ start: iso(longAgo), end: iso(longAgo + hour) })).toBe('too old');
  });

  it('accepts an offset, and reads it', () => {
    const parsed = parseOne({
      start: '2026-11-22T09:00:00+09:00',
      end: '2026-11-22T10:00:00+09:00',
    });
    expect(parsed.ok && parsed.item.src.startMs).toBe(Date.UTC(2026, 10, 22, 0));
  });

  it('does not lose a session to a strange type, title or priority', () => {
    const parsed = parseOne({ type: 'TYPE 56!', title: 'x'.repeat(300), priority: 99 });
    expect(parsed.ok && parsed.item.src).toMatchObject({ type: 'other', priority: 0 });
    expect(parsed.ok && parsed.item.src.title).toHaveLength(200);
    const upper = parseOne({ type: 'TYPE_56' });
    expect(upper.ok && upper.item.src.type).toBe('type_56');
  });

  it('gives sleep no type', () => {
    const parsed = parseOne({ kind: 'sleep', type: 'walking' });
    expect(parsed.ok && 'type' in parsed.item.src).toBe(false);
  });

  it('decides once about a session in a request', () => {
    const parsed = parseRequest(
      { version: 1, source: 's', items: [item(), item(), item({ kind: 'sleep' })] },
      now
    );
    expect(parsed.ok && parsed.items.map((i) => i.ok)).toEqual([true, false, true]);
  });
});
