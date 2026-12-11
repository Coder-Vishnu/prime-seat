// apps/web/tests/NtfyConsecutiveGroups.test.ts
import { describe, it, expect } from 'vitest';
import {
  buildNtfyAlertPayload,
  findAdjacentSeatRuns,
  findConsecutiveSeatGroups,
  normalizeAlertMode,
  normalizeMinGroupSize,
  LayoutSeatHint,
} from '../src/lib/ntfy';

describe('Consecutive-Run Matching Engine & Alert Contracts', () => {
  it('normalizes alertMode and minGroupSize with safe defaults', () => {
    expect(normalizeAlertMode(undefined)).toBe('ANY_SEAT');
    expect(normalizeAlertMode('ANY_SEAT')).toBe('ANY_SEAT');
    expect(normalizeAlertMode('CONSECUTIVE_GROUP')).toBe('CONSECUTIVE_GROUP');
    expect(normalizeAlertMode('consecutive_group')).toBe('CONSECUTIVE_GROUP');

    expect(normalizeMinGroupSize(undefined)).toBe(2);
    expect(normalizeMinGroupSize(1)).toBe(2);
    expect(normalizeMinGroupSize(3)).toBe(3);
    expect(normalizeMinGroupSize(6)).toBe(6);
    expect(normalizeMinGroupSize(25)).toBe(20);
  });

  it('filters consecutive runs by minGroupSize (2, 3, 4, 6+)', () => {
    const open = ['E5', 'E8', 'E9', 'F10', 'F11', 'F12', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6'];

    expect(findConsecutiveSeatGroups(open, 2)).toEqual([
      ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'],
      ['F10', 'F11', 'F12'],
      ['E8', 'E9'],
    ]);
    expect(findConsecutiveSeatGroups(open, 3)).toEqual([
      ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'],
      ['F10', 'F11', 'F12'],
    ]);
    expect(findConsecutiveSeatGroups(open, 4)).toEqual([
      ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'],
    ]);
    expect(findConsecutiveSeatGroups(open, 6)).toEqual([
      ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'],
    ]);
    expect(findConsecutiveSeatGroups(['E5', 'E7', 'F1'], 2)).toEqual([]);
  });

  it('respects physical aisle gaps via grid_col and DOM x coordinates', () => {
    const layoutWithAisleGrid: LayoutSeatHint[] = [
      // Row L: L7..L8 on right wing (cols 17, 16), aisle gap, L9..L10 on left wing (cols 9, 8)
      { row: 'L', number: 7, grid_col: 17 },
      { row: 'L', number: 8, grid_col: 16 },
      { row: 'L', number: 9, grid_col: 9 },
      { row: 'L', number: 10, grid_col: 8 },
    ];

    // L8 & L9 span the aisle -> NOT consecutive
    expect(findAdjacentSeatRuns(['L8', 'L9'], layoutWithAisleGrid)).toEqual([]);
    expect(findConsecutiveSeatGroups(['L8', 'L9'], 2, layoutWithAisleGrid)).toEqual([]);

    // L7+L8 and L9+L10 are valid pairs, never bridged into a 4-seat run
    expect(findConsecutiveSeatGroups(['L7', 'L8', 'L9', 'L10'], 2, layoutWithAisleGrid)).toEqual([
      ['L7', 'L8'],
      ['L9', 'L10'],
    ]);
    expect(findConsecutiveSeatGroups(['L7', 'L8', 'L9', 'L10'], 3, layoutWithAisleGrid)).toEqual([]);

    // DOM pixel x coordinates with 34px spacing and 220px center aisle
    const layoutWithX: LayoutSeatHint[] = [
      { row: 'C', number: 8, x: 462 },
      { row: 'C', number: 9, x: 428 },
      { row: 'C', number: 10, x: 208 },
      { row: 'C', number: 11, x: 174 },
    ];
    expect(findConsecutiveSeatGroups(['C9', 'C10'], 2, layoutWithX)).toEqual([]);
    expect(findConsecutiveSeatGroups(['C8', 'C9', 'C10', 'C11'], 2, layoutWithX)).toEqual([
      ['C8', 'C9'],
      ['C10', 'C11'],
    ]);
  });

  it('formats CONSECUTIVE_GROUP payloads clearly while leaving default ANY_SEAT untouched', () => {
    const defaultPayload = buildNtfyAlertPayload({
      topic: 'prime-seat-alerts',
      showtimeId: '145280219',
      movieTitle: 'Avengers: Doomsday',
      seatKeys: ['F10', 'F11'],
    });
    expect(defaultPayload.title).toContain('PAIR (2 together) open: F10-F11');
    expect(defaultPayload.message).not.toContain('Consecutive Rule:');

    const consecutivePayload = buildNtfyAlertPayload({
      topic: 'prime-seat-alerts',
      showtimeId: '145280219',
      movieTitle: 'Avengers: Doomsday',
      seatKeys: ['F9', 'F10', 'F11'],
      alertMode: 'CONSECUTIVE_GROUP',
      minGroupSize: 3,
    });
    expect(consecutivePayload.title).toContain('CONSECUTIVE 3+ MATCH');
    expect(consecutivePayload.title).toContain('F9-F11');
    expect(consecutivePayload.message).toContain('Consecutive Rule: 3+ seats side-by-side');
  });
});
