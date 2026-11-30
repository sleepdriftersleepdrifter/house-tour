import { describe, it, expect } from 'vitest';
import { createLRU } from '../../src/sweeps/lru.js';
import { cubeBytes } from '../../src/sweeps/tileLoader.js';

describe('P3.2 LRU', () => {
  it('P3.2 evicts least-recently-used first and disposes evicted values', () => {
    const evicted = [];
    const lru = createLRU({ budgetBytes: 100, onEvict: (k) => evicted.push(k) });
    lru.set('a', 1, 40); lru.set('b', 2, 40);
    lru.get('a'); // b is now the oldest
    expect(lru.makeRoom(40)).toBe(true);
    expect(evicted).toEqual(['b']);
    lru.set('c', 3, 40);
    expect(lru.keys()).toEqual(['a', 'c']);
    expect(lru.stats().bytes).toBe(80);
  });

  it('P3.2 byte accounting stays exact through set/replace/delete/evict', () => {
    const lru = createLRU({ budgetBytes: 1000 });
    lru.set('a', 1, 300); lru.set('b', 2, 300); lru.set('a', 3, 100);
    expect(lru.stats()).toMatchObject({ entries: 2, bytes: 400, evictions: 0 });
    lru.delete('b');
    expect(lru.stats().bytes).toBe(100);
    lru.makeRoom(950);
    expect(lru.stats()).toMatchObject({ entries: 0, bytes: 0, evictions: 1 });
  });

  it('P3.2 never evicts protected entries and reports when it cannot make room', () => {
    const lru = createLRU({ budgetBytes: 100 });
    lru.set('a', 1, 60); lru.set('b', 2, 30);
    expect(lru.makeRoom(40, (k) => k === 'a')).toBe(true);
    expect(lru.keys()).toEqual(['a']);
    expect(lru.makeRoom(50, (k) => k === 'a')).toBe(false);
  });

  it('P3.2 cube sizes match PLAN 4.5 (25 MB at 1k, 100 MB at 2k)', () => {
    expect(cubeBytes('1k')).toBe(6 * 1024 * 1024 * 4);
    expect(cubeBytes('2k')).toBe(6 * 2048 * 2048 * 4);
  });
});
