import { expect, it } from 'vitest';
import { collectPages } from '../src/services/pagination.js';

it('advances by returned items and stops on an empty page even when more are advertised', async () => {
  const offsets: number[] = [];
  const result = await collectPages((offset) => {
    offsets.push(offset);
    return Promise.resolve({
      items: offset ? [] : [3, 7],
      offset,
      limit: 100,
      total: offset ? 500 : 250,
    });
  });
  expect(offsets).toEqual([0, 2]);
  expect(result).toEqual({ items: [3, 7], truncated: true, reportedTotal: 500 });
});

it('keeps reading when a nonempty page lowers the total below an earlier count', async () => {
  const result = await collectPages((offset) =>
    Promise.resolve({
      items: [offset],
      offset,
      limit: 1,
      total: offset === 0 ? 3 : 2,
    })
  );
  expect(result).toStrictEqual({ items: [0, 1, 2] });
});

it('stops at the earlier advertised total if the last nonempty page omits its count', async () => {
  const offsets: number[] = [];
  const result = await collectPages((offset) => {
    offsets.push(offset);
    return Promise.resolve({
      items: [1, 2, 3].slice(offset, offset + 2),
      offset,
      limit: 2,
      total: offset ? Number.NaN : 3,
    });
  });
  expect(offsets).toEqual([0, 2]);
  expect(result).toStrictEqual({ items: [1, 2, 3] });
});

it('permits the page at offset 10,000 and stops if the total keeps growing', async () => {
  const result = await collectPages((offset) =>
    Promise.resolve({
      items: Array(100).fill(offset),
      offset,
      limit: 100,
      total: offset + 500,
    })
  );
  expect(result.truncated).toBe(true);
  expect(result.reportedTotal).toBe(10_500);
  expect(result.items).toHaveLength(10_100);
  expect(result.items.at(-1)).toBe(10_000);
});

it.each([[], [1, 2]].map((items) => ({ items })))(
  'leaves complete results unmarked for $items',
  async ({ items }) => {
    const result = await collectPages((offset) =>
      Promise.resolve({ items, offset, limit: 100, total: items.length })
    );
    expect(result).toStrictEqual({ items });
  }
);

it.each([null, 100])(
  'retains the last valid total (%s) if the final page omits it',
  async (initial) => {
    const result = await collectPages((offset) =>
      Promise.resolve({
        items: offset ? [] : [1],
        offset,
        limit: 100,
        total: offset ? Number.NaN : (initial ?? Number.NaN),
      })
    );
    expect(result).toStrictEqual({ items: [1], truncated: true, reportedTotal: initial });
  }
);
