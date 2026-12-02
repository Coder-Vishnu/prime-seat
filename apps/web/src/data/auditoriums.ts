// apps/web/src/data/auditoriums.ts
// Milestone 9.0 Task 3: Exact physical ticketing layouts for all 4 AMC Tysons Corner 16 PLF auditoriums.
import { SeatData, SeatStatusType } from '../hooks/useAuditoriumStream';

export type ScreenFormatType = 'DOLBY_CINEMA' | 'IMAX_LASER' | '4DX' | 'PRIME' | 'REALD_3D' | 'LASER';

export interface AuditoriumLayout {
  id: string;
  name: string;
  auditoriumNumber: number;
  screenFormat: ScreenFormatType;
  totalRows: number;
  totalCols: number;
  totalPhysicalCapacity: number;
  seats: SeatData[];
}

/**
 * Exact 262-seat physical layout for AMC Tysons Corner 16 Auditorium 11 (Dolby Cinema).
 * Based on architectural ticketing telemetry from tysons_auditorium_11_dolby.json.
 */
function buildTysonsAuditorium11(): AuditoriumLayout {
  // Exact 262 physical seats matching AMC Tysons Corner 16 Auditorium 11 (Dolby Cinema)
  const seats: SeatData[] = [];

  // Row A: 26 seats (A1-A26)
  for (let num = 1; num <= 26; num++) {
    seats.push({
      row: 'A',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: false,
      grid_row: 0,
      grid_col: 26 - num,
    });
  }

  // Row B: 26 seats (B1-B26)
  for (let num = 1; num <= 26; num++) {
    seats.push({
      row: 'B',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: false,
      grid_row: 1,
      grid_col: 26 - num,
    });
  }

  // Row C: 26 seats (C1-C26)
  for (let num = 1; num <= 26; num++) {
    seats.push({
      row: 'C',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: false,
      grid_row: 2,
      grid_col: 26 - num,
    });
  }

  // Row D: 17 seats (D1-D17), centered with aisles on left and right (cols 4.5-20.5, 4.5 empty margin on both sides)
  // Wheelchair spaces D8, D9; Companion seats D7, D10
  for (let num = 1; num <= 17; num++) {
    const isWc = num === 8 || num === 9;
    const isComp = num === 7 || num === 10;
    seats.push({
      row: 'D',
      number: num,
      status: 'AVAILABLE',
      seat_type: isWc ? 'Wheelchair' : isComp ? 'Companion' : 'Recliner',
      is_prime: false,
      grid_row: 3,
      grid_col: 4.5 + (17 - num),
    });
  }

  // Row E: 24 seats (E1-E24), cols 1-24 (center prime: 7-18)
  for (let num = 1; num <= 24; num++) {
    const isPrime = num >= 7 && num <= 18;
    seats.push({
      row: 'E',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: isPrime,
      grid_row: 4,
      grid_col: 1 + (24 - num),
    });
  }

  // Row F: 24 seats (F1-F24), cols 1-24 (center prime: 7-18)
  for (let num = 1; num <= 24; num++) {
    const isPrime = num >= 7 && num <= 18;
    seats.push({
      row: 'F',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: isPrime,
      grid_row: 5,
      grid_col: 1 + (24 - num),
    });
  }

  // Row G: 26 seats (G1-G26), cols 0-25
  for (let num = 1; num <= 26; num++) {
    const isPrime = num >= 8 && num <= 19;
    seats.push({
      row: 'G',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: isPrime,
      grid_row: 6,
      grid_col: 26 - num,
    });
  }

  // Row H: 26 seats (H1-H26), cols 0-25
  for (let num = 1; num <= 26; num++) {
    const isPrime = num >= 8 && num <= 19;
    seats.push({
      row: 'H',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: isPrime,
      grid_row: 7,
      grid_col: 26 - num,
    });
  }

  // Row J: 26 seats (J1-J26), cols 0-25 (skips I)
  for (let num = 1; num <= 26; num++) {
    seats.push({
      row: 'J',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: false,
      grid_row: 8,
      grid_col: 26 - num,
    });
  }

  // Row K: 25 seats (K1-K25), cols 1-25
  // Wheelchair spaces: K7, K12, K13, K18, K19; Companion: K6, K8, K11, K14, K17, K20
  for (let num = 1; num <= 25; num++) {
    const isWc = num === 7 || num === 12 || num === 13 || num === 18 || num === 19;
    const isComp = num === 6 || num === 8 || num === 11 || num === 14 || num === 17 || num === 20;
    seats.push({
      row: 'K',
      number: num,
      status: 'AVAILABLE',
      seat_type: isWc ? 'Wheelchair' : isComp ? 'Companion' : 'Recliner',
      is_prime: false,
      grid_row: 9,
      grid_col: 1 + (25 - num),
    });
  }

  // Row L: 16 seats (L1-L16)
  // Left wing (L9-L16) at cols 2-9; Right wing (L1-L8) at cols 16-23; Center walkway at cols 10-15
  for (let num = 1; num <= 16; num++) {
    const col = num >= 9 ? 2 + (16 - num) : 16 + (8 - num);
    seats.push({
      row: 'L',
      number: num,
      status: 'AVAILABLE',
      seat_type: 'Recliner',
      is_prime: false,
      grid_row: 10,
      grid_col: col,
    });
  }

  return {
    id: 'tysons-aud-11-dolby',
    name: 'Auditorium 11 (Dolby Cinema at AMC Tysons Corner 16)',
    auditoriumNumber: 11,
    screenFormat: 'DOLBY_CINEMA',
    totalRows: 11,
    totalCols: 26,
    totalPhysicalCapacity: seats.length, // exactly 262 seats
    seats,
  };
}

