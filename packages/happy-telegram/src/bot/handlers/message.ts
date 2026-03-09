import type { Context } from 'grammy';
import type { SessionManager } from '../../services/sessionManager.js';
import type { UserStore } from '../../services/userStore.js';
import type { HappyApiClient } from '../../api/client.js';
import { linkAccount } from '../commands/start.js';
import type { HappySocket } from '../../api/socket.js';
import { log } from '../../utils/log.js';

export function messageHandler(
    sessionManager: SessionManager,
    userStore: UserStore,
    apiClient: HappyApiClient,
    socket: HappySocket,
) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        const text = ctx.message?.text;
        if (!userId || !text) return;

        // If user is not linked, check if they sent an access key
        if (!userStore.isLinked(userId)) {
            // Check if the text looks like an access key (64 hex chars or base64)
            if (/^[0-9a-fA-F]{64}$/.test(text.trim()) || /^[A-Za-z0-9+/=]{43,44}$/.test(text.trim())) {
                await linkAccount(ctx, apiClient, userStore, socket, sessionManager, text.trim());
                return;
            }
            await ctx.reply(
                '❌ You haven\'t linked your account yet.\n\n'
                + 'Use /start to get started, or paste your access key here.'
            );
            return;
        }

        // Check if user has an active session
        const activeSessionId = userStore.getActiveSessionId(userId);
        if (!activeSessionId) {
            await ctx.reply(
                '📋 No active session selected.\n\n'
                + 'Use /sessions to select one, or /new to create one.'
            );
            return;
        }

        // Send typing action while processing
        await ctx.replyWithChatAction('typing');

        try {
            await sessionManager.sendMessage(userId, text);
            log.debug(`Message sent from user ${userId} to session ${activeSessionId}`);
        } catch (error) {
            log.error(`Failed to send message for user ${userId}:`, error);

            const errMsg = error instanceof Error ? error.message : 'Unknown error';
            if (errMsg.includes('No active session')) {
                await ctx.reply(
                    '📋 Session not found. Use /sessions to select one.'
                );
            } else if (errMsg.includes('401') || errMsg.includes('403')) {
                await ctx.reply(
                    '🔒 Authentication expired. Please relink your account with /start.'
                );
            } else {
                await ctx.reply('❌ Failed to send message. Please try again.');
            }
        }
    };
}
