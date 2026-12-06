/**
 * Mod tools tests (tools 1, 2, 7): ModSettings validates the same
 * limits as the server and PUTs the row, FaqManager creates/deletes
 * rules, ModLog renders entries, VerifyView posts the verification.
 *
 * The API module is mocked — no network, no Telegram WebApp. The
 * server routes for these tools do not exist on this branch, so every
 * test goes through the mocked api layer.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FaqManager } from './FaqManager';
import { ModLog } from './ModLog';
import { ModSettings } from './ModSettings';
import { VerifyView } from './VerifyView';

const mockApi = vi.hoisted(() => ({
  getModSettings: vi.fn(),
  updateModSettings: vi.fn(),
  setLockdown: vi.fn(),
  verifyMember: vi.fn(),
  getGroupRules: vi.fn(),
  getModLog: vi.fn(),
  listFaq: vi.fn(),
  createFaq: vi.fn(),
  deleteFaq: vi.fn(),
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
const noop = (): void => undefined;

const SETTINGS = {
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

const FAQ_RULES = [
  {
    id: 1,
    groupId: GROUP_ID,
    keywords: ['price', 'cost'],
    reply: 'Membership is 50 Stars a month.',
    createdBy: 111,
    createdAt: '2026-12-05T00:00:00.000Z',
  },
];

const LOG_ENTRIES = [
  {
    id: 1,
    groupId: GROUP_ID,
    actorUserId: 111,
    action: 'delete',
    targetUserId: 222,
    detail: 'Banned word: spam',
    createdAt: '2026-12-05T10:00:00.000Z',
  },
  {
    id: 2,
    groupId: GROUP_ID,
    actorUserId: 111,
    action: 'lockdown',
    targetUserId: null,
    detail: 'Lockdown enabled',
    createdAt: '2026-12-05T11:00:00.000Z',
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockApi.getModSettings.mockResolvedValue({ ...SETTINGS });
  mockApi.updateModSettings.mockImplementation(async (_gid, body) => ({
    ...SETTINGS,
    ...body,
  }));
  mockApi.setLockdown.mockImplementation(async (_gid, enabled) => ({
    ...SETTINGS,
    lockdown: enabled,
  }));
  mockApi.verifyMember.mockResolvedValue({ verified: true });
  mockApi.listFaq.mockResolvedValue({ rules: FAQ_RULES });
  mockApi.createFaq.mockImplementation(async (_gid, body) => ({
    id: 2,
    groupId: GROUP_ID,
    keywords: body.keywords,
    reply: body.reply,
    createdBy: 111,
    createdAt: '2026-12-05T12:00:00.000Z',
  }));
  mockApi.deleteFaq.mockResolvedValue({ ok: true });
  mockApi.getModLog.mockResolvedValue({ entries: LOG_ENTRIES });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ModSettings', () => {
  it('renders the loaded settings', async () => {
    const { unmount } = render(
      <ModSettings groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('Anti-spam & moderation');
      expect(screen.getByText('Welcome & rules')).toBeTruthy();
      expect(screen.getByText('Banned words')).toBeTruthy();
      expect(mockApi.getModSettings).toHaveBeenCalledWith(GROUP_ID);
    } finally {
      unmount();
    }
  });

  it('rejects an out-of-range flood limit without calling the API', async () => {
    const { unmount } = render(
      <ModSettings groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('Anti-spam & moderation');
      fireEvent.change(screen.getByLabelText('Flood limit (messages)'), {
        target: { value: '0' },
      });
      // fireEvent.submit bypasses native `min` blocking so the form's
      // own validation runs, as the existing form tests do.
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
      expect(
        await screen.findByText('Please check the fields and try again.'),
      ).toBeTruthy();
      expect(mockApi.updateModSettings).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('saves valid settings and shows the saved note', async () => {
    const { unmount } = render(
      <ModSettings groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('Anti-spam & moderation');
      fireEvent.click(screen.getByText('Enable anti-spam'));
      fireEvent.click(screen.getByText('Save'));
      await screen.findByText('Settings saved.');
      expect(mockApi.updateModSettings).toHaveBeenCalledWith(
        GROUP_ID,
        expect.objectContaining({ antiSpamEnabled: true, floodMaxMessages: 5 }),
      );
    } finally {
      unmount();
    }
  });

  it('adds a banned word and includes it in the save', async () => {
    const { unmount } = render(
      <ModSettings groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('Anti-spam & moderation');
      fireEvent.change(screen.getByPlaceholderText('Word or phrase'), {
        target: { value: 'spam' },
      });
      fireEvent.click(screen.getByText('Add word'));
      expect(screen.getByText('spam')).toBeTruthy();
      fireEvent.click(screen.getByText('Save'));
      await screen.findByText('Settings saved.');
      expect(mockApi.updateModSettings).toHaveBeenCalledWith(
        GROUP_ID,
        expect.objectContaining({ bannedWords: ['spam'] }),
      );
    } finally {
      unmount();
    }
  });

  it('toggles lockdown immediately via its own endpoint', async () => {
    const { unmount } = render(
      <ModSettings groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('Anti-spam & moderation');
      fireEvent.click(screen.getByText('Turn lockdown on'));
      await screen.findByText('Lockdown is on — only admins can send messages.');
      expect(mockApi.setLockdown).toHaveBeenCalledWith(GROUP_ID, true);
      expect(mockApi.updateModSettings).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('shows a localized message (never the raw code) on a server error', async () => {
    mockApi.getModSettings.mockRejectedValue(new MockApiError(403, 'not_admin'));
    const { unmount } = render(
      <ModSettings groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      expect(await screen.findByText('Only a group admin can do that.')).toBeTruthy();
      expect(screen.queryByText('not_admin')).toBeNull();
    } finally {
      unmount();
    }
  });
});

describe('FaqManager', () => {
  it('lists rules and shows the free-plan limit note', async () => {
    const { unmount } = render(
      <FaqManager groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('FAQ auto-replies');
      expect(screen.getByText('price, cost')).toBeTruthy();
      expect(screen.getByText('Membership is 50 Stars a month.')).toBeTruthy();
      expect(screen.getByText('Free plan: up to 10 rules per group.')).toBeTruthy();
    } finally {
      unmount();
    }
  });

  it('creates a rule from comma-separated keywords', async () => {
    const { unmount } = render(
      <FaqManager groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('FAQ auto-replies');
      fireEvent.change(screen.getByPlaceholderText('price, cost'), {
        target: { value: 'hello, hi' },
      });
      fireEvent.change(screen.getByPlaceholderText('The answer the bot sends…'), {
        target: { value: 'Hello there!' },
      });
      fireEvent.click(screen.getByText('Add rule'));
      await screen.findByText('Rule added.');
      expect(mockApi.createFaq).toHaveBeenCalledWith(GROUP_ID, {
        keywords: ['hello', 'hi'],
        reply: 'Hello there!',
      });
      expect(screen.getByText('hello, hi')).toBeTruthy();
    } finally {
      unmount();
    }
  });

  it('rejects a rule with no keywords without calling the API', async () => {
    const { unmount } = render(
      <FaqManager groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('FAQ auto-replies');
      fireEvent.change(screen.getByPlaceholderText('The answer the bot sends…'), {
        target: { value: 'Hello there!' },
      });
      // fireEvent.submit bypasses native `required` blocking so the
      // form's own validation runs, as the existing form tests do.
      fireEvent.submit(document.querySelector('form') as HTMLFormElement);
      expect(
        await screen.findByText('Please check the fields and try again.'),
      ).toBeTruthy();
      expect(mockApi.createFaq).not.toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  it('deletes a rule', async () => {
    const { unmount } = render(
      <FaqManager groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      await screen.findByText('FAQ auto-replies');
      fireEvent.click(screen.getByLabelText('Delete'));
      await screen.findByText('Rule deleted.');
      expect(mockApi.deleteFaq).toHaveBeenCalledWith(GROUP_ID, 1);
      expect(screen.queryByText('price, cost')).toBeNull();
    } finally {
      unmount();
    }
  });

  it('shows the empty state when there are no rules', async () => {
    mockApi.listFaq.mockResolvedValue({ rules: [] });
    const { unmount } = render(
      <FaqManager groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      expect(await screen.findByText('No FAQ rules yet.')).toBeTruthy();
    } finally {
      unmount();
    }
  });
});

describe('ModLog', () => {
  it('renders entries with action, actor, target and time', async () => {
    const { unmount } = render(
      <ModLog groupId={GROUP_ID} lang="en" timezone="UTC" onBack={noop} />,
    );
    try {
      await screen.findByText('Moderation log');
      expect(screen.getByText('delete')).toBeTruthy();
      expect(screen.getByText('Banned word: spam')).toBeTruthy();
      // Actor and target share one span ("User 111 → User 222"), so
      // match by regex rather than exact text.
      expect(screen.getAllByText(/User 111/)).toHaveLength(2);
      expect(screen.getByText(/User 222/)).toBeTruthy();
      expect(screen.getByText('Lockdown enabled')).toBeTruthy();
      expect(screen.getByText(/No target/)).toBeTruthy();
    } finally {
      unmount();
    }
  });

  it('shows the empty state when there are no entries', async () => {
    mockApi.getModLog.mockResolvedValue({ entries: [] });
    const { unmount } = render(
      <ModLog groupId={GROUP_ID} lang="en" timezone="UTC" onBack={noop} />,
    );
    try {
      expect(await screen.findByText('No moderation events yet.')).toBeTruthy();
    } finally {
      unmount();
    }
  });
});

describe('VerifyView', () => {
  it('verifies the member and shows the success state', async () => {
    const { unmount } = render(
      <VerifyView groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
      fireEvent.click(screen.getByText('I’m not a bot'));
      await screen.findByText('Verified — you can now send messages in the group.');
      expect(mockApi.verifyMember).toHaveBeenCalledWith(GROUP_ID);
      expect(screen.queryByText('I’m not a bot')).toBeNull();
    } finally {
      unmount();
    }
  });

  it('shows a note when the member was never restricted', async () => {
    mockApi.verifyMember.mockResolvedValue({ verified: false });
    const { unmount } = render(
      <VerifyView groupId={GROUP_ID} lang="en" onBack={noop} />,
    );
    try {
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
