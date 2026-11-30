// apps/web/tests/SavedAlertsDrawer.test.tsx
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SavedAlertsDrawer } from '../src/components/SavedAlertsDrawer';
import { UserProvider } from '../src/context/UserContext';

const mockAlerts = [
  {
    id: 'alert_usr_vishnu_prime_148588844_E9',
    userId: 'usr_vishnu_prime',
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
    topic: 'prime-seat-tysons-vishnu',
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
});
