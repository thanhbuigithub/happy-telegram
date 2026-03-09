import type { Context, NextFunction } from 'grammy';
import type { UserStore } from '../../services/userStore.js';

/**
 * Middleware that checks if the user has linked their Happy account.
 * Skips check for /start and /help commands.
 */
export function authMiddleware(userStore: UserStore) {
    return async (ctx: Context, next: NextFunction) => {
        const userId = ctx.from?.id;
        if (!userId) return;

        // Allow /start and /help without auth
        const text = ctx.message?.text || '';
        if (text.startsWith('/start') || text.startsWith('/help')) {
            return next();
        }

        // Also allow callback queries (they handle their own auth)
        if (ctx.callbackQuery) {
            return next();
        }

        // Check if user is linked
        if (!userStore.isLinked(userId)) {
            // Don't block - let the message handler deal with it
            // This allows the message handler to check for access keys
            return next();
        }

        return next();
    };
}
