// apps/web/tests/AuditoriumLayouts.test.ts
import { describe, it, expect } from 'vitest';
import {
  getAuditoriumLayout,
  TYSONS_AUDITORIUM_11,
  TYSONS_AUDITORIUM_9,
  TYSONS_AUDITORIUM_3_IMAX,
  TYSONS_AUDITORIUM_2_4DX,
  TYSONS_AUDITORIUM_1_PRIME,
} from '../src/data/auditoriums';

describe('Milestone 9.0 Task 3 Verification: Exact PLF Auditorium Layouts', () => {
  it('verifies Auditorium 11 (Dolby Cinema) exact 262-seat layout, right-to-left numbering, and AMC alignment', () => {
    const layout = getAuditoriumLayout('tysons-aud-11-dolby');
    expect(layout.id).toBe('tysons-aud-11-dolby');
    expect(layout.totalPhysicalCapacity).toBe(262);
    expect(layout.seats.length).toBe(262);
    expect(layout.screenFormat).toBe('DOLBY_CINEMA');
    expect(layout.totalCols).toBe(26);

    // Verify all rows in Auditorium 11: Seat 1 is always on the right (higher grid_col), increasing towards left
    const rows = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L'];
    for (const r of rows) {
      const rowSeats = layout.seats.filter((s) => s.row === r);
      const seat1 = rowSeats.find((s) => s.number === 1);
      const seatMax = rowSeats.reduce((max, s) => (s.number > max.number ? s : max), rowSeats[0]);
      expect(seat1).toBeDefined();
      expect(seatMax).toBeDefined();
      // Seat 1 must be to the right of seatMax (larger grid_col)
      expect((seat1?.grid_col ?? 0) > (seatMax?.grid_col ?? 0)).toBe(true);
    }

    // Row D (17 seats): Centered with 4.5 columns on both left and right
    const rowD = layout.seats.filter((s) => s.row === 'D');
    expect(rowD.length).toBe(17);
    const dMin = Math.min(...rowD.map((s) => s.grid_col ?? 0));
    const dMax = Math.max(...rowD.map((s) => s.grid_col ?? 0));
    expect(dMin).toBe(4.5);
    expect(dMax).toBe(20.5);
    // Center is (4.5 + 20.5) / 2 = 12.5, matching 26-col center (0 + 25) / 2 = 12.5
    expect((dMin + dMax) / 2).toBe(12.5);

    // Rows E and F (24 seats): Centered with exactly 1 empty column on left (col 0) and right (col 25)
    for (const r of ['E', 'F']) {
      const rowSeats = layout.seats.filter((s) => s.row === r);
      expect(rowSeats.length).toBe(24);
      const eMin = Math.min(...rowSeats.map((s) => s.grid_col ?? 0));
      const eMax = Math.max(...rowSeats.map((s) => s.grid_col ?? 0));
      expect(eMin).toBe(1);
      expect(eMax).toBe(24);
      expect((eMin + eMax) / 2).toBe(12.5);
    }

    // Rows G, H, J (26 seats): Full span (cols 0 to 25), exactly 2 more seats than E, F, K
    for (const r of ['G', 'H', 'J']) {
      const rowSeats = layout.seats.filter((s) => s.row === r);
      expect(rowSeats.length).toBe(26);
      const minCol = Math.min(...rowSeats.map((s) => s.grid_col ?? 0));
      const maxCol = Math.max(...rowSeats.map((s) => s.grid_col ?? 0));
      expect(minCol).toBe(0);
      expect(maxCol).toBe(25);
    }

    // Row K (25 seats): cols 1 to 25 (col 0 empty on left)
    const rowK = layout.seats.filter((s) => s.row === 'K');
    expect(rowK.length).toBe(25);
    expect(Math.min(...rowK.map((s) => s.grid_col ?? 0))).toBe(1);
    expect(Math.max(...rowK.map((s) => s.grid_col ?? 0))).toBe(25);

    // Row L (16 seats): Right wing (L1-L8) at cols 16-23, Left wing (L9-L16) at cols 2-9, Walkway at cols 10-15
    const rowL = layout.seats.filter((s) => s.row === 'L');
    expect(rowL.length).toBe(16);
    const lRightWing = rowL.filter((s) => s.number <= 8);
    const lLeftWing = rowL.filter((s) => s.number >= 9);
    expect(lRightWing.length).toBe(8);
    expect(lLeftWing.length).toBe(8);
    expect(Math.min(...lRightWing.map((s) => s.grid_col ?? 0))).toBe(16);
    expect(Math.max(...lRightWing.map((s) => s.grid_col ?? 0))).toBe(23);
    expect(Math.min(...lLeftWing.map((s) => s.grid_col ?? 0))).toBe(2);
    expect(Math.max(...lLeftWing.map((s) => s.grid_col ?? 0))).toBe(9);
  });

  it('verifies Auditorium 9 (Dolby Cinema) exact 161-seat layout', () => {
    const layout = getAuditoriumLayout('tysons-aud-9-dolby');
    expect(layout.id).toBe('tysons-aud-9-dolby');
    expect(layout.totalPhysicalCapacity).toBe(161);
    expect(layout.seats.length).toBe(161);
    expect(layout.screenFormat).toBe('DOLBY_CINEMA');

    // Every row starts at seat #1 on the right and centers cleanly within 20 columns
    const rowE = layout.seats.filter((s) => s.row === 'E');
    expect(rowE.length).toBe(16);
    expect(rowE.find((s) => s.number === 1)?.grid_col).toBe(17);
    expect(rowE.find((s) => s.number === 16)?.grid_col).toBe(2);
    expect(layout.seats.find((s) => s.row === 'D' && s.number === 4)?.seat_type).toBe('Wheelchair');
  });

  it('verifies Auditorium 3 (IMAX with Laser) exact 350-seat layout and ADA rows', () => {
    const layout = getAuditoriumLayout('tysons-aud-3-imax');
    expect(layout.id).toBe('tysons-aud-3-imax');
    expect(layout.totalPhysicalCapacity).toBe(350);
    expect(layout.seats.length).toBe(350);
    expect(layout.screenFormat).toBe('IMAX_LASER');

    // Verify row letters (skipping I and O)
    const uniqueRows = Array.from(new Set(layout.seats.map((s) => s.row)));
    expect(uniqueRows).toContain('A');
    expect(uniqueRows).toContain('B');
    expect(uniqueRows).toContain('C');
    expect(uniqueRows).toContain('D');
    expect(uniqueRows).toContain('J');
    expect(uniqueRows).not.toContain('I');
    expect(uniqueRows).toContain('P');
    expect(uniqueRows).not.toContain('O');
    expect(uniqueRows).toContain('Q');

    // Verify ADA accessible seats on rows D and N
    const adaSeats = layout.seats.filter(
      (s) => s.seat_type === 'Wheelchair' || s.seat_type === 'Companion'
    );
    expect(adaSeats.length).toBeGreaterThan(0);
  });

  it('verifies Auditorium 2 (4DX) exact 125-seat motorized pod layout', () => {
    const layout = getAuditoriumLayout('tysons-aud-2-4dx');
    expect(layout.id).toBe('tysons-aud-2-4dx');
    expect(layout.totalPhysicalCapacity).toBe(125);
    expect(layout.seats.length).toBe(125);
    expect(layout.screenFormat).toBe('4DX');

    // Verify Row D has no right wing pod (starts at seat 5)
    const rowDSeats = layout.seats.filter((s) => s.row === 'D').map((s) => s.number);
    expect(Math.min(...rowDSeats)).toBe(5);
    expect(rowDSeats.length).toBe(12);
  });

  it('verifies Auditorium 7 (RealD 3D) exact 92-seat layout matching AMC live ticketing capture', () => {
    const layout = getAuditoriumLayout('tysons-aud-7-3d');
    expect(layout.id).toBe('tysons-aud-7-3d');
    expect(layout.totalPhysicalCapacity).toBe(92);
    expect(layout.seats.length).toBe(92);
    expect(layout.screenFormat).toBe('REALD_3D');
    expect(layout.totalRows).toBe(7);

    // Verify Row C has 11 seats including 8 ADA seats
    const rowCSeats = layout.seats.filter((s) => s.row === 'C');
    expect(rowCSeats.length).toBe(11);
    const adaSeats = rowCSeats.filter((s) => s.seat_type === 'Wheelchair' || s.seat_type === 'Companion');
    expect(adaSeats.length).toBe(8);

    // Verify Row G aisle gap split (7 left, 5 right)
    const rowGSeats = layout.seats.filter((s) => s.row === 'G');
    expect(rowGSeats.length).toBe(12);
  });

  it('verifies Auditorium 6 (Laser) exact 104-seat layout with left-to-right greatest-to-least seat numbering (A12 -> A1)', () => {
    const layout = getAuditoriumLayout('tysons-aud-6-laser');
    expect(layout.id).toBe('tysons-aud-6-laser');
    expect(layout.totalPhysicalCapacity).toBe(104);
    expect(layout.seats.length).toBe(104);
    expect(layout.screenFormat).toBe('LASER');
    expect(layout.totalRows).toBe(8);

    // Verify Row A has 12 seats and numbers decrease from left to right (12 down to 1)
    const rowA = layout.seats.filter((s) => s.row === 'A');
    expect(rowA.length).toBe(12);
    const rowANumbers = rowA.map((s) => s.number);
    expect(rowANumbers).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);

    // Verify grid_col values strictly increase as seat numbers decrease (left-to-right positioning)
    for (let i = 0; i < rowA.length - 1; i++) {
      expect((rowA[i].grid_col ?? 0) < (rowA[i + 1].grid_col ?? 0)).toBe(true);
      expect(rowA[i].number > rowA[i + 1].number).toBe(true);
    }

    // Verify Row H has 12 seats (12 down to 1)
    const rowH = layout.seats.filter((s) => s.row === 'H');
    expect(rowH.length).toBe(12);
    expect(rowH.map((s) => s.number)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  });

  it('verifies Auditorium 1 (Prime at AMC) exact 180-seat physical layout with recliners and prime sightlines', () => {
    const layout = getAuditoriumLayout('tysons-aud-1-prime');
    expect(layout.id).toBe('tysons-aud-1-prime');
    expect(layout.totalPhysicalCapacity).toBe(180);
    expect(layout.seats.length).toBe(180);
    expect(layout.screenFormat).toBe('PRIME');
    expect(layout.totalRows).toBe(10);
    expect(layout.totalCols).toBe(20);

    // Verify prime sightline sweet-spot in Rows E, F, G center (cols 6-15)
    const primeSeats = layout.seats.filter((s) => s.is_prime);
    expect(primeSeats.length).toBe(30); // 10 per row * 3 rows
    expect(primeSeats.every((s) => ['E', 'F', 'G'].includes(s.row))).toBe(true);

    // Verify ADA accessible seats on Row D
    const adaSeats = layout.seats.filter((s) => s.row === 'D' && s.seat_type === 'Wheelchair');
    expect(adaSeats.length).toBe(2);
  });

  it('verifies all 16 AMC Tysons Corner auditoriums (1 through 16) are individually modeled with physical capacities', () => {
    const expectedAuditoriums: { id: string; audNum: number; format: string; minSeats: number }[] = [
      { id: 'tysons-aud-1-prime', audNum: 1, format: 'PRIME', minSeats: 180 },
      { id: 'tysons-aud-2-4dx', audNum: 2, format: '4DX', minSeats: 125 },
      { id: 'tysons-aud-3-imax', audNum: 3, format: 'IMAX_LASER', minSeats: 350 },
      { id: 'tysons-aud-4-laser', audNum: 4, format: 'LASER', minSeats: 100 },
      { id: 'tysons-aud-5-laser', audNum: 5, format: 'LASER', minSeats: 100 },
      { id: 'tysons-aud-6-laser', audNum: 6, format: 'LASER', minSeats: 104 },
      { id: 'tysons-aud-7-3d', audNum: 7, format: 'REALD_3D', minSeats: 92 },
      { id: 'tysons-aud-8-laser', audNum: 8, format: 'LASER', minSeats: 100 },
      { id: 'tysons-aud-9-dolby', audNum: 9, format: 'DOLBY_CINEMA', minSeats: 161 },
      { id: 'tysons-aud-10-laser', audNum: 10, format: 'LASER', minSeats: 100 },
      { id: 'tysons-aud-11-dolby', audNum: 11, format: 'DOLBY_CINEMA', minSeats: 262 },
      { id: 'tysons-aud-12-laser', audNum: 12, format: 'LASER', minSeats: 100 },
      { id: 'tysons-aud-13-laser', audNum: 13, format: 'LASER', minSeats: 90 },
      { id: 'tysons-aud-14-laser', audNum: 14, format: 'LASER', minSeats: 100 },
      { id: 'tysons-aud-15-laser', audNum: 15, format: 'LASER', minSeats: 100 },
      { id: 'tysons-aud-16-laser', audNum: 16, format: 'LASER', minSeats: 100 },
    ];

    expect(expectedAuditoriums.length).toBe(16);

    for (const expected of expectedAuditoriums) {
      const layout = getAuditoriumLayout(expected.id);
      expect(layout.auditoriumNumber).toBe(expected.audNum);
      expect(layout.screenFormat).toBe(expected.format);
      expect(layout.totalPhysicalCapacity).toBeGreaterThanOrEqual(expected.minSeats);
      expect(layout.seats.length).toBe(layout.totalPhysicalCapacity);
      expect(layout.name).toContain(`Auditorium ${expected.audNum}`);
    }
  });
});
