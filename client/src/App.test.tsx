/**
 * App tests: the dashboard renders from the mocked API, the create forms
 * enforce the same limits as the server, server error codes render
 * through i18n (never raw), the public result page works without auth,
 * and switching language flips direction and persists the choice.
 *
 * The API module is mocked — no network, no Telegram WebApp.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { LANG_STORAGE_KEY } from './i18n';

const mockApi = vi.hoisted(() => ({
  dashboard: vi.fn(),
  setGroupLanguage: vi.fn(),
  subscription: vi.fn(),
  startTrial: vi.fn(),
  subscribe: vi.fn(),
  refund: vi.fn(),
  deleteGroup: vi.fn(),
  createGiveaway: vi.fn(),
  giveaway: vi.fn(),
  enterGiveaway: vi.fn(),
  withdrawGiveaway: vi.fn(),
  claimGiveaway: vi.fn(),
  cancelGiveaway: vi.fn(),
  runGiveawayEarly: vi.fn(),
  createPoll: vi.fn(),
  poll: vi.fn(),
  votePoll: vi.fn(),
  pollCsv: vi.fn(),
  createEvent: vi.fn(),
  event: vi.fn(),
  rsvpEvent: vi.fn(),
  cancelEvent: vi.fn(),
  eventCsv: vi.fn(),
  getModSettings: vi.fn(),
  updateModSettings: vi.fn(),
  setLockdown: vi.fn(),
  verifyMember: vi.fn(),
  getGroupRules: vi.fn(),
  getModLog: vi.fn(),
  listFaq: vi.fn(),
  createFaq: vi.fn(),
  deleteFaq: vi.fn(),
  getAnalytics: vi.fn(),
  createScheduledPost: vi.fn(),
  listScheduledPosts: vi.fn(),
  deleteScheduledPost: vi.fn(),
  updateMonetizationSettings: vi.fn(),
  getMembership: vi.fn(),
  buyMembership: vi.fn(),
  revokeMembership: vi.fn(),
  getInvites: vi.fn(),
  endInviteContest: vi.fn(),
  setMyLanguage: vi.fn(),
  myData: vi.fn(),
  myGroups: vi.fn(),
  publicResult: vi.fn(),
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

vi.mock('./api', () => ({
  api: mockApi,
  ApiError: MockApiError,
}));

const GROUP_ID = -100123;

const DASHBOARD = {
  group: {
    id: GROUP_ID,
    title: 'Test Group',
    plan: 'free',
    defaultLanguage: 'en',
    timezone: 'UTC',
    subscriptionEndsAt: null,
    onTrial: false,
    isAdmin: true,
  },
  tools: [
    {
      kind: 'giveaway',
      id: 1,
      title: 'New Year giveaway',
      status: 'active',
      deadlineAt: '2027-01-01T12:00:00.000Z',
      publicToken: 'tok-giveaway-1',
    },
    {
      kind: 'poll',
      id: 2,
      title: 'Best day?',
      status: 'active',
      deadlineAt: '2027-01-02T12:00:00.000Z',
      publicToken: 'tok-poll-2',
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
  paidMembershipEnabled: false,
  membershipPriceStars: 50,
  membershipDays: 30,
  inviteContestEnabled: false,
  inviteContestEndsAt: null,
};

const SUBSCRIPTION = {
  plan: 'free',
  onTrial: false,
  subscriptionEndsAt: null,
  trialEndsAt: null,
  priceStars: 150,
};

const GIVEAWAY_DETAIL = {
  giveaway: {
    id: 1,
    groupId: GROUP_ID,
    title: 'New Year giveaway',
    description: 'A $50 gift card',
    winnerCount: 1,
    reserveCount: 1,
    deadlineAt: '2027-01-01T12:00:00.000Z',
    requiredChannels: [],
    minMembershipDays: 0,
    excludeRecentWinners: false,
    seedCommitment: 'aabbccddeeff00112233445566778899',
    seed: '',
    status: 'active',
    winnerIds: [],
    reserveIds: [],
    drawnAt: null,
    listHash: null,
    publicToken: 'tok-giveaway-1',
    cancelReason: null,
    createdBy: 111,
    createdAt: '2026-12-05T00:00:00.000Z',
  },
  entries: [
    {
      giveawayId: 1,
      userId: 111,
      firstName: 'Alice',
      username: null,
      enteredAt: '2026-12-05T01:00:00.000Z',
      status: 'valid',
      ineligibleReason: null,
      claimedAt: null,
      prizeRole: null,
    },
  ],
  myEntry: null,
  eligibleCount: 1,
};

const PUBLIC_GIVEAWAY = {
  kind: 'giveaway',
  title: 'New Year giveaway',
  status: 'drawn',
  commitmentHash: 'aabbccddeeff00112233445566778899',
  listHash: '11223344556677889900aabbccddeeff',
  revealedSeed: 'deadbeef0123456789',
  winners: [{ firstName: 'Alice' }],
  reserves: [{ firstName: 'Bob' }],
  branding: true,
};

const ANALYTICS = {
  messagesPerDay: [{ day: '2026-12-05', count: 12 }],
  topMembers: [{ userId: 111, firstName: 'Alice', count: 15 }],
  busyHours: [{ hour: 10, count: 9 }],
  inactive: [],
  membersJoined: 3,
};

function goTo(url: string): void {
  window.history.pushState({}, '', url);
}

function setDefaultMocks(): void {
  mockApi.dashboard.mockResolvedValue(DASHBOARD);
  mockApi.getModSettings.mockResolvedValue({ ...MOD_SETTINGS });
  mockApi.listFaq.mockResolvedValue({ rules: [] });
  mockApi.getModLog.mockResolvedValue({ entries: [] });
  mockApi.verifyMember.mockResolvedValue({ verified: true });
  mockApi.subscription.mockResolvedValue(SUBSCRIPTION);
  mockApi.giveaway.mockResolvedValue(GIVEAWAY_DETAIL);
  mockApi.publicResult.mockResolvedValue(PUBLIC_GIVEAWAY);
  mockApi.getAnalytics.mockResolvedValue(ANALYTICS);
  mockApi.getMembership.mockResolvedValue({ active: false, expiresAt: null });
  mockApi.getInvites.mockResolvedValue({ leaders: [], contest: null });
  mockApi.listScheduledPosts.mockResolvedValue({ posts: [] });
  mockApi.setMyLanguage.mockResolvedValue({ ok: true });
  mockApi.myGroups.mockResolvedValue({
    groups: [{ id: GROUP_ID, title: 'Test Group', plan: 'free', defaultLanguage: 'en' }],
  });
  mockApi.setGroupLanguage.mockResolvedValue({
    id: GROUP_ID,
    title: 'Test Group',
    defaultLanguage: 'en',
    timezone: 'UTC',
    plan: 'free',
    subscriptionEndsAt: null,
    trialEndsAt: null,
    status: 'active',
    createdAt: '2026-12-01T00:00:00.000Z',
  });
}

describe('dashboard', () => {
  beforeEach(() => {
    localStorage.clear();
    goTo(`/?groupId=${GROUP_ID}`);
    vi.clearAllMocks();
    setDefaultMocks();
  });

  afterEach(() => {
    goTo('/');
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders the group, plan and tool cards from the API', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      expect(screen.getByText('Free')).toBeTruthy();
      expect(screen.getByText('New Year giveaway')).toBeTruthy();
      expect(screen.getByText('Best day?')).toBeTruthy();
      expect(screen.getByText('New giveaway')).toBeTruthy();
      expect(screen.getByText('New poll or quiz')).toBeTruthy();
      expect(screen.getByText('New event')).toBeTruthy();
      expect(
        mockApi.dashboard,
      ).toHaveBeenCalledWith(GROUP_ID);
    } finally {
      unmount();
    }
  });

  it('shows a localized message (never the raw code) on a 403', async () => {
    mockApi.dashboard.mockRejectedValue(new MockApiError(403, 'not_admin'));
    const { unmount } = render(<App />);
    try {
      expect(
        await screen.findByText('Only a group admin can do that.'),
      ).toBeTruthy();
      expect(screen.queryByText('not_admin')).toBeNull();
    } finally {
      unmount();
    }
  });

  it('opens the giveaway form and rejects an empty title', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      fireEvent.click(screen.getByText('New giveaway'));
      await screen.findByText('New giveaway', { selector: 'h1' });
      // Title left empty + deadline in the past: client validation fails.
      // fireEvent.submit bypasses native `required` blocking so the
      // form's own validation runs, as it would on a real submit.
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
      expect(
        await screen.findByText('Please check the fields and try again.'),
      ).toBeTruthy();
      expect(mockApi.createGiveaway).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('opens the poll form and rejects empty options', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      fireEvent.click(screen.getByText('New poll or quiz'));
      await screen.findByText('New poll or quiz', { selector: 'h1' });
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
      expect(
        await screen.findByText('Please check the fields and try again.'),
      ).toBeTruthy();
      expect(mockApi.createPoll).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('opens the event form and rejects a start time in the past', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      fireEvent.click(screen.getByText('New event'));
      await screen.findByText('New event', { selector: 'h1' });
      fireEvent.change(screen.getByPlaceholderText('e.g. Community call'), {
        target: { value: 'Community call' },
      });
      const dateInput = document.querySelector(
        'input[type="datetime-local"]',
      ) as HTMLInputElement;
      fireEvent.change(dateInput, { target: { value: '2020-01-01T10:00' } });
      fireEvent.click(screen.getByText('Create'));
      expect(
        await screen.findByText('Please check the fields and try again.'),
      ).toBeTruthy();
      expect(mockApi.createEvent).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('opens a giveaway detail and enters it', async () => {
    const entered = {
      ...GIVEAWAY_DETAIL,
      entries: GIVEAWAY_DETAIL.entries,
      myEntry: {
        giveawayId: 1,
        userId: 999,
        firstName: 'Me',
        username: null,
        enteredAt: '2026-12-05T02:00:00.000Z',
        status: 'valid',
        ineligibleReason: null,
        claimedAt: null,
        prizeRole: null,
      },
      eligibleCount: 2,
    };
    mockApi.enterGiveaway.mockResolvedValue(entered);
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      fireEvent.click(screen.getByText('New Year giveaway'));
      await screen.findByText('A $50 gift card');
      // The commitment hash is published before the draw.
      expect(
        screen.getByText('aabbccddeeff00112233445566778899'),
      ).toBeTruthy();
      fireEvent.click(screen.getByText('Enter giveaway'));
      await screen.findByText(/You are in!/);
      expect(mockApi.enterGiveaway).toHaveBeenCalledWith(1);
    } finally {
      unmount();
    }
  });

  it('shows the More tools section with the mod cards (no verify card)', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      expect(screen.getByText('More tools')).toBeTruthy();
      expect(screen.getByText('Anti-spam & moderation')).toBeTruthy();
      expect(screen.getByText('Welcome & rules')).toBeTruthy();
      expect(screen.getByText('FAQ auto-replies')).toBeTruthy();
      expect(screen.getByText('Moderation log')).toBeTruthy();
      expect(screen.queryByText('Member verification')).toBeNull();
    } finally {
      unmount();
    }
  });

  it('opens mod settings from the dashboard and saves them', async () => {
    mockApi.updateModSettings.mockImplementation(async (_gid, body) => ({
      ...MOD_SETTINGS,
      ...body,
    }));
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      fireEvent.click(screen.getByText('Anti-spam & moderation'));
      await screen.findByText('Anti-spam & moderation', { selector: 'h1' });
      expect(mockApi.getModSettings).toHaveBeenCalledWith(GROUP_ID);
      fireEvent.click(screen.getByText('Enable anti-spam'));
      fireEvent.click(screen.getByText('Save'));
      await screen.findByText('Settings saved.');
      expect(mockApi.updateModSettings).toHaveBeenCalledWith(
        GROUP_ID,
        expect.objectContaining({ antiSpamEnabled: true }),
      );
    } finally {
      unmount();
    }
  });

  it('opens the FAQ manager and the moderation log from the dashboard', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      fireEvent.click(screen.getByText('FAQ auto-replies'));
      await screen.findByText('FAQ auto-replies', { selector: 'h1' });
      expect(mockApi.listFaq).toHaveBeenCalledWith(GROUP_ID);
      fireEvent.click(screen.getByText('Back'));
      await screen.findByText('Test Group');
      fireEvent.click(screen.getByText('Moderation log'));
      await screen.findByText('Moderation log', { selector: 'h1' });
      expect(mockApi.getModLog).toHaveBeenCalledWith(GROUP_ID);
      expect(screen.getByText('No moderation events yet.')).toBeTruthy();
    } finally {
      unmount();
    }
  });

  it('switching language flips direction and persists the choice', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      const selects = screen.getAllByLabelText('Language');
      fireEvent.change(selects[0], { target: { value: 'fa' } });
      expect(
        await screen.findByRole('heading', { level: 1, name: 'ابزار ادمین' }),
      ).toBeTruthy();
      expect(document.querySelector('.app')?.getAttribute('dir')).toBe('rtl');
      expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('fa');
    } finally {
      unmount();
    }
  });

  it('shows the four growth tools with Pro badges in More tools', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      expect(screen.getByText('More tools')).toBeTruthy();
      for (const title of [
        'Analytics',
        'Scheduled announcements',
        'Paid membership',
        'Invites & referrals',
      ]) {
        expect(screen.getByText(title)).toBeTruthy();
      }
      // One Pro badge per growth card (the group itself is on Free).
      expect(screen.getAllByText('Pro')).toHaveLength(4);
    } finally {
      unmount();
    }
  });

  it('opens analytics from the More tools card', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Test Group');
      fireEvent.click(screen.getByText('Analytics'));
      await screen.findByText('Most active members');
      expect(mockApi.getAnalytics).toHaveBeenCalledWith(GROUP_ID, 7);
      expect(screen.getByText('Alice')).toBeTruthy();
    } finally {
      unmount();
    }
  });
});

describe('public result page', () => {
  beforeEach(() => {
    localStorage.clear();
    goTo('/r/abc123token');
    vi.clearAllMocks();
    setDefaultMocks();
  });

  afterEach(() => {
    goTo('/');
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('renders a giveaway result without auth: winners, hashes, verify note', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Giveaway result');
      expect(screen.getByText('New Year giveaway')).toBeTruthy();
      expect(screen.getByText('Alice')).toBeTruthy();
      expect(screen.getByText('Bob')).toBeTruthy();
      expect(
        screen.getByText('aabbccddeeff00112233445566778899'),
      ).toBeTruthy();
      expect(screen.getByText('deadbeef0123456789')).toBeTruthy();
      expect(
        screen.getByText(
          'Anyone can verify this draw: hash the revealed seed and re-run the shuffle on the frozen participant list.',
        ),
      ).toBeTruthy();
      expect(mockApi.publicResult).toHaveBeenCalledWith('abc123token');
      expect(mockApi.dashboard).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('shows a localized message when the token is unknown', async () => {
    mockApi.publicResult.mockRejectedValue(new MockApiError(404, 'not_found'));
    const { unmount } = render(<App />);
    try {
      expect(await screen.findByText('Not found.')).toBeTruthy();
    } finally {
      unmount();
    }
  });
});

describe('member verification deep link', () => {
  beforeEach(() => {
    localStorage.clear();
    goTo('/?tgWebAppStartParam=verify_-100123');
    vi.clearAllMocks();
    setDefaultMocks();
  });

  afterEach(() => {
    goTo('/');
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('opens the verify view and verifies on tap', async () => {
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Member verification');
      fireEvent.click(screen.getByText('I’m not a bot'));
      await screen.findByText('Verified — you can now send messages in the group.');
      expect(mockApi.verifyMember).toHaveBeenCalledWith(GROUP_ID);
      expect(mockApi.dashboard).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('shows a note when the member was never restricted', async () => {
    mockApi.verifyMember.mockResolvedValue({ verified: false });
    const { unmount } = render(<App />);
    try {
      await screen.findByText('Member verification');
      fireEvent.click(screen.getByText('I’m not a bot'));
      expect(
        await screen.findByText(
          'You were not restricted for verification, so there is nothing to verify.',
        ),
      ).toBeTruthy();
    } finally {
      unmount();
    }
  });
});

describe('membership deep link', () => {
  beforeEach(() => {
    localStorage.clear();
    goTo(`/?tgWebAppStartParam=membership_${GROUP_ID}`);
    vi.clearAllMocks();
    setDefaultMocks();
  });

  afterEach(() => {
    goTo('/');
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('opens the membership view for a member (not the dashboard)', async () => {
    mockApi.dashboard.mockResolvedValue({
      ...DASHBOARD,
      group: { ...DASHBOARD.group, isAdmin: false },
    });
    const { unmount } = render(<App />);
    try {
      expect(await screen.findByText('Your membership')).toBeTruthy();
      expect(screen.getByText('Buy membership')).toBeTruthy();
      expect(mockApi.getMembership).toHaveBeenCalledWith(GROUP_ID);
      expect(mockApi.dashboard).toHaveBeenCalledWith(GROUP_ID);
    } finally {
      unmount();
    }
  });
});

describe('no route', () => {
  beforeEach(() => {
    localStorage.clear();
    goTo('/');
    vi.clearAllMocks();
    setDefaultMocks();
  });

  afterEach(() => {
    goTo('/');
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('shows the welcome screen + group picker when opened without a group or tool', async () => {
    const { unmount } = render(<App />);
    try {
      expect(
        await screen.findByText(
          'Hi! Add me to a group as an admin and I will run giveaways, polls and events for you. Open the dashboard to start.',
        ),
      ).toBeTruthy();
      expect(await screen.findByText('Your groups')).toBeTruthy();
      expect(screen.getByText('Test Group')).toBeTruthy();
      expect(mockApi.myGroups).toHaveBeenCalled();
      expect(mockApi.dashboard).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('picking a group opens its dashboard', async () => {
    const { unmount } = render(<App />);
    try {
      fireEvent.click(await screen.findByText('Test Group'));
      await screen.findByText('New Year giveaway');
      expect(mockApi.dashboard).toHaveBeenCalledWith(GROUP_ID);
    } finally {
      unmount();
    }
  });

  it('picker shows an empty state when the user administers no groups', async () => {
    mockApi.myGroups.mockResolvedValue({ groups: [] });
    const { unmount } = render(<App />);
    try {
      expect(
        await screen.findByText(
          'No groups yet. Add me to a group as an admin and it will show up here.',
        ),
      ).toBeTruthy();
    } finally {
      unmount();
    }
  });

  it('picker shows a localized error (never the raw code) when loading fails', async () => {
    mockApi.myGroups.mockRejectedValue(new MockApiError(0, 'network'));
    const { unmount } = render(<App />);
    try {
      expect(
        await screen.findByText('Something went wrong. Please try again.'),
      ).toBeTruthy();
      expect(screen.queryByText('network')).toBeNull();
    } finally {
      unmount();
    }
  });
});
