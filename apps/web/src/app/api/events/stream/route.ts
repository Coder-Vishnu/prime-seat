// apps/web/src/app/api/events/stream/route.ts
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 10;

// Retired: keeping an idle SSE stream open with 15s keepalives holds Fluid
// serverless memory allocated continuously. Seat updates use /api/seats/live
// on-demand hydration and alerts dispatch via ntfy.sh.
export async function GET() {
  return NextResponse.json(
    {
      error: 'SSE stream retired; seat updates use on-demand hydration and ntfy push alerts.',
    },
    { status: 410, headers: { 'Cache-Control': 'no-store' } }
  );
}
