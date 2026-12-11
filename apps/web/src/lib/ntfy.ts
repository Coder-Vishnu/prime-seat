// apps/web/src/lib/ntfy.ts

export type AlertMode = 'ANY_SEAT' | 'CONSECUTIVE_GROUP';

export interface LayoutSeatHint {
  row: string;
  number: number;
  grid_col?: number;
  x?: number;
}

export interface NtfySeatGroupDetails {
  topic: string;
  showtimeId: string;
  movieTitle: string;
  showDate?: string;
  showTime?: string;
  theatreName?: string;
  auditoriumName?: string;
  seatKeys: string[];
  checkoutUrl?: string;
  alertMode?: AlertMode;
  minGroupSize?: number;
  layoutSeats?: LayoutSeatHint[];
}

const SEAT_KEY_RE = /^([A-Za-z]+)-?(\d+)$/;

export function normalizeAlertMode(mode?: string | null): AlertMode {
  return String(mode || '').trim().toUpperCase() === 'CONSECUTIVE_GROUP'
    ? 'CONSECUTIVE_GROUP'
    : 'ANY_SEAT';
}

export function normalizeMinGroupSize(size?: number | null): number {
  const num = Number(size);
  if (!Number.isFinite(num) || num < 2) return 2;
  return Math.min(20, Math.floor(num));
}

export function formatShowtimeDateLabel(rawDate?: string): string {
  const val = (rawDate || '').trim();
  if (!val) return 'Date TBD';
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(val);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), 12, 0, 0));
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      });
    }
  }
  return val;
}

export function sortNormalizedSeatKeys(seatKeys: string[]): string[] {
  const seen = new Set<string>();
  const normalized: Array<{ key: string; row: string; num: number }> = [];
  for (const raw of seatKeys) {
    const clean = String(raw || '').replace(/-/g, '').trim().toUpperCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    const m = SEAT_KEY_RE.exec(clean);
    normalized.push({
      key: clean,
      row: m ? m[1] : clean,
      num: m ? Number(m[2]) : 9999,
    });
  }
  normalized.sort((a, b) => (a.row !== b.row ? a.row.localeCompare(b.row) : a.num - b.num));
  return normalized.map((s) => s.key);
}

