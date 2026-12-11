// apps/web/tests/SavedAlertsDrawer.test.tsx
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SavedAlertsDrawer } from '../src/components/SavedAlertsDrawer';
import { UserProvider } from '../src/context/UserContext';

const mockAlerts = [
  {
    id: 'alert_usr_patron_prime_148588844_E9',
    userId: 'usr_patron_prime',
    showtimeId: '148588844',
    movieTitle: 'Behemoth',
    showtime: '3:15 PM',
    format: 'DOLBY_CINEMA',
    auditoriumName: 'Auditorium 9 Dolby Cinema',
    row: 'E',
    seatNumber: 9,
    seatKey: 'E9',
    isPrime: true,
    dropProbability: 0.85,
    status: 'ARMED',
    topic: 'prime-seat-alerts',
    createdAt: '2026-11-30T00:00:00.000Z',
  },
];

describe('Task 3: In-App Saved Alerts Dashboard & Drawer UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/alerts')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, alerts: mockAlerts }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ success: true }),
      });
    });
  });

  it('renders active alerts with details and action buttons', async () => {
    render(
      <UserProvider>
        <SavedAlertsDrawer isOpen={true} onClose={() => {}} />
      </UserProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Saved Alerts Dashboard')).toBeDefined();
      expect(screen.getByText('Behemoth')).toBeDefined();
      expect(screen.getByText(/Row E, Seat 9/i)).toBeDefined();
      expect(screen.getByText('ARMED & WATCHING')).toBeDefined();
      expect(screen.getByText('85% Drop Likelihood')).toBeDefined();
    });

    const amcLink = screen.getByText('View on AMC').closest('a');
    expect(amcLink?.getAttribute('href')).toContain('148588844');
  });

  it('allows disarming an alert from the drawer', async () => {
    render(
      <UserProvider>
        <SavedAlertsDrawer isOpen={true} onClose={() => {}} />
      </UserProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Behemoth')).toBeDefined();
    });

    const disarmBtn = screen.getByText('Disarm');
    fireEvent.click(disarmBtn);

    await waitFor(() => {
      expect(screen.getByText(/Disarming alert for Row E, Seat 9/i)).toBeDefined();
    });
  });

  it('renders empty state when no alerts exist', async () => {
    global.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: true,
        json: async () => ({ success: true, alerts: [] }),
      })
    );

    render(
      <UserProvider>
        <SavedAlertsDrawer isOpen={true} onClose={() => {}} />
      </UserProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('No Saved Alerts Yet')).toBeDefined();
    });
  });

  it('groups 70 showtime alerts into one card and disarms all in one bulk DELETE call', async () => {
    const bulkAlerts = Array.from({ length: 70 }, (_, idx) => {
      const rows = ['E', 'F', 'G', 'H', 'J'];
      const row = rows[Math.floor(idx / 14)];
      const seatNumber = (idx % 14) + 5;
      return {
        id: `alert_usr_patron_prime_145280219_${row}${seatNumber}`,
        userId: 'usr_patron_prime',
        showtimeId: '145280219',
        movieTitle: 'Avengers: Doomsday',
        showDate: '2026-12-18',
        showtime: '6:30 PM',
        format: 'DOLBY_CINEMA',
        auditoriumName: 'Auditorium 11 (Dolby Cinema)',
        row,
        seatNumber,
        seatKey: `${row}${seatNumber}`,
        isPrime: true,
        dropProbability: 0.75,
        status: 'ARMED',
        topic: 'prime-seat-alerts',
        createdAt: '2026-12-02T00:00:00.000Z',
      };
    });

    const deleteCalls: any[] = [];
    global.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/alerts') && init?.method === 'DELETE') {
        deleteCalls.push(JSON.parse(String(init.body)));
        return {
          ok: true,
          json: async () => ({ success: true, removedCount: 70 }),
        };
      }
      return {
        ok: true,
        json: async () => ({ success: true, alerts: bulkAlerts }),
      };
    });

    render(
      <UserProvider>
        <SavedAlertsDrawer isOpen={true} onClose={() => {}} />
      </UserProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('70 Seats · 1 Show')).toBeDefined();
      expect(screen.getByText('Avengers: Doomsday')).toBeDefined();
      expect(screen.getByText('Disarm All (70)')).toBeDefined();
      expect(screen.getByText(/Show all 70 seats/i)).toBeDefined();
    });

    fireEvent.click(screen.getByText(/Show all 70 seats/i));
    expect(screen.getByText('Show fewer seats')).toBeDefined();

    fireEvent.click(screen.getByText('Disarm All (70)'));

    await waitFor(() => {
      expect(deleteCalls.length).toBe(1);
      expect(deleteCalls[0].items.length).toBe(70);
      expect(screen.getByText('No Saved Alerts Yet')).toBeDefined();
    });
  });

  it('renders CONSECUTIVE badge and status for CONSECUTIVE_GROUP alert showtimes', async () => {
    const consecutiveAlerts = [9, 10, 11].map((num) => ({
      id: `alert_usr_patron_prime_145280219_F${num}`,
      userId: 'usr_patron_prime',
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
      alertMode: 'CONSECUTIVE_GROUP',
      minGroupSize: 3,
      groupId: 'grp_usr_patron_prime_145280219',
      createdAt: '2026-12-11T00:00:00.000Z',
    }));

    global.fetch = vi.fn().mockImplementation(async () => ({
      ok: true,
      json: async () => ({ success: true, alerts: consecutiveAlerts }),
    }));

    render(
      <UserProvider>
        <SavedAlertsDrawer isOpen={true} onClose={() => {}} />
      </UserProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('consecutive-badge-145280219')).toHaveTextContent(
        'CONSECUTIVE 3+ ONLY'
      );
      expect(screen.getByText('ARMED · WAITING FOR 3+ TOGETHER')).toBeDefined();
    });
  });
});
