import type { Context } from 'grammy';
import type { SessionManager } from '../../services/sessionManager.js';
import { formatSessionName } from '../../utils/telegram.js';

export function newCommand(sessionManager: SessionManager) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        if (!userId) return;

        const name = (ctx.match as string)?.trim() || `Telegram ${new Date().toLocaleDateString()}`;

        try {
            await ctx.reply('🔄 Creating session...');
            const session = await sessionManager.createSession(userId, name);
            const displayName = formatSessionName(
                session.metadata as Record<string, unknown>,
                session.id
            );

            await ctx.reply(
                `✅ Session created: <b>${escapeHtml(displayName)}</b>\n\n`
                + `This is now your active session. Send any message to chat with the agent.`,
                { parse_mode: 'HTML' }
            );
        } catch (error) {
            await ctx.reply('❌ Failed to create session. Please try again.');
        }
    };
}

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