function computeTypicalSeatDx(rowSeatsMap: Map<string, LayoutSeatHint[]>): number {
  const gaps: number[] = [];
  for (const rowSeats of rowSeatsMap.values()) {
    for (let i = 0; i < rowSeats.length - 1; i++) {
      const a = rowSeats[i];
      const b = rowSeats[i + 1];
      if (Math.abs(b.number - a.number) !== 1) continue;
      if (typeof a.x === 'number' && typeof b.x === 'number' && Number.isFinite(a.x) && Number.isFinite(b.x)) {
        const dx = Math.abs(b.x - a.x);
        if (dx > 0) gaps.push(dx);
      }
    }
  }
  if (gaps.length === 0) return 0;
  gaps.sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

export function findAdjacentSeatRuns(
  seatKeys: string[],
  layoutSeats?: LayoutSeatHint[]
): string[][] {
  const sorted = sortNormalizedSeatKeys(seatKeys);
  if (sorted.length < 2) return [];

  const openSet = new Set(sorted);
  const runs: string[][] = [];
  const coveredRows = new Set<string>();

  if (layoutSeats && layoutSeats.length > 0) {
    const rowSeatsMap = new Map<string, LayoutSeatHint[]>();
    for (const seat of layoutSeats) {
      const row = String(seat.row || '').trim().toUpperCase();
      const num = Number(seat.number);
      if (!row || !Number.isFinite(num)) continue;
      const arr = rowSeatsMap.get(row) || [];
      arr.push({ ...seat, row, number: num });
      rowSeatsMap.set(row, arr);
    }

    for (const [row, arr] of rowSeatsMap.entries()) {
      arr.sort((a, b) => a.number - b.number);
      coveredRows.add(row);
    }

    const typicalDx = computeTypicalSeatDx(rowSeatsMap);
    const maxAdjDx = typicalDx > 0 ? typicalDx * 1.65 : null;

    for (const row of Array.from(rowSeatsMap.keys()).sort()) {
      const seats = rowSeatsMap.get(row)!;
      let currentRun: string[] = [];
      let prevIdx = -10;
      let prevSeat: LayoutSeatHint | null = null;

      for (let idx = 0; idx < seats.length; idx++) {
        const seat = seats[idx];
        const key = `${row}${seat.number}`;
        if (!openSet.has(key)) {
          if (currentRun.length >= 2) runs.push(currentRun);
          currentRun = [];
          continue;
        }

        let canExtend = false;
        if (currentRun.length > 0 && prevSeat !== null && idx === prevIdx + 1) {
          if (
            maxAdjDx !== null &&
            typeof seat.x === 'number' &&
            typeof prevSeat.x === 'number' &&
            Number.isFinite(seat.x) &&
            Number.isFinite(prevSeat.x)
          ) {
            canExtend = Math.abs(seat.x - prevSeat.x) <= maxAdjDx;
          } else if (
            typeof seat.grid_col === 'number' &&
            typeof prevSeat.grid_col === 'number' &&
            Number.isFinite(seat.grid_col) &&
            Number.isFinite(prevSeat.grid_col)
          ) {
            canExtend = Math.abs(seat.grid_col - prevSeat.grid_col) <= 1.5;
          } else {
            canExtend = Math.abs(seat.number - prevSeat.number) === 1;
          }
        }

        if (canExtend) {
          currentRun.push(key);
        } else {
          if (currentRun.length >= 2) runs.push(currentRun);
          currentRun = [key];
        }

        prevIdx = idx;
        prevSeat = seat;
      }

      if (currentRun.length >= 2) runs.push(currentRun);
    }
  }

  const byRow = new Map<string, number[]>();
  for (const k of sorted) {
    const m = SEAT_KEY_RE.exec(k);
    if (!m) continue;
    const row = m[1];
    if (coveredRows.has(row)) continue;
    const arr = byRow.get(row) || [];
    arr.push(Number(m[2]));
    byRow.set(row, arr);
  }

  for (const [row, nums] of byRow.entries()) {
    nums.sort((a, b) => a - b);
    let current: string[] = [];
    let prev: number | null = null;
    for (const num of nums) {
      const key = `${row}${num}`;
      if (current.length > 0 && prev !== null && num === prev + 1) {
        current.push(key);
      } else {
        if (current.length >= 2) runs.push(current);
        current = [key];
      }
      prev = num;
    }
    if (current.length >= 2) runs.push(current);
  }

  runs.sort((a, b) => b.length - a.length);
  return runs;
}

export function findConsecutiveSeatGroups(
  seatKeys: string[],
  minGroupSize = 2,
  layoutSeats?: LayoutSeatHint[]
): string[][] {
  const minSize = normalizeMinGroupSize(minGroupSize);
  return findAdjacentSeatRuns(seatKeys, layoutSeats).filter((run) => run.length >= minSize);
}

function describeGroupCount(n: number): string {
  if (n === 2) return 'PAIR (2 together)';
  if (n <= 10) return `GROUP OF ${n} together`;
  return `BULK GROUP (${n} together)`;
}

export function buildNtfyAlertPayload(details: NtfySeatGroupDetails) {
  const sortedSeats = sortNormalizedSeatKeys(details.seatKeys);
  const mode = normalizeAlertMode(details.alertMode);
  const minSize = normalizeMinGroupSize(details.minGroupSize);
  const adjacentRuns =
    mode === 'CONSECUTIVE_GROUP'
      ? findConsecutiveSeatGroups(sortedSeats, minSize, details.layoutSeats)
      : findAdjacentSeatRuns(sortedSeats, details.layoutSeats);
  const movie = details.movieTitle?.trim() || 'AMC Showtime';
  const dateLabel = formatShowtimeDateLabel(details.showDate);
  const timeLabel = details.showTime?.trim() || 'Time TBD';
  const theatre = details.theatreName?.trim() || 'AMC Tysons Corner 16';
  const aud = details.auditoriumName?.trim();
  const location = aud ? `${theatre} · ${aud}` : theatre;
  const checkoutUrl =
    details.checkoutUrl || `https://www.amctheatres.com/showtimes/${details.showtimeId}/seats`;

  let title: string;
  let message: string;
  let tags: string[];

  if (adjacentRuns.length > 0) {
    const top = adjacentRuns[0];
    const topRange = `${top[0]}-${top[top.length - 1]}`;
    const kind = describeGroupCount(top.length);
    const extra = adjacentRuns.length - 1;
    const suffix = extra > 0 ? ` (+${extra} more group${extra > 1 ? 's' : ''})` : '';
    title =
      mode === 'CONSECUTIVE_GROUP'
        ? `🔥 CONSECUTIVE ${minSize}+ MATCH (${kind}): ${topRange}${suffix} — ${movie}`
        : `🔥 ${kind} open: ${topRange}${suffix} — ${movie}`;
    const groupDesc = adjacentRuns
      .map((r) => `${r[0]}-${r[r.length - 1]} (${describeGroupCount(r.length)})`)
      .join(', ');
    const lines = [
      mode === 'CONSECUTIVE_GROUP'
        ? `🔥 CONSECUTIVE SEATS MATCH (${minSize}+ SIDE-BY-SIDE)!`
        : '🔥 SEATS OPEN TOGETHER (SIDE-BY-SIDE)!',
      '',
      `Movie: ${movie}`,
      `Date: ${dateLabel}`,
      `Showtime: ${timeLabel}`,
      `Location: ${location}`,
      ...(mode === 'CONSECUTIVE_GROUP'
        ? [`Consecutive Rule: ${minSize}+ seats side-by-side`]
        : []),
      `Side-by-Side Together: ${groupDesc}`,
      `Seats Opened (${sortedSeats.length}): ${sortedSeats.join(', ')}`,
    ];
    message = lines.join('\n');
    tags = ['fire', 'movie_camera', 'tada'];
  } else if (sortedSeats.length >= 2) {
    const count = sortedSeats.length;
    title = `🎯 ${count} WATCHED SEATS OPEN: ${sortedSeats.slice(0, 6).join(', ')} — ${movie}`;
    message = [
      `🎯 ${count} WATCHED SEATS OPEN (SEPARATE SPOTS)!`,
      '',
      `Movie: ${movie}`,
      `Date: ${dateLabel}`,
      `Showtime: ${timeLabel}`,
      `Location: ${location}`,
      `Seats Opened (${count}): ${sortedSeats.join(', ')}`,
    ].join('\n');
    tags = ['dart', 'movie_camera', 'bell'];
  } else {
    const seatStr = sortedSeats.join(', ');
    title = `⚡ Seat Open: ${seatStr} — ${movie}`;
    message = [
      '🚨 WATCHLIST SEAT OPENED!',
      '',
      `Movie: ${movie}`,
      `Date: ${dateLabel}`,
      `Showtime: ${timeLabel}`,
      `Location: ${location}`,
      `Seat Opened: ${seatStr}`,
    ].join('\n');
    tags = ['movie_camera', 'bell', 'tada'];
  }

  return {
    topic: details.topic,
    title,
    message,
    priority: 5,
    tags,
    click: checkoutUrl,
    actions: [{ action: 'view', label: '🎟️ Book on AMC Now', url: checkoutUrl }],
  };
}
