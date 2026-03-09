import type { Context } from 'grammy';
import { InlineKeyboard } from 'grammy';
import type { SessionManager } from '../../services/sessionManager.js';
import type { UserStore } from '../../services/userStore.js';
import { formatSessionName, relativeTime } from '../../utils/telegram.js';

export function sessionsCommand(
    sessionManager: SessionManager,
    userStore: UserStore,
) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        if (!userId) return;

        await ctx.reply('🔄 Loading sessions...');

        try {
            const sessions = await sessionManager.loadSessions(userId);

            if (sessions.length === 0) {
                await ctx.reply(
                    'No sessions found.\n\nUse /new to create a new session.'
                );
                return;
            }

            const activeId = userStore.getActiveSessionId(userId);

            // Build inline keyboard with sessions
            const keyboard = new InlineKeyboard();

            // Sort by updatedAt desc
            const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);

            // Show max 10 sessions
            const display = sorted.slice(0, 10);
            for (const session of display) {
                const name = formatSessionName(
                    session.metadata as Record<string, unknown>,
                    session.id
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

            if (sorted.length > 10) {
                keyboard.text(`Show more (${sorted.length - 10} more)`, 'page:sessions:10').row();
            }

            await ctx.reply(
                `📋 <b>Sessions</b> (${sessions.length} total)\n\n`
                + `● = active session, 🟢 = online\n`
                + `Tap a session to select it.`,
                {
                    parse_mode: 'HTML',
                    reply_markup: keyboard,
                }
            );
        } catch (error) {
            await ctx.reply('❌ Failed to load sessions. Please try again.');
        }
    };
}
