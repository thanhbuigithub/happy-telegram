import type { Context } from 'grammy';
import { InlineKeyboard } from 'grammy';
import type { SessionManager } from '../../services/sessionManager.js';
import type { UserStore } from '../../services/userStore.js';
import { formatSessionName } from '../../utils/telegram.js';

export function deleteCommand(
    sessionManager: SessionManager,
    userStore: UserStore,
) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        if (!userId) return;

        const activeId = userStore.getActiveSessionId(userId);
        if (!activeId) {
            await ctx.reply('No active session to delete. Use /sessions to select one first.');
            return;
        }

        const session = await sessionManager.getSession(userId, activeId);
        if (!session) {
            await ctx.reply('Active session not found. Use /sessions to refresh.');
            return;
        }

        const name = formatSessionName(
            session.metadata as Record<string, unknown>,
            session.id,
        );

        const keyboard = new InlineKeyboard()
            .text('✅ Yes, delete', `session:delete:${session.id}`)
            .text('❌ Cancel', 'session:delete:cancel');

        await ctx.reply(
            `⚠️ Delete session <b>${escapeHtml(name)}</b>?\n\nThis action cannot be undone.`,
            {
                parse_mode: 'HTML',
                reply_markup: keyboard,
            }
        );
    };
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