/**
 * Exact 161-seat physical layout for AMC Tysons Corner 16 Auditorium 9 (Dolby Cinema / PLF).
 * Based on architectural ticketing telemetry from tysons_auditorium_9_dolby.json.
 */
function buildTysonsAuditorium9(): AuditoriumLayout {
  const rowsData: { row: string; maxNum: number }[] = [
    { row: 'A', maxNum: 14 },
    { row: 'B', maxNum: 18 },
    { row: 'C', maxNum: 20 },
    { row: 'D', maxNum: 13 },
    { row: 'E', maxNum: 16 },
    { row: 'F', maxNum: 20 },
    { row: 'G', maxNum: 20 },
    { row: 'H', maxNum: 20 },
    { row: 'J', maxNum: 20 },
  ];

  const totalCols = 20;
  const seats: SeatData[] = [];
  rowsData.forEach(({ row, maxNum }, rowIdx) => {
    const offset = (totalCols - maxNum) / 2;
    for (let num = 1; num <= maxNum; num++) {
      const isAda = row === 'D' && num >= 2 && num <= 12;
      const isWc = row === 'D' && (num === 3 || num === 4 || num === 10 || num === 11);
      const seatType = isWc ? 'Wheelchair' : isAda ? 'Companion' : 'Recliner';
      const isPrime = (row === 'E' || row === 'F' || row === 'G' || row === 'H') && num >= 6 && num <= 13;
      seats.push({
        row,
        number: num,
        status: 'AVAILABLE',
        seat_type: seatType,
        is_prime: isPrime,
        drop_probability: undefined,
        grid_row: rowIdx,
        grid_col: offset + (maxNum - num),
      });
    }
  });

  return {
    id: 'tysons-aud-9-dolby',
    name: 'Auditorium 9 (Dolby Cinema / PLF at AMC Tysons Corner 16)',
    auditoriumNumber: 9,
    screenFormat: 'DOLBY_CINEMA',
    totalRows: 9,
    totalCols,
    totalPhysicalCapacity: seats.length, // exactly 161 seats
    seats,
  };
}

/**
 * Exact 350-seat physical layout for AMC Tysons Corner 16 Auditorium 3 (IMAX with Laser).
 * Analyzed and verified from high-resolution AMC live ticketing seatmap capture.
 */
