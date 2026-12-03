// apps/web/src/lib/ntfy.ts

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
}

const SEAT_KEY_RE = /^([A-Za-z]+)-?(\d+)$/;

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

export function findAdjacentSeatRuns(seatKeys: string[]): string[][] {
  const sorted = sortNormalizedSeatKeys(seatKeys);
  const byRow = new Map<string, number[]>();

  for (const k of sorted) {
    const m = SEAT_KEY_RE.exec(k);
    if (!m) continue;
    const arr = byRow.get(m[1]) || [];
    arr.push(Number(m[2]));
    byRow.set(m[1], arr);
  }

  const runs: string[][] = [];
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

function describeGroupCount(n: number): string {
  if (n === 2) return 'PAIR (2 together)';
  if (n <= 10) return `GROUP OF ${n} together`;
  return `BULK GROUP (${n} together)`;
}

export function buildNtfyAlertPayload(details: NtfySeatGroupDetails) {
  const sortedSeats = sortNormalizedSeatKeys(details.seatKeys);
  const adjacentRuns = findAdjacentSeatRuns(sortedSeats);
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
    title = `🔥 ${kind} open: ${topRange}${suffix} — ${movie}`;
    const groupDesc = adjacentRuns
      .map((r) => `${r[0]}-${r[r.length - 1]} (${describeGroupCount(r.length)})`)
      .join(', ');
    message = [
      '🔥 SEATS OPEN TOGETHER (SIDE-BY-SIDE)!',
      '',
      `Movie: ${movie}`,
      `Date: ${dateLabel}`,
      `Showtime: ${timeLabel}`,
      `Location: ${location}`,
      `Side-by-Side Together: ${groupDesc}`,
      `Seats Opened (${sortedSeats.length}): ${sortedSeats.join(', ')}`,
    ].join('\n');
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
