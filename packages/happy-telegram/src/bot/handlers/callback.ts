import type { Context } from 'grammy';
import type { SessionManager } from '../../services/sessionManager.js';
import type { UserStore } from '../../services/userStore.js';
import type { HappySocket } from '../../api/socket.js';
import { formatSessionName, relativeTime } from '../../utils/telegram.js';
import { InlineKeyboard } from 'grammy';
import { log } from '../../utils/log.js';

export function callbackHandler(
    sessionManager: SessionManager,
    userStore: UserStore,
    socket: HappySocket,
) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        const data = ctx.callbackQuery?.data;
        if (!userId || !data) return;

        try {
            // --- Session selection ---
            if (data.startsWith('session:select:')) {
                const sessionId = data.replace('session:select:', '');
                await handleSessionSelect(ctx, userId, sessionId, sessionManager, userStore);
                return;
            }

            // --- Session deletion ---
            if (data.startsWith('session:delete:')) {
                const sessionId = data.replace('session:delete:', '');
                if (sessionId === 'cancel') {
                    await ctx.editMessageText('❌ Deletion cancelled.');
                    await ctx.answerCallbackQuery();
                    return;
                }
                await handleSessionDelete(ctx, userId, sessionId, sessionManager);
                return;
            }

            // --- Permission responses ---
            if (data.startsWith('permission:')) {
                const parts = data.split(':');
                // permission:accept:sessionId:permissionId or permission:deny:sessionId:permissionId
                if (parts.length >= 4) {
                    const decision = parts[1] as 'accept' | 'deny';
                    const sessionId = parts[2];
                    const permissionId = parts[3];
                    await handlePermissionResponse(ctx, userId, sessionId, permissionId, decision, socket, sessionManager, userStore);
                    return;
                }
            }

            // --- Pagination ---
            if (data.startsWith('page:sessions:')) {
                const offset = parseInt(data.replace('page:sessions:', ''));
                await handleSessionsPagination(ctx, userId, offset, sessionManager, userStore);
                return;
            }

            // --- Settings ---
            if (data.startsWith('settings:')) {
                await handleSettings(ctx, userId, data, userStore);
                return;
            }

            await ctx.answerCallbackQuery({ text: 'Unknown action' });
        } catch (error) {
            log.error(`Callback error for user ${userId}:`, error);
            await ctx.answerCallbackQuery({ text: '❌ An error occurred' });
        }
    };
}

async function handleSessionSelect(
    ctx: Context,
    userId: number,
    sessionId: string,
    sessionManager: SessionManager,
    userStore: UserStore,
) {
    const session = await sessionManager.getSession(userId, sessionId);
    if (!session) {
        await ctx.answerCallbackQuery({ text: 'Session not found' });
        return;
    }

    sessionManager.setActiveSession(userId, sessionId);

    const name = formatSessionName(
        session.metadata as Record<string, unknown>,
        session.id,
    );

    await ctx.editMessageText(
        `✅ Active session: <b>${escapeHtml(name)}</b>\n\nSend a message to chat with the agent.`,
        { parse_mode: 'HTML' }
    );
    await ctx.answerCallbackQuery({ text: `Selected: ${name}` });
}

async function handleSessionDelete(
    ctx: Context,
    userId: number,
    sessionId: string,
    sessionManager: SessionManager,
) {
    try {
        await sessionManager.deleteSession(userId, sessionId);
        await ctx.editMessageText('✅ Session deleted.');
        await ctx.answerCallbackQuery({ text: 'Session deleted' });
    } catch {
        await ctx.editMessageText('❌ Failed to delete session.');
        await ctx.answerCallbackQuery({ text: 'Deletion failed' });
    }
}

async function handlePermissionResponse(
    ctx: Context,
    userId: number,
    sessionId: string,
    permissionId: string,
    decision: 'accept' | 'deny',
    socket: HappySocket,
    sessionManager: SessionManager,
    userStore: UserStore,
) {
    const credentials = userStore.getCredentials(userId);
    if (!credentials) {
        await ctx.answerCallbackQuery({ text: 'Not authenticated' });
        return;
    }

    const session = await sessionManager.getSession(userId, sessionId);
    if (!session) {
        await ctx.answerCallbackQuery({ text: 'Session not found' });
        return;
    }

    try {
        const mappedDecision = decision === 'accept' ? 'approved' : 'denied';
        await socket.respondToPermission(sessionId, credentials, session, permissionId, mappedDecision);

        const emoji = decision === 'accept' ? '✅' : '❌';
        const label = decision === 'accept' ? 'Approved' : 'Denied';

        await ctx.editMessageText(
            `${emoji} Permission <b>${label}</b>`,
            { parse_mode: 'HTML' }
        );
        await ctx.answerCallbackQuery({ text: label });
    } catch (error) {
        log.error('Permission response error:', error);
        await ctx.answerCallbackQuery({ text: 'Failed to respond' });
    }
}