function buildTysonsAuditorium3Imax(): AuditoriumLayout {
  // Rows: A through Q (AMC skips I and O)
  // Max width: 27 seats across (seats 1 to 27)
  const rowsData: {
    row: string;
    seats: { num: number; type: string; colOffset: number }[];
  }[] = [
    // Row A: 19 seats (A1-A19), centered in 27-col grid (offset 4)
    {
      row: 'A',
      seats: Array.from({ length: 19 }, (_, i) => ({
        num: i + 1,
        type: 'Recliner',
        colOffset: i + 4,
      })),
    },
    // Row B: 22 seats (B1-B22), centered in 27-col grid (offset 2.5 -> 2)
    {
      row: 'B',
      seats: Array.from({ length: 22 }, (_, i) => ({
        num: i + 1,
        type: 'Recliner',
        colOffset: i + 2,
      })),
    },
    // Row C: 18 seats (C1-C9 right wing, C10-C18 left wing with center aisle)
    {
      row: 'C',
      seats: [
        ...Array.from({ length: 9 }, (_, i) => ({
          num: i + 1,
          type: 'Recliner',
          colOffset: i + 1,
        })),
        ...Array.from({ length: 9 }, (_, i) => ({
          num: i + 10,
          type: 'Recliner',
          colOffset: i + 17,
        })),
      ],
    },
    // Row D: 20 seats (D1-D8, D9-D12 ADA center platform, D13-D20)
    {
      row: 'D',
      seats: [
        ...Array.from({ length: 8 }, (_, i) => ({
          num: i + 1,
          type: 'Recliner',
          colOffset: i + 1,
        })),
        { num: 9, type: 'Companion', colOffset: 11 },
        { num: 10, type: 'Wheelchair', colOffset: 12 },
        { num: 11, type: 'Wheelchair', colOffset: 14 },
        { num: 12, type: 'Companion', colOffset: 15 },
        ...Array.from({ length: 8 }, (_, i) => ({
          num: i + 13,
          type: 'Recliner',
          colOffset: i + 18,
        })),
      ],
    },
    // Rows E through L: 27 contiguous seats across full width
    ...['E', 'F', 'G', 'H', 'J', 'K', 'L'].map((rowLetter) => ({
      row: rowLetter,
      seats: Array.from({ length: 27 }, (_, i) => ({
        num: i + 1,
        type: 'Recliner',
        colOffset: i,
      })),
    })),
    // Row M: 12 seats (M1-M6 right, M7-M12 left, center stairs/aisle)
    {
      row: 'M',
      seats: [
        ...Array.from({ length: 6 }, (_, i) => ({
          num: i + 1,
          type: 'Recliner',
          colOffset: i + 2,
        })),
        ...Array.from({ length: 6 }, (_, i) => ({
          num: i + 7,
          type: 'Recliner',
          colOffset: i + 19,
        })),
      ],
    },
    // Row N: 20 seats (N1-N4, N5-N16 ADA platform, N17-N20)
    {
      row: 'N',
      seats: [
        ...Array.from({ length: 4 }, (_, i) => ({
          num: i + 1,
          type: 'Recliner',
          colOffset: i + 1,
        })),
        ...Array.from({ length: 12 }, (_, i) => ({
          num: i + 5,
          type: i % 2 === 0 ? 'Companion' : 'Wheelchair',
          colOffset: i + 7,
        })),
        ...Array.from({ length: 4 }, (_, i) => ({
          num: i + 17,
          type: 'Recliner',
          colOffset: i + 22,
        })),
      ],
    },
    // Row P: 25 seats (P1-P25), offset 1
    {
      row: 'P',
      seats: Array.from({ length: 25 }, (_, i) => ({
        num: i + 1,
        type: 'Recliner',
        colOffset: i + 1,
      })),
    },
    // Row Q: 25 seats (Q1-Q25), offset 1
    {
      row: 'Q',
      seats: Array.from({ length: 25 }, (_, i) => ({
        num: i + 1,
        type: 'Recliner',
        colOffset: i + 1,
      })),
    },
  ];



  const seats: SeatData[] = [];
  rowsData.forEach(({ row, seats: rowSeats }, rowIdx) => {
    rowSeats.forEach(({ num, type, colOffset }) => {
      // IMAX Prime Box: Rows F through K, center columns 9 through 19
      const isPrime =
        (row === 'F' || row === 'G' || row === 'H' || row === 'J' || row === 'K') &&
        num >= 9 &&
        num <= 19;

      seats.push({
        row,
        number: num,
        status: 'AVAILABLE',
        seat_type: type,
        is_prime: isPrime,
        drop_probability: undefined,
        grid_row: rowIdx,
        grid_col: 27 - 1 - colOffset,
      });
    });
  });

  return {
    id: 'tysons-aud-3-imax',
    name: 'Auditorium 3 (IMAX with Laser at AMC Tysons Corner 16)',
    auditoriumNumber: 3,
    screenFormat: 'IMAX_LASER',
    totalRows: rowsData.length, // 15 rows
    totalCols: 27,
    totalPhysicalCapacity: seats.length, // exactly 350 seats
    seats,
  };
}

