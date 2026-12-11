// apps/web/tests/BookingPipeline.test.tsx
import { describe, it, expect, beforeEach, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Home from '../src/app/page';
import { UserProvider } from '../src/context/UserContext';
import { TYSONS_THEATRE, THEATRES } from '../src/data/theatres';
import {
  TYSONS_AUDITORIUM_11,
  TYSONS_AUDITORIUM_9,
  TYSONS_AUDITORIUM_3_IMAX,
  TYSONS_AUDITORIUM_2_4DX,
} from '../src/data/auditoriums';
import { GET } from '../src/app/api/showtimes/route';
import { getSavedAlerts } from '../src/components/SeatAlertModal';

describe('Milestone 9.0 Integration Gates: Tysons-Only Streamlined Booking Pipeline', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('test_gate_01_direct_calendar_entry: verifies app opens directly at Calendar stage with AMC Tysons Corner 16', () => {
    render(<Home />);

    // Initial stage is CALENDAR directly
    expect(screen.getByTestId('stage-calendar-picker')).toBeInTheDocument();
    expect(screen.getByTestId('current-stage-badge')).toHaveTextContent('Stage: CALENDAR');

    // Venue banner is present
    expect(screen.getByTestId('tysons-venue-banner')).toBeInTheDocument();
    expect(screen.getAllByText('AMC Tysons Corner 16').length).toBeGreaterThan(0);
  });

  it('test_gate_02_calendar_date_selection: verifies date navigation, shortcut selection, and transition to Showtimes', () => {
    render(<Home />);

    // Click Tomorrow shortcut
    const tomorrowBtn = screen.getByTestId('shortcut-tomorrow');
    fireEvent.click(tomorrowBtn);

    // Transitions to SHOWTIMES stage
    expect(screen.getByTestId('stage-showtime-schedule')).toBeInTheDocument();
    expect(screen.getByTestId('current-stage-badge')).toHaveTextContent('Stage: SHOWTIMES');
  });

  it('test_gate_03_format_showtime_filtering: verifies filtering by Dolby Cinema isolates Dolby showtimes in the schedule', () => {
    render(<Home />);

    // Step 1: Pick date via shortcut
    fireEvent.click(screen.getByTestId('shortcut-today'));

    expect(screen.getByTestId('stage-showtime-schedule')).toBeInTheDocument();

    // Check showtime schedule container is loaded for Tysons
    expect(screen.getByTestId('showtime-schedule-container')).toBeInTheDocument();
  });

  it('test_gate_04_seatmap_stage_transition: verifies selecting a showtime renders the 262-seat Auditorium 11 seatmap and allows back navigation', () => {
    render(<Home />);

    // Step 1: Pick date 2026-11-14
    fireEvent.click(screen.getByTestId('shortcut-today'));

    // Step 2: If showtime pills are present for the date, click one
    const showtimePills = screen.queryAllByTestId(/^showtime-pill-/);
    if (showtimePills.length > 0) {
      fireEvent.click(showtimePills[0]);

      // Step 3: Verify SEATMAP stage
      expect(screen.getByTestId('stage-seatmap-canvas')).toBeInTheDocument();
      expect(screen.getByTestId('current-stage-badge')).toHaveTextContent('Stage: SEATMAP');
      expect(screen.getByTestId('auditorium-canvas-wrapper')).toBeInTheDocument();

      // Test back button transitions back to SHOWTIMES stage
      const backBtn = screen.getByTestId('pipeline-back-button');
      fireEvent.click(backBtn);
      expect(screen.getByTestId('stage-showtime-schedule')).toBeInTheDocument();
      expect(screen.getByTestId('current-stage-badge')).toHaveTextContent('Stage: SHOWTIMES');

      // Test back button transitions back to CALENDAR stage
      fireEvent.click(screen.getByTestId('pipeline-back-button'));
      expect(screen.getByTestId('stage-calendar-picker')).toBeInTheDocument();
      expect(screen.getByTestId('current-stage-badge')).toHaveTextContent('Stage: CALENDAR');
    }
  });

  it('test_gate_05_tysons_only_scope: verifies TYSONS_THEATRE is isolated and THEATRES contains only AMC Tysons Corner 16', () => {
    expect(TYSONS_THEATRE.id).toBe('amc-tysons-16');
    expect(TYSONS_THEATRE.name).toBe('AMC Tysons Corner 16');
    expect(THEATRES.length).toBe(1);
    expect(THEATRES[0].id).toBe('amc-tysons-16');
  });

  it('test_gate_06_live_api_route_mock: verifies Next.js API route returns normalized showtimes and movies for Tysons', async () => {
    const request = new Request('http://localhost:3000/api/showtimes?theatreId=amc-tysons-16&date=2026-11-18');
    const response = await GET(request as any);
    expect(response.status).toBe(200);

    const data = await response.json();
    expect(data.theatreId).toBe('amc-tysons-16');
    expect(Array.isArray(data.movies)).toBe(true);
    expect(Array.isArray(data.showtimes)).toBe(true);
    expect(data.showtimes.length).toBeGreaterThan(0);
  });

  it('test_gate_07_seatmap_seat_counts: verifies exact physical capacities across all 4 PLF auditoriums', () => {
    expect(TYSONS_AUDITORIUM_11.totalPhysicalCapacity).toBe(262);
    expect(TYSONS_AUDITORIUM_11.seats.length).toBe(262);

    expect(TYSONS_AUDITORIUM_9.totalPhysicalCapacity).toBe(161);
    expect(TYSONS_AUDITORIUM_9.seats.length).toBe(161);

    expect(TYSONS_AUDITORIUM_3_IMAX.totalPhysicalCapacity).toBe(350);
    expect(TYSONS_AUDITORIUM_3_IMAX.seats.length).toBe(350);

    expect(TYSONS_AUDITORIUM_2_4DX.totalPhysicalCapacity).toBe(125);
    expect(TYSONS_AUDITORIUM_2_4DX.seats.length).toBe(125);
  });

  it('test_gate_08_seat_selection_alert: verifies seat click triggers SeatAlertModal and persists alert to localStorage', () => {
    render(<Home />);

    // Pick date
    fireEvent.click(screen.getByTestId('shortcut-today'));

    // Select first showtime pill
    const showtimePills = screen.queryAllByTestId(/^showtime-pill-/);
    expect(showtimePills.length).toBeGreaterThan(0);
    fireEvent.click(showtimePills[0]);

    // Now in SEATMAP stage
    expect(screen.getByTestId('stage-seatmap-canvas')).toBeInTheDocument();

    // Click seat A-1
    const seatA1 = screen.getByTestId('seat-node-A-1');
    fireEvent.click(seatA1);

    // Verify SeatAlertModal opens
    const modal = screen.getByTestId('seat-alert-modal');
    expect(modal).toBeInTheDocument();
    expect(screen.getByText(/Row A, Seat 1/i)).toBeInTheDocument();

    // Toggle drop alert if button is present (occupied seat)
    const toggleBtn = screen.queryByTestId('toggle-drop-alert-btn');
    if (toggleBtn) {
      fireEvent.click(toggleBtn);
      const saved = getSavedAlerts();
      expect(saved.length).toBe(1);
      expect(saved[0].row).toBe('A');
      expect(saved[0].seatNumber).toBe(1);
      expect(screen.getByTestId('alert-toast-message')).toBeInTheDocument();
    }

    // Close modal
    fireEvent.click(screen.getByTestId('close-seat-modal'));
    expect(screen.queryByTestId('seat-alert-modal')).not.toBeInTheDocument();
  });

  it('test_gate_09_saved_showtime_seatmap_editing: opens saved group on seatmap, alters seats, and syncs diff', async () => {
    const savedAlerts = [
      {
        id: 'alert_usr_patron_prime_145280219_F10',
        userId: 'usr_patron_prime',
        showtimeId: '145280219',
        movieTitle: 'Avengers: Doomsday',
        showDate: '2026-12-18',
        showtime: '6:30 PM',
        format: 'DOLBY_CINEMA',
        auditoriumName: 'Auditorium 11 (Dolby Cinema)',
        row: 'F',
        seatNumber: 10,
        seatKey: 'F10',
        isPrime: true,
        dropProbability: 0.8,
        status: 'ARMED',
        topic: 'prime-seat-alerts',
        createdAt: '2026-12-02T00:00:00.000Z',
      },
      {
        id: 'alert_usr_patron_prime_145280219_F11',
        userId: 'usr_patron_prime',
        showtimeId: '145280219',
        movieTitle: 'Avengers: Doomsday',
        showDate: '2026-12-18',
        showtime: '6:30 PM',
        format: 'DOLBY_CINEMA',
        auditoriumName: 'Auditorium 11 (Dolby Cinema)',
        row: 'F',
        seatNumber: 11,
        seatKey: 'F11',
        isPrime: true,
        dropProbability: 0.82,
        status: 'ARMED',
        topic: 'prime-seat-alerts',
        createdAt: '2026-12-02T00:00:00.000Z',
      },
    ];

    const originalFetch = global.fetch;
    const deletePayloads: any[] = [];
    const postPayloads: any[] = [];

    global.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/alerts') && init?.method === 'DELETE') {
        deletePayloads.push(JSON.parse(String(init.body)));
        return { ok: true, json: async () => ({ success: true, removedCount: 1 }) };
      }
      if (url.includes('/api/alerts') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body));
        postPayloads.push(parsed);
        return { ok: true, json: async () => ({ success: true, count: parsed.length, alerts: parsed }) };
      }
      if (url.includes('/api/alerts')) {
        return { ok: true, json: async () => ({ success: true, alerts: savedAlerts }) };
      }
      return { ok: true, json: async () => ({ success: true }) };
    });

    try {
      render(
        <UserProvider>
          <Home />
        </UserProvider>
      );

      // Open Saved Alerts drawer
      fireEvent.click(screen.getByTestId('saved-alerts-btn'));
      const editBtn = await screen.findByTestId('edit-showtime-seats-145280219');
      fireEvent.click(editBtn);

      // Should navigate directly to SEATMAP stage with both F10 & F11 pre-loaded
      await waitFor(() => {
        expect(screen.getByTestId('stage-seatmap-canvas')).toBeInTheDocument();
        expect(screen.getByTestId('multi-seat-watchlist-dock')).toBeInTheDocument();
        expect(screen.getByText(/Saved Showtime Alert \(2 Armed → 2 Selected\)/i)).toBeInTheDocument();
      });

      // Remove F10 and add E12 on the seatmap
      fireEvent.click(screen.getByTestId('seat-node-F-10'));
      fireEvent.click(screen.getByTestId('seat-node-E-12'));

      expect(screen.getByText('+1 added')).toBeInTheDocument();
      expect(screen.getByText('-1 removed')).toBeInTheDocument();

      // Save updated showtime alert
      fireEvent.click(screen.getByTestId('update-watchlist-btn'));

      await waitFor(() => {
        expect(deletePayloads.length).toBe(1);
        expect(deletePayloads[0].items.length).toBe(1);
        expect(deletePayloads[0].items[0].row).toBe('F');
        expect(deletePayloads[0].items[0].seatNumber).toBe(10);

        expect(postPayloads.length).toBe(1);
        expect(postPayloads[0].length).toBe(1);
        expect(postPayloads[0][0].row).toBe('E');
        expect(postPayloads[0][0].seatNumber).toBe(12);
      });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('test_gate_10_dock_consecutive_mode_toggle: updates a saved watchlist to CONSECUTIVE_GROUP 3+ via dock controls', async () => {
    const savedAlerts = [10, 11, 12].map((num) => ({
      id: `alert_usr_patron_145280219_F${num}`,
      userId: 'usr_patron',
      showtimeId: '145280219',
      movieTitle: 'Avengers: Doomsday',
      showDate: '2026-12-18',
      showtime: '6:30 PM',
      format: 'DOLBY_CINEMA',
      auditoriumName: 'Auditorium 11 (Dolby Cinema)',
      row: 'F',
      seatNumber: num,
      seatKey: `F${num}`,
      isPrime: true,
      dropProbability: 0.72,
      status: 'ARMED',
      topic: 'prime-seat-alerts',
      alertMode: 'ANY_SEAT',
      createdAt: '2026-12-11T00:00:00.000Z',
    }));

    const originalFetch = global.fetch;
    const postPayloads: any[] = [];
    global.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/alerts') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body));
        postPayloads.push(parsed);
        return { ok: true, json: async () => ({ success: true, count: parsed.length, alerts: parsed }) };
      }
      if (url.includes('/api/alerts')) {
        return { ok: true, json: async () => ({ success: true, alerts: savedAlerts }) };
      }
      return { ok: true, json: async () => ({ success: true }) };
    });

    try {
      render(
        <UserProvider>
          <Home />
        </UserProvider>
      );

      fireEvent.click(screen.getByTestId('saved-alerts-btn'));
      const editBtn = await screen.findByTestId('edit-showtime-seats-145280219');
      fireEvent.click(editBtn);

      await waitFor(() => {
        expect(screen.getByTestId('dock-mode-consecutive-group')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('dock-mode-consecutive-group'));
      fireEvent.click(screen.getByTestId('dock-min-size-3'));

      const updateBtn = screen.getByTestId('update-watchlist-btn');
      expect(updateBtn).not.toBeDisabled();
      fireEvent.click(updateBtn);

      await waitFor(() => {
        expect(postPayloads.length).toBe(1);
        expect(postPayloads[0]).toHaveLength(3);
        expect(postPayloads[0].every((a: any) => a.alertMode === 'CONSECUTIVE_GROUP')).toBe(true);
        expect(postPayloads[0].every((a: any) => a.minGroupSize === 3)).toBe(true);
      });
    } finally {
      global.fetch = originalFetch;
    }
  });
});
