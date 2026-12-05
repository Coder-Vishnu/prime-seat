// apps/web/tests/UserIdentity.test.tsx
import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { UserProvider, useUser, PRESET_ACCOUNTS } from '../src/context/UserContext';
import { UserAccountModal } from '../src/components/UserAccountModal';

function TestConsumer() {
  const { user, login, logout } = useUser();
  return (
    <div>
      <div data-testid="user-handle">{user?.handle || 'GUEST'}</div>
      <div data-testid="user-vip">{user?.isVip ? 'VIP' : 'STANDARD'}</div>
      <div data-testid="user-topic">{user?.topic}</div>
      <button onClick={() => login('VIP-TYSONS')} data-testid="btn-login-tysons">
        Login Tysons
      </button>
      <button onClick={() => login('Alex')} data-testid="btn-login-custom">
        Login Custom
      </button>
      <button onClick={logout} data-testid="btn-logout">
        Logout
      </button>
    </div>
  );
}

describe('Task 1: User Identity & Account Activation System', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('provisions default Prime Patron VIP account when no session exists', async () => {
    render(
      <UserProvider>
        <TestConsumer />
      </UserProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-handle').textContent).toBe('Prime Patron');
      expect(screen.getByTestId('user-vip').textContent).toBe('VIP');
      expect(screen.getByTestId('user-topic').textContent).toBe('prime-seat-alerts');
    });
  });

  it('switches to preset VIP account upon activation code', async () => {
    render(
      <UserProvider>
        <TestConsumer />
      </UserProvider>
    );

    fireEvent.click(screen.getByTestId('btn-login-tysons'));

    await waitFor(() => {
      expect(screen.getByTestId('user-handle').textContent).toBe('Tysons Premier');
      expect(screen.getByTestId('user-vip').textContent).toBe('VIP');
    });
  });

  it('activates custom patron handle and derives topic', async () => {
    render(
      <UserProvider>
        <TestConsumer />
      </UserProvider>
    );

    fireEvent.click(screen.getByTestId('btn-login-custom'));

    await waitFor(() => {
      expect(screen.getByTestId('user-handle').textContent).toBe('Alex');
      expect(screen.getByTestId('user-topic').textContent).toBe('prime-seat-tysons-alex');
    });
  });

  it('renders UserAccountModal with account status and quick activation options', async () => {
    render(
      <UserProvider>
        <UserAccountModal isOpen={true} onClose={() => {}} />
      </UserProvider>
    );

    expect(screen.getByText('Patron Identity & Sync')).toBeDefined();
    expect(screen.getByText('CONNECTED')).toBeDefined();
    expect(screen.getByText('Send Test Alert to Phone & Watch')).toBeDefined();
  });
});