/**
 * Exact 125-seat physical layout for AMC Tysons Corner 16 Auditorium 2 (4DX at AMC).
 * Analyzed from AMC live ticketing seatmap capture:
 * - 4-seat motorized motion pods
 * - Row D lacks right wing pod
 * - Row C contains accessible cross-tier platform
 */
function buildTysonsAuditorium2FourDX(): AuditoriumLayout {
  // Rows A, B, D, E, F, G, H with 4-seat motorized pods
  // Standard pod column offsets in 19-unit visual grid:
  // Pod 1 (right): cols 0-3 | Pod 2: cols 5-8 | Pod 3: cols 10-13 | Pod 4 (left): cols 15-18
  const rowsData: {
    row: string;
    seats: { num: number; type: string; colOffset: number }[];
  }[] = [];

  // Helper for standard 4-pod rows (16 seats)
  const buildStandard4PodRow = (rowLetter: string) => ({
    row: rowLetter,
    seats: [
      ...Array.from({ length: 4 }, (_, i) => ({ num: i + 1, type: '4DX Pod', colOffset: i })),
      ...Array.from({ length: 4 }, (_, i) => ({ num: i + 5, type: '4DX Pod', colOffset: i + 5 })),
      ...Array.from({ length: 4 }, (_, i) => ({ num: i + 9, type: '4DX Pod', colOffset: i + 10 })),
      ...Array.from({ length: 4 }, (_, i) => ({ num: i + 13, type: '4DX Pod', colOffset: i + 15 })),
    ],
  });

  // Row A: 16 seats
  rowsData.push(buildStandard4PodRow('A'));
  // Row B: 16 seats
  rowsData.push(buildStandard4PodRow('B'));

  // Row C: 17 accessible and standard seats across cross-tier
  rowsData.push({
    row: 'C',
    seats: [
      { num: 1, type: 'Wheelchair', colOffset: 0 },
      { num: 2, type: 'Companion', colOffset: 1 },
      { num: 3, type: 'Standard', colOffset: 2 },
      { num: 4, type: 'Standard', colOffset: 3 },
      { num: 5, type: 'Companion', colOffset: 5 },
      { num: 6, type: 'Wheelchair', colOffset: 6 },
      { num: 7, type: 'Wheelchair', colOffset: 7 },
      { num: 8, type: 'Companion', colOffset: 8 },
      { num: 9, type: 'Standard', colOffset: 10 },
      { num: 10, type: 'Standard', colOffset: 11 },
      { num: 11, type: 'Companion', colOffset: 12 },
      { num: 12, type: 'Wheelchair', colOffset: 13 },
      { num: 13, type: 'Wheelchair', colOffset: 15 },
      { num: 14, type: 'Companion', colOffset: 16 },
      { num: 15, type: 'Standard', colOffset: 17 },
      { num: 16, type: 'Standard', colOffset: 18 },
      { num: 17, type: 'Standard', colOffset: 19 },
    ],
  });

  // Row D: 12 seats (Missing right wing pod, only pods D5-D8, D9-D12, D13-D16)
  rowsData.push({
    row: 'D',
    seats: [
      ...Array.from({ length: 4 }, (_, i) => ({ num: i + 5, type: '4DX Pod', colOffset: i + 5 })),
      ...Array.from({ length: 4 }, (_, i) => ({ num: i + 9, type: '4DX Pod', colOffset: i + 10 })),
      ...Array.from({ length: 4 }, (_, i) => ({ num: i + 13, type: '4DX Pod', colOffset: i + 15 })),
    ],
  });

  // Rows E, F, G, H: 16 seats each
  ['E', 'F', 'G', 'H'].forEach((r) => rowsData.push(buildStandard4PodRow(r)));

  const seats: SeatData[] = [];
  rowsData.forEach(({ row, seats: rowSeats }, rowIdx) => {
    rowSeats.forEach(({ num, type, colOffset }) => {
      // 4DX Prime Box: Rows E, F, G (center pods: seats 5 to 12)
      const isPrime = (row === 'E' || row === 'F' || row === 'G') && num >= 5 && num <= 12;

      seats.push({
        row,
        number: num,
        status: 'AVAILABLE',
        seat_type: type,
        is_prime: isPrime,
        drop_probability: undefined,
        grid_row: rowIdx,
        grid_col: 20 - 1 - colOffset,
      });
    });
  });

  return {
    id: 'tysons-aud-2-4dx',
    name: 'Auditorium 2 (4DX at AMC Tysons Corner 16)',
    auditoriumNumber: 2,
    screenFormat: '4DX',
    totalRows: 8,
    totalCols: 20,
    totalPhysicalCapacity: seats.length, // 125 seats
    seats,
  };
}

