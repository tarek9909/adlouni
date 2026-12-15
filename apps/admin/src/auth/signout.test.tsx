import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteError } from '../app/pages.tsx';
import { routes } from '../app/router.tsx';
import { api, ApiError } from '../data/api.ts';
import { meKey, retryMe, SIGN_OUT_OFFLINE, useSignOut } from './session.ts';
import { OWNER_ME } from '../test-utils.tsx';

vi.mock('../features/auth/LoginPage.tsx', () => {
  throw new Error('Failed to fetch dynamically imported module: /assets/LoginPage-abc.js');
});

afterEach(() => vi.restoreAllMocks());

describe('P5.13 /auth/me retries a network blip', () => {
  const net = new ApiError(0, 'network', 'No connection');
  it('retries a lost connection and server errors, at most twice', () => {
    expect(retryMe(0, net)).toBe(true);
    expect(retryMe(1, net)).toBe(true);
    expect(retryMe(2, net)).toBe(false);
    expect(retryMe(0, new ApiError(0, 'timeout', 'slow'))).toBe(true);
    expect(retryMe(0, new ApiError(500, 'server_error', 'x'))).toBe(true);
    expect(retryMe(1, new ApiError(503, 'busy', 'x'))).toBe(true);
  });
  it('does not retry an answer that will not change', () => {
    expect(retryMe(0, new ApiError(401, 'unauthorized', 'x'))).toBe(false);
    expect(retryMe(0, new ApiError(403, 'forbidden_area', 'x'))).toBe(false);
    expect(retryMe(0, new ApiError(404, 'not_found', 'x'))).toBe(false);
    expect(retryMe(0, new ApiError(429, 'too_many', 'x'))).toBe(false);
  });
});

describe('P5.12 sign out', () => {
  function setup() {
    const qc = new QueryClient();
    qc.setQueryData(meKey, OWNER_ME);
    qc.setQueryData(['orders'], [1]);
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
    return { qc, hook: renderHook(() => useSignOut(), { wrapper }) };
  }
  it('signs out here and reports success when the server answered', async () => {
    vi.spyOn(api, 'post').mockResolvedValue(undefined);
    const { qc, hook } = setup();
    expect(await hook.result.current()).toBe(true);
    expect(qc.getQueryData(meKey)).toBeNull();
    expect(qc.getQueryData(['orders'])).toBeUndefined();
  });
  it('still signs out on this device when the server cannot be reached, and says so', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(0, 'network', 'No connection'));
    const { qc, hook } = setup();
    await expect(hook.result.current()).resolves.toBe(false); // no throw: the caller still goes to /login
    expect(qc.getQueryData(meKey)).toBeNull();
    expect(qc.getQueryData(['orders'])).toBeUndefined();
    expect(SIGN_OUT_OFFLINE).toBe("You're signed out on this device. We couldn't reach the server, so sign out again when you're online.");
  });
});

describe('P5.15 sign-in pages share the dashboard error screen', () => {
  it('a failed page load on /login shows the dashboard error screen with a Reload button, not the router default', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/login'] });
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument());
    expect(screen.queryByText(/Unexpected Application Error/)).toBeNull();
  });
  it('the error screen says "new version" when the page file is gone after a release', async () => {
    const router = createMemoryRouter([{ path: '/', loader: () => { throw new Error('Failed to fetch dynamically imported module: /assets/x.js'); }, element: <div />, errorElement: <RouteError /> }]);
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(screen.getByText('A new version of the dashboard is available')).toBeInTheDocument());
  });
  it('every sign-in route has the error element', () => {
    for (const path of ['/login', '/reset', '/reset/:token']) expect(routes.find((r) => r.path === path)?.errorElement, path).toBeTruthy();
  });
});