async function handleSessionsPagination(
    ctx: Context,
    userId: number,
    offset: number,
    sessionManager: SessionManager,
    userStore: UserStore,
) {
    const sessions = userStore.getCachedSessions(userId);
    const activeId = userStore.getActiveSessionId(userId);
    const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);
    const page = sorted.slice(offset, offset + 10);

    const keyboard = new InlineKeyboard();
    for (const session of page) {
        const name = formatSessionName(
            session.metadata as Record<string, unknown>,
            session.id,
        );
        const isActive = session.id === activeId;
        const indicator = isActive ? '● ' : '';
        const time = relativeTime(session.updatedAt);
        const status = session.active ? '🟢' : '⚪';

        keyboard.text(
            `${status} ${indicator}${name} (${time})`,
            `session:select:${session.id}`
        ).row();
    }

    if (offset > 0) {
        keyboard.text('⬅️ Previous', `page:sessions:${Math.max(0, offset - 10)}`);
    }
    if (offset + 10 < sorted.length) {
        keyboard.text('➡️ Next', `page:sessions:${offset + 10}`);
    }

    await ctx.editMessageReplyMarkup({ reply_markup: keyboard });
    await ctx.answerCallbackQuery();
}

async function handleSettings(
    ctx: Context,
    userId: number,
    data: string,
    userStore: UserStore,
) {
    const action = data.replace('settings:', '');

    switch (action) {
        case 'notifications': {
            const user = userStore.getUser(userId);
            if (!user) break;
            const current = user.settings.notifications !== false;
            userStore.updateSettings(userId, { notifications: !current });
            await ctx.answerCallbackQuery({
                text: `Notifications ${!current ? 'enabled' : 'disabled'}`,
            });

            // Re-render settings
            const keyboard = new InlineKeyboard()
                .text(`Permission: ${user.settings.permissionMode || 'default'}`, 'settings:permission').row()
                .text(`Notifications: ${!current ? 'ON' : 'OFF'}`, 'settings:notifications').row()
                .text('🔓 Unlink Account', 'settings:unlink').row();

            await ctx.editMessageText(
                `⚙️ <b>Settings</b>\n\n`
                + `<b>Permission mode:</b> ${user.settings.permissionMode || 'default'}\n`
                + `<b>Notifications:</b> ${!current ? 'ON' : 'OFF'}\n`,
                { parse_mode: 'HTML', reply_markup: keyboard }
            );
            break;
        }

        case 'permission': {
            const keyboard = new InlineKeyboard()
                .text('Default', 'settings:perm:default').row()
                .text('Accept Edits', 'settings:perm:acceptEdits').row()
                .text('Bypass Permissions', 'settings:perm:bypassPermissions').row()
                .text('Plan Mode', 'settings:perm:plan').row();

            await ctx.editMessageText(
                '🔐 <b>Select Permission Mode</b>',
                { parse_mode: 'HTML', reply_markup: keyboard }
            );
            await ctx.answerCallbackQuery();
            break;
        }

        case 'unlink': {
            const keyboard = new InlineKeyboard()
                .text('✅ Yes, unlink', 'settings:unlink:confirm')
                .text('❌ Cancel', 'settings:unlink:cancel');

            await ctx.editMessageText(
                '⚠️ Are you sure you want to unlink your account?',
                { reply_markup: keyboard }
            );
            await ctx.answerCallbackQuery();
            break;
        }

        case 'unlink:confirm': {
            userStore.unlinkUser(userId);
            await ctx.editMessageText('✅ Account unlinked. Use /start to link again.');
            await ctx.answerCallbackQuery({ text: 'Account unlinked' });
            break;
        }

        case 'unlink:cancel': {
            await ctx.editMessageText('❌ Unlink cancelled.');
            await ctx.answerCallbackQuery();
            break;
        }

        default: {
            // Handle permission mode selection: settings:perm:{mode}
            if (action.startsWith('perm:')) {
                const mode = action.replace('perm:', '');
                userStore.updateSettings(userId, { permissionMode: mode });
                await ctx.editMessageText(`✅ Permission mode set to <b>${mode}</b>`, { parse_mode: 'HTML' });
                await ctx.answerCallbackQuery({ text: `Mode: ${mode}` });
            }
            break;
        }
    }
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