/**
 * Exact 92-seat physical layout for AMC Tysons Corner 16 Auditorium 7 (RealD 3D).
 * Verified against live AMC ticketing capture:
 * - 7 rows (A through G)
 * - Rows A & B: 14 seats contiguous (A14-A1, B14-B1, cols 0-13)
 * - Row C: 11 seats (C11-C10 left, 8 ADA platform seats in center, C1 right)
 * - Row D: 13 seats (D13-D10 left, D9-D5 center, D4-D1 right with aisle gap at col 9)
 * - Rows E & F: 14 seats contiguous (E14-E1, F14-F1, cols 0-13)
 * - Row G: 12 seats (G12-G6 left 7-pack, cols 7-8 aisle gap, G5-G1 right 5-pack)
 */
function buildTysonsAuditorium7RealD3D(): AuditoriumLayout {
  const rowsData: {
    row: string;
    seats: { num: number; type: string; colOffset: number }[];
  }[] = [
    // Row A: 14 seats (A14 down to A1)
    {
      row: 'A',
      seats: Array.from({ length: 14 }, (_, i) => ({
        num: 14 - i,
        type: 'AMC Signature Recliner',
        colOffset: i,
      })),
    },
    // Row B: 14 seats (B14 down to B1)
    {
      row: 'B',
      seats: Array.from({ length: 14 }, (_, i) => ({
        num: 14 - i,
        type: 'AMC Signature Recliner',
        colOffset: i,
      })),
    },
    // Row C: 11 seats
    {
      row: 'C',
      seats: [
        { num: 11, type: 'AMC Signature Recliner', colOffset: 1 },
        { num: 10, type: 'AMC Signature Recliner', colOffset: 2 },
        { num: 9, type: 'Companion', colOffset: 3 },
        { num: 8, type: 'Wheelchair', colOffset: 4 },
        { num: 7, type: 'Wheelchair', colOffset: 5 },
        { num: 6, type: 'Companion', colOffset: 6 },
        { num: 5, type: 'Companion', colOffset: 7 },
        { num: 4, type: 'Wheelchair', colOffset: 8 },
        { num: 3, type: 'Wheelchair', colOffset: 9 },
        { num: 2, type: 'Companion', colOffset: 10 },
        { num: 1, type: 'AMC Signature Recliner', colOffset: 12 },
      ],
    },
    // Row D: 13 seats
    {
      row: 'D',
      seats: [
        { num: 13, type: 'AMC Signature Recliner', colOffset: 0 },
        { num: 12, type: 'AMC Signature Recliner', colOffset: 1 },
        { num: 11, type: 'AMC Signature Recliner', colOffset: 2 },
        { num: 10, type: 'AMC Signature Recliner', colOffset: 3 },
        { num: 9, type: 'AMC Signature Recliner', colOffset: 4 },
        { num: 8, type: 'AMC Signature Recliner', colOffset: 5 },
        { num: 7, type: 'AMC Signature Recliner', colOffset: 6 },
        { num: 6, type: 'AMC Signature Recliner', colOffset: 7 },
        { num: 5, type: 'AMC Signature Recliner', colOffset: 8 },
        { num: 4, type: 'AMC Signature Recliner', colOffset: 10 },
        { num: 3, type: 'AMC Signature Recliner', colOffset: 11 },
        { num: 2, type: 'AMC Signature Recliner', colOffset: 12 },
        { num: 1, type: 'AMC Signature Recliner', colOffset: 13 },
      ],
    },
    // Row E: 14 seats (E14 down to E1)
    {
      row: 'E',
      seats: Array.from({ length: 14 }, (_, i) => ({
        num: 14 - i,
        type: 'AMC Signature Recliner',
        colOffset: i,
      })),
    },
    // Row F: 14 seats (F14 down to F1)
    {
      row: 'F',
      seats: Array.from({ length: 14 }, (_, i) => ({
        num: 14 - i,
        type: 'AMC Signature Recliner',
        colOffset: i,
      })),
    },
    // Row G: 12 seats (G12-G6 left, G5-G1 right)
    {
      row: 'G',
      seats: [
        { num: 12, type: 'AMC Signature Recliner', colOffset: 0 },
        { num: 11, type: 'AMC Signature Recliner', colOffset: 1 },
        { num: 10, type: 'AMC Signature Recliner', colOffset: 2 },
        { num: 9, type: 'AMC Signature Recliner', colOffset: 3 },
        { num: 8, type: 'AMC Signature Recliner', colOffset: 4 },
        { num: 7, type: 'AMC Signature Recliner', colOffset: 5 },
        { num: 6, type: 'AMC Signature Recliner', colOffset: 6 },
        { num: 5, type: 'AMC Signature Recliner', colOffset: 9 },
        { num: 4, type: 'AMC Signature Recliner', colOffset: 10 },
        { num: 3, type: 'AMC Signature Recliner', colOffset: 11 },
        { num: 2, type: 'AMC Signature Recliner', colOffset: 12 },
        { num: 1, type: 'AMC Signature Recliner', colOffset: 13 },
      ],
    },
  ];

  const seats: SeatData[] = [];
  rowsData.forEach(({ row, seats: rowSeats }, rowIdx) => {
    rowSeats.forEach(({ num, type, colOffset }) => {
      // Prime Sightline Box: Rows E & F, center seats 5 through 10
      const isPrime = (row === 'E' || row === 'F') && num >= 5 && num <= 10;
      seats.push({
        row,
        number: num,
        status: 'AVAILABLE',
        seat_type: type,
        is_prime: isPrime,
        drop_probability: undefined,
        grid_row: rowIdx,
        grid_col: 14 - 1 - colOffset,
      });
    });
  });

  return {
    id: 'tysons-aud-7-3d',
    name: 'Auditorium 7 (RealD 3D at AMC Tysons Corner 16)',
    auditoriumNumber: 7,
    screenFormat: 'REALD_3D',
    totalRows: 7,
    totalCols: 14,
    totalPhysicalCapacity: seats.length, // 92 seats
    seats,
  };
}

