/**
 * Growth-tools component tests (analytics, scheduled posts, paid
 * membership, invites): the views render from the mocked API, forms
 * enforce the same limits as the server, Pro-gated responses show the
 * upgrade hint (never the raw code), and the buy flow shows the invoice
 * link outside Telegram.
 *
 * The API module is mocked — no network, no Telegram WebApp.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Analytics } from './Analytics';
import { Invites } from './Invites';
import { Membership } from './Membership';
import { ScheduledPosts } from './ScheduledPosts';
import { localInputToIso } from '../lib/format';

const mockApi = vi.hoisted(() => ({
  dashboard: vi.fn(),
  getAnalytics: vi.fn(),
  listScheduledPosts: vi.fn(),
  createScheduledPost: vi.fn(),
  deleteScheduledPost: vi.fn(),
  getModSettings: vi.fn(),
  updateMonetizationSettings: vi.fn(),
  getMembership: vi.fn(),
  buyMembership: vi.fn(),
  revokeMembership: vi.fn(),
  getInvites: vi.fn(),
  endInviteContest: vi.fn(),
}));

const MockApiError = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number;
    code?: string;
    constructor(status: number, code?: string) {
      super(code ?? `API error ${status}`);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }
  return MockApiError;
});

vi.mock('../api', () => ({
  api: mockApi,
  ApiError: MockApiError,
}));

const GROUP_ID = -100123;
const onBack = vi.fn();
const onUpgrade = vi.fn();

const ANALYTICS = {
  messagesPerDay: [
    { day: '2026-12-05', count: 12 },
    { day: '2026-12-06', count: 8 },
  ],
  topMembers: [
    { userId: 111, firstName: 'Alice', count: 15 },
    { userId: 222, firstName: 'Bob', count: 5 },
  ],
  busyHours: [
    { hour: 10, count: 9 },
    { hour: 18, count: 20 },
  ],
  inactive: [
    { userId: 333, firstName: 'Carol', lastActiveAt: '2026-11-30T10:00:00.000Z' },
  ],
  membersJoined: 3,
};

const POSTS = {
  posts: [
    {
      id: 1,
      groupId: GROUP_ID,
      text: 'Hello next week',
      sendAt: '2026-12-10T12:00:00.000Z',
      pin: true,
      status: 'pending',
      createdBy: 111,
      createdAt: '2026-12-05T00:00:00.000Z',
      sentMessageId: null,
    },
    {
      id: 2,
      groupId: GROUP_ID,
      text: 'Already sent',
      sendAt: '2026-12-05T12:00:00.000Z',
      pin: false,
      status: 'sent',
      createdBy: 111,
      createdAt: '2026-12-04T00:00:00.000Z',
      sentMessageId: 99,
    },
  ],
};

const MOD_SETTINGS = {
  groupId: GROUP_ID,
  antiSpamEnabled: false,
  verifyNewMembers: false,
  newMemberGraceHours: 24,
  restrictLinksNewMembers: true,
  floodMaxMessages: 5,
  floodWindowSeconds: 10,
  warnThreshold: 3,
  warnAction: 'mute',
  muteMinutes: 60,
  bannedWords: [],
  lockdown: false,
  welcomeEnabled: false,
  welcomeText: '',
  rulesText: '',
  faqEnabled: false,
  paidMembershipEnabled: true,
  membershipPriceStars: 50,
  membershipDays: 30,
  inviteContestEnabled: false,
  inviteContestEndsAt: null,
};

const INVITES = {
  leaders: [
    { userId: 111, firstName: 'Alice', count: 12 },
    { userId: 222, firstName: 'Bob', count: 7 },
  ],
  contest: { enabled: true, endsAt: '2026-12-20T12:00:00.000Z' },
};

const DASHBOARD_ADMIN = {
  group: {
    id: GROUP_ID,
    title: 'Test Group',
    plan: 'pro',
    defaultLanguage: 'en',
    timezone: 'UTC',
    subscriptionEndsAt: null,
    onTrial: false,
    isAdmin: true,
  },
  tools: [],
};

const DASHBOARD_MEMBER = {
  group: {
    ...DASHBOARD_ADMIN.group,
    plan: 'free',
    isAdmin: false,
  },
  tools: [],
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Analytics', () => {
  it('renders the summary, lists and busy-hour bars', async () => {
    mockApi.getAnalytics.mockResolvedValue(ANALYTICS);
    const { unmount } = render(
      <Analytics groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(await screen.findByText('20 messages in this period')).toBeTruthy();
      expect(screen.getByText('New members joined')).toBeTruthy();
      expect(screen.getByText('Alice')).toBeTruthy();
      expect(screen.getByText('Bob')).toBeTruthy();
      expect(screen.getByText('Carol')).toBeTruthy();
      expect(screen.getByText('10:00')).toBeTruthy();
      expect(screen.getByText('18:00')).toBeTruthy();
      expect(mockApi.getAnalytics).toHaveBeenCalledWith(GROUP_ID, 7);
    } finally {
      unmount();
    }
  });

  it('switching to 30 days refetches with days=30', async () => {
    mockApi.getAnalytics.mockResolvedValue(ANALYTICS);
    const { unmount } = render(
      <Analytics groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      await screen.findByText('20 messages in this period');
      fireEvent.click(screen.getByText('Last 30 days'));
      expect(await screen.findByText('20 messages in this period')).toBeTruthy();
      expect(mockApi.getAnalytics).toHaveBeenCalledWith(GROUP_ID, 30);
    } finally {
      unmount();
    }
  });

  it('shows the Pro upgrade hint on a 403 pro_required', async () => {
    mockApi.getAnalytics.mockRejectedValue(new MockApiError(403, 'pro_required'));
    const { unmount } = render(
      <Analytics groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(
        await screen.findByText('This feature needs Pro — upgrade the group to unlock it.'),
      ).toBeTruthy();
      expect(screen.queryByText('pro_required')).toBeNull();
      fireEvent.click(screen.getByText('Upgrade to Pro'));
      expect(onUpgrade).toHaveBeenCalled();
    } finally {
      unmount();
    }
  });
});

describe('ScheduledPosts', () => {
  beforeEach(() => {
    mockApi.listScheduledPosts.mockResolvedValue(POSTS);
  });

  it('lists posts with status and cancel buttons only for pending ones', async () => {
    const { unmount } = render(
      <ScheduledPosts groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(await screen.findByText('Hello next week')).toBeTruthy();
      expect(screen.getByText('Pending')).toBeTruthy();
      expect(screen.getByText('Already sent')).toBeTruthy();
      expect(screen.getByText('Sent')).toBeTruthy();
      // Only the pending post has a cancel button.
      expect(screen.getAllByText('Cancel')).toHaveLength(1);
    } finally {
      unmount();
    }
  });

  it('cancelling asks for confirmation, then calls the API', async () => {
    mockApi.deleteScheduledPost.mockResolvedValue({ ok: true });
    const { unmount } = render(
      <ScheduledPosts groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      await screen.findByText('Hello next week');
      fireEvent.click(screen.getByText('Cancel'));
      expect(
        await screen.findByText('Cancel this scheduled post?'),
      ).toBeTruthy();
      expect(mockApi.deleteScheduledPost).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Confirm'));
      expect(await screen.findByText('Post cancelled.')).toBeTruthy();
      expect(mockApi.deleteScheduledPost).toHaveBeenCalledWith(GROUP_ID, 1);
    } finally {
      unmount();
    }
  });

  it('rejects an empty text without calling the API, then creates a valid post', async () => {
    mockApi.createScheduledPost.mockResolvedValue({
      ...POSTS.posts[0],
      id: 3,
      text: 'New post',
    });
    const { unmount } = render(
      <ScheduledPosts groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      await screen.findByText('Hello next week');
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
      expect(
        await screen.findByText('Please check the fields and try again.'),
      ).toBeTruthy();
      expect(mockApi.createScheduledPost).not.toHaveBeenCalled();

      fireEvent.change(screen.getByPlaceholderText('Write the announcement…'), {
        target: { value: 'New post' },
      });
      const dateInput = document.querySelector(
        'input[type="datetime-local"]',
      ) as HTMLInputElement;
      fireEvent.change(dateInput, { target: { value: '2027-01-01T10:00' } });
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
      expect(await screen.findByText('Post scheduled.')).toBeTruthy();
      expect(mockApi.createScheduledPost).toHaveBeenCalledWith(GROUP_ID, {
        text: 'New post',
        sendAt: localInputToIso('2027-01-01T10:00'),
        pin: false,
      });
    } finally {
      unmount();
    }
  });

  it('shows the Pro upgrade hint on a 403 pro_required', async () => {
    mockApi.listScheduledPosts.mockRejectedValue(
      new MockApiError(403, 'pro_required'),
    );
    const { unmount } = render(
      <ScheduledPosts groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(
        await screen.findByText('This feature needs Pro — upgrade the group to unlock it.'),
      ).toBeTruthy();
    } finally {
      unmount();
    }
  });
});

describe('Membership', () => {
  it('member view: shows status and opens the invoice link outside Telegram', async () => {
    mockApi.dashboard.mockResolvedValue(DASHBOARD_MEMBER);
    mockApi.getMembership.mockResolvedValue({ active: false, expiresAt: null });
    mockApi.buyMembership.mockResolvedValue({
      invoiceLink: 'https://t.me/invoice/abc',
    });
    const { unmount } = render(
      <Membership groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(
        await screen.findByText('You don’t have an active membership yet.'),
      ).toBeTruthy();
      fireEvent.click(screen.getByText('Buy membership'));
      const link = await screen.findByText('Open the invoice to pay');
      expect(link.closest('a')?.getAttribute('href')).toBe(
        'https://t.me/invoice/abc',
      );
      expect(mockApi.buyMembership).toHaveBeenCalledWith(GROUP_ID);
    } finally {
      unmount();
    }
  });

  it('member view: an active membership shows its expiry', async () => {
    mockApi.dashboard.mockResolvedValue(DASHBOARD_MEMBER);
    mockApi.getMembership.mockResolvedValue({
      active: true,
      expiresAt: '2027-01-05T12:00:00.000Z',
    });
    const { unmount } = render(
      <Membership groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(await screen.findByText(/Active until/)).toBeTruthy();
      expect(
        (screen.getByText('Buy membership') as HTMLButtonElement).disabled,
      ).toBe(true);
    } finally {
      unmount();
    }
  });

  it('member view: buying as an existing member shows the localized message', async () => {
    mockApi.dashboard.mockResolvedValue(DASHBOARD_MEMBER);
    mockApi.getMembership.mockResolvedValue({ active: false, expiresAt: null });
    mockApi.buyMembership.mockRejectedValue(
      new MockApiError(409, 'already_member'),
    );
    const { unmount } = render(
      <Membership groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      await screen.findByText('You don’t have an active membership yet.');
      fireEvent.click(screen.getByText('Buy membership'));
      expect(
        await screen.findByText('You already have an active membership.'),
      ).toBeTruthy();
      expect(screen.queryByText('already_member')).toBeNull();
    } finally {
      unmount();
    }
  });

  it('admin view: settings form validates limits and saves', async () => {
    mockApi.dashboard.mockResolvedValue(DASHBOARD_ADMIN);
    mockApi.getMembership.mockResolvedValue({ active: false, expiresAt: null });
    mockApi.getModSettings.mockResolvedValue(MOD_SETTINGS);
    mockApi.updateMonetizationSettings.mockResolvedValue({
      ...MOD_SETTINGS,
      membershipPriceStars: 100,
    });
    const { unmount } = render(
      <Membership groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(await screen.findByText('Membership settings')).toBeTruthy();
      const priceInput = (await screen.findByLabelText(
        'Price (Stars)',
      )) as HTMLInputElement;
      expect(priceInput.value).toBe('50');
      fireEvent.change(priceInput, { target: { value: '0' } });
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
      expect(
        await screen.findByText('Please check the fields and try again.'),
      ).toBeTruthy();
      expect(mockApi.updateMonetizationSettings).not.toHaveBeenCalled();

      fireEvent.change(priceInput, { target: { value: '100' } });
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
      expect(await screen.findByText('Settings saved.')).toBeTruthy();
      expect(mockApi.updateMonetizationSettings).toHaveBeenCalledWith(GROUP_ID, {
        paidMembershipEnabled: true,
        membershipPriceStars: 100,
        membershipDays: 30,
      });
    } finally {
      unmount();
    }
  });

  it('admin view: revoking a membership calls the API with the user id', async () => {
    mockApi.dashboard.mockResolvedValue(DASHBOARD_ADMIN);
    mockApi.getMembership.mockResolvedValue({ active: false, expiresAt: null });
    mockApi.getModSettings.mockResolvedValue(MOD_SETTINGS);
    mockApi.revokeMembership.mockResolvedValue({ ok: true });
    const { unmount } = render(
      <Membership groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(await screen.findByText('Membership settings')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Member’s Telegram user ID'), {
        target: { value: '777' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Revoke a membership' }));
      expect(await screen.findByText('Membership revoked.')).toBeTruthy();
      expect(mockApi.revokeMembership).toHaveBeenCalledWith(GROUP_ID, 777);
    } finally {
      unmount();
    }
  });
});

describe('Invites', () => {
  it('renders the leaderboard and the running contest', async () => {
    mockApi.getInvites.mockResolvedValue(INVITES);
    const { unmount } = render(
      <Invites groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      expect(await screen.findByText('Invite leaderboard')).toBeTruthy();
      expect(screen.getByText('Alice')).toBeTruthy();
      expect(screen.getByText('Bob')).toBeTruthy();
      expect(screen.getByText('Contest running')).toBeTruthy();
      expect(screen.getByText(/Contest ends/)).toBeTruthy();
    } finally {
      unmount();
    }
  });

  it('ending the contest asks for confirmation, then shows the winners', async () => {
    mockApi.getInvites.mockResolvedValue(INVITES);
    mockApi.endInviteContest.mockResolvedValue({
      winners: [
        { userId: 111, firstName: 'Alice', count: 12 },
        { userId: 222, firstName: 'Bob', count: 7 },
      ],
    });
    const { unmount } = render(
      <Invites groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      await screen.findByText('Invite leaderboard');
      fireEvent.click(screen.getByText('End contest & announce winners'));
      expect(
        await screen.findByText('End the contest now and announce the top 3 inviters?'),
      ).toBeTruthy();
      expect(mockApi.endInviteContest).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Confirm'));
      expect(await screen.findByText('Contest winners')).toBeTruthy();
      expect(screen.getByText('Contest ended.')).toBeTruthy();
      expect(mockApi.endInviteContest).toHaveBeenCalledWith(GROUP_ID);
    } finally {
      unmount();
    }
  });

  it('shows the Pro upgrade hint when ending the contest is Pro-gated', async () => {
    mockApi.getInvites.mockResolvedValue(INVITES);
    mockApi.endInviteContest.mockRejectedValue(
      new MockApiError(403, 'pro_required'),
    );
    const { unmount } = render(
      <Invites groupId={GROUP_ID} lang="en" onBack={onBack} onUpgrade={onUpgrade} />,
    );
    try {
      await screen.findByText('Invite leaderboard');
      fireEvent.click(screen.getByText('End contest & announce winners'));
      fireEvent.click(screen.getByText('Confirm'));
      expect(
        await screen.findByText('This feature needs Pro — upgrade the group to unlock it.'),
      ).toBeTruthy();
      expect(screen.queryByText('pro_required')).toBeNull();
    } finally {
      unmount();
    }
  });
});
