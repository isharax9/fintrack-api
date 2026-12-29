import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    refreshSession: {
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  comparePassword: vi.fn(),
  hashPassword: vi.fn(),
}));

vi.mock('../../config/db', () => ({ prisma: mocks.prisma }));
vi.mock('../../utils/hash', () => ({
  comparePassword: mocks.comparePassword,
  hashPassword: mocks.hashPassword,
}));

describe('user service security', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (cb) => cb(mocks.prisma));
  });

  it('revokes all active refresh sessions inside a transaction when changing password', async () => {
    const userService = await import('./user.service');
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: 'user_1',
      password: 'old-hashed-password',
    });
    mocks.comparePassword.mockResolvedValue(true);
    mocks.hashPassword.mockResolvedValue('new-hashed-password');

    await userService.changePassword('user_1', 'oldPass123', 'newPass456');

    expect(mocks.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mocks.prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user_1' },
      data: { password: 'new-hashed-password' },
    });
    expect(mocks.prisma.refreshSession.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user_1', revokedAt: null },
      data: expect.objectContaining({
        revokedAt: expect.any(Date),
        revokeReason: 'PASSWORD_CHANGE',
      }),
    });
  });

  it('does not update password or revoke sessions if current password is invalid', async () => {
    const userService = await import('./user.service');
    mocks.prisma.user.findUnique.mockResolvedValue({
      id: 'user_1',
      password: 'old-hashed-password',
    });
    mocks.comparePassword.mockResolvedValue(false);

    await expect(
      userService.changePassword('user_1', 'wrongPass', 'newPass456'),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: 'BAD_REQUEST',
    });

    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.prisma.refreshSession.updateMany).not.toHaveBeenCalled();
  });
});