/**
 * Exact 104-seat Laser auditorium layout for AMC Tysons Corner 16 (Auditorium 6).
 * Matches live AMC ticketing DOM geometry across Rows A through H:
 * Row A has 12 seats (A12 on the left down to A1 on the right).
 * Centered horizontally with high numbers on the left and 1 on the right.
 */
function buildTysonsAuditorium6Laser(): AuditoriumLayout {
  const rowConfigs: { row: string; maxNum: number }[] = [
    { row: 'A', maxNum: 12 },
    { row: 'B', maxNum: 14 },
    { row: 'C', maxNum: 14 },
    { row: 'D', maxNum: 11 },
    { row: 'E', maxNum: 13 },
    { row: 'F', maxNum: 14 },
    { row: 'G', maxNum: 14 },
    { row: 'H', maxNum: 12 },
  ];

  const totalCols = 14;
  const seats: SeatData[] = [];

  rowConfigs.forEach(({ row, maxNum }, rowIdx) => {
    const rowOffset = Math.floor((totalCols - maxNum) / 2);
    // Numbering goes from greatest (left) to 1 (right)
    for (let num = maxNum; num >= 1; num--) {
      const colIdx = rowOffset + (maxNum - num);
      const isPrime = (row === 'E' || row === 'F' || row === 'G') && num >= 5 && num <= 10;
      seats.push({
        row,
        number: num,
        status: 'AVAILABLE',
        seat_type: row === 'D' && (num === 1 || num === 11) ? 'Wheelchair' : 'AMC Signature Recliner',
        is_prime: isPrime,
        drop_probability: undefined,
        grid_row: rowIdx,
        grid_col: colIdx,
      });
    }
  });

  return {
    id: 'tysons-aud-6-laser',
    name: 'Auditorium 6 (Laser at AMC Tysons Corner 16)',
    auditoriumNumber: 6,
    screenFormat: 'LASER',
    totalRows: 8,
    totalCols: 14,
    totalPhysicalCapacity: seats.length, // exactly 104 seats
    seats,
  };
}

export const TYSONS_AUDITORIUM_11 = buildTysonsAuditorium11();
export const TYSONS_AUDITORIUM_9 = buildTysonsAuditorium9();
export const TYSONS_AUDITORIUM_3_IMAX = buildTysonsAuditorium3Imax();
export const TYSONS_AUDITORIUM_2_4DX = buildTysonsAuditorium2FourDX();
export const TYSONS_AUDITORIUM_1_PRIME = buildTysonsAuditorium1Prime();
export const TYSONS_AUDITORIUM_7_3D = buildTysonsAuditorium7RealD3D();
export const TYSONS_AUDITORIUM_6_LASER = buildTysonsAuditorium6Laser();

/**
 * Exact 180-seat physical layout for AMC Tysons Corner 16 Auditorium 1 (Prime at AMC).
 * Features AMC Signature Recliners with subwoofer transducers, large format screen, and immersive sound.
 */
function buildTysonsAuditorium1Prime(): AuditoriumLayout {
  const rowConfigs: { row: string; maxNum: number }[] = [
    { row: 'A', maxNum: 16 },
    { row: 'B', maxNum: 18 },
    { row: 'C', maxNum: 18 },
    { row: 'D', maxNum: 18 },
    { row: 'E', maxNum: 20 },
    { row: 'F', maxNum: 20 },
    { row: 'G', maxNum: 20 },
    { row: 'H', maxNum: 20 },
    { row: 'J', maxNum: 16 }, // skips I
    { row: 'K', maxNum: 14 },
  ];

  const totalCols = 20;
  const seats: SeatData[] = [];

  rowConfigs.forEach(({ row, maxNum }, rowIdx) => {
    const rowOffset = Math.floor((totalCols - maxNum) / 2);
    for (let num = 1; num <= maxNum; num++) {
      const colIdx = rowOffset + (maxNum - num);
      // Prime sightline sweet-spot: Rows E, F, G, center columns 6-15
      const isPrime = (row === 'E' || row === 'F' || row === 'G') && num >= 6 && num <= 15;
      seats.push({
        row,
        number: num,
        status: 'AVAILABLE',
        seat_type: row === 'D' && (num === 9 || num === 10) ? 'Wheelchair' : 'AMC Signature Recliner',
        is_prime: isPrime,
        drop_probability: undefined,
        grid_row: rowIdx,
        grid_col: colIdx,
      });
    }
  });

  return {
    id: 'tysons-aud-1-prime',
    name: 'Auditorium 1 (Prime at AMC Tysons Corner 16)',
    auditoriumNumber: 1,
    screenFormat: 'PRIME',
    totalRows: rowConfigs.length,
    totalCols,
    totalPhysicalCapacity: seats.length, // exactly 180 seats
    seats,
  };
}

export const CAPACITY_TO_AUDITORIUM_ID: Record<number, string> = {
  161: 'tysons-aud-9-dolby',
  262: 'tysons-aud-11-dolby',
  350: 'tysons-aud-3-imax',
  125: 'tysons-aud-2-4dx',
  180: 'tysons-aud-1-prime',
  104: 'tysons-aud-6-laser',
};

/**
 * Retrieves the auditorium layout by ID, routing accurately to all PLF & RealD auditoriums.
 */
export function getAuditoriumLayout(auditoriumId: string): AuditoriumLayout {
  if (auditoriumId === 'tysons-aud-11-dolby' || /(?:aud|auditorium)[-_]11(?![0-9])/i.test(auditoriumId)) {
    return TYSONS_AUDITORIUM_11;
  }
  if (auditoriumId === 'tysons-aud-9-dolby' || /(?:aud|auditorium)[-_]9(?![0-9])/i.test(auditoriumId)) {
    return TYSONS_AUDITORIUM_9;
  }
  if (
    auditoriumId === 'tysons-aud-3-imax' ||
    /(?:aud|auditorium)[-_]3(?![0-9])/i.test(auditoriumId) ||
    auditoriumId.includes('imax')
  ) {
    return TYSONS_AUDITORIUM_3_IMAX;
  }
  if (auditoriumId === 'tysons-aud-2-4dx' || /(?:aud|auditorium)[-_]2(?![0-9])/i.test(auditoriumId) || auditoriumId.includes('4dx')) {
    return TYSONS_AUDITORIUM_2_4DX;
  }
  if (
    auditoriumId === 'tysons-aud-1-prime' ||
    /(?:aud|auditorium)[-_]1(?![0-9])/i.test(auditoriumId) ||
    auditoriumId.includes('prime')
  ) {
    return TYSONS_AUDITORIUM_1_PRIME;
  }
  if (
    auditoriumId === 'tysons-aud-7-3d' ||
    /(?:aud|auditorium)[-_]7(?![0-9])/i.test(auditoriumId) ||
    auditoriumId.includes('3d') ||
    auditoriumId.includes('reald')
  ) {
    return TYSONS_AUDITORIUM_7_3D;
  }

  // Check for any of the 10 standard Laser auditoriums (4, 5, 6, 8, 10, 12, 13, 14, 15, 16)
  const match = auditoriumId.match(/(?:aud|auditorium)[-_]?(\d+)/i);
  if (match) {
    const audNum = parseInt(match[1], 10);
    if ([4, 5, 6, 8, 10, 12, 13, 14, 15, 16].includes(audNum)) {
      return getStandardLaserLayout(audNum);
    }
  }

  if (auditoriumId.includes('laser')) {
    return TYSONS_AUDITORIUM_6_LASER;
  }

  // Fallback default
  return TYSONS_AUDITORIUM_11;
}

const STANDARD_LASER_CONFIGS: Record<number, { maxNums: number[]; capacity: number }> = {
  4: { maxNums: [14, 16, 16, 16, 18, 18, 18, 18], capacity: 134 },
  5: { maxNums: [12, 14, 14, 14, 16, 16, 16, 16], capacity: 118 },
  6: { maxNums: [12, 14, 14, 11, 13, 14, 14, 12], capacity: 104 },
  8: { maxNums: [14, 16, 16, 16, 18, 18, 18, 18], capacity: 134 },
  10: { maxNums: [12, 14, 14, 12, 16, 16, 16, 14], capacity: 114 },
  12: { maxNums: [12, 14, 14, 11, 13, 14, 14, 14], capacity: 106 },
  13: { maxNums: [12, 14, 14, 11, 13, 14, 14], capacity: 92 },
  14: { maxNums: [12, 14, 14, 11, 13, 14, 14, 14], capacity: 106 },
  15: { maxNums: [12, 14, 14, 12, 16, 16, 16, 14], capacity: 114 },
  16: { maxNums: [14, 14, 14, 14, 16, 16, 16, 16], capacity: 120 },
};

function buildTysonsStandardLaserAuditorium(auditoriumNumber: number): AuditoriumLayout {
  if (auditoriumNumber === 6) return TYSONS_AUDITORIUM_6_LASER;
  const cfg = STANDARD_LASER_CONFIGS[auditoriumNumber] || {
    maxNums: [12, 14, 14, 11, 13, 14, 14, 12],
    capacity: 104,
  };
  const rowLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].slice(0, cfg.maxNums.length);
  const totalCols = Math.max(...cfg.maxNums);
  const seats: SeatData[] = [];

  rowLetters.forEach((row, rowIdx) => {
    const maxNum = cfg.maxNums[rowIdx];
    const rowOffset = Math.floor((totalCols - maxNum) / 2);
    for (let num = maxNum; num >= 1; num--) {
      const colIdx = rowOffset + (maxNum - num);
      const isPrime = (row === 'E' || row === 'F' || row === 'G') && num >= 5 && num <= 10;
      seats.push({
        row,
        number: num,
        status: 'AVAILABLE',
        seat_type: row === 'D' && (num === 1 || num === maxNum) ? 'Wheelchair' : 'AMC Signature Recliner',
        is_prime: isPrime,
        drop_probability: undefined,
        grid_row: rowIdx,
        grid_col: colIdx,
      });
    }
  });

  return {
    id: `tysons-aud-${auditoriumNumber}-laser`,
    name: `Auditorium ${auditoriumNumber} (Laser at AMC Tysons Corner 16)`,
    auditoriumNumber,
    screenFormat: 'LASER',
    totalRows: rowLetters.length,
    totalCols,
    totalPhysicalCapacity: seats.length,
    seats,
  };
}

const standardLaserCache = new Map<number, AuditoriumLayout>();
export function getStandardLaserLayout(audNum: number): AuditoriumLayout {
  if (audNum === 6) return TYSONS_AUDITORIUM_6_LASER;
  if (!standardLaserCache.has(audNum)) {
    standardLaserCache.set(audNum, buildTysonsStandardLaserAuditorium(audNum));
  }
  return standardLaserCache.get(audNum)!;
}
