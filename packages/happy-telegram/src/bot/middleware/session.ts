import type { Context, NextFunction } from 'grammy';
import type { UserStore } from '../../services/userStore.js';

/**
 * Middleware that injects session context for commands that need it.
 * Sets ctx.session-related info on a custom property.
 */
export function sessionMiddleware(userStore: UserStore) {
    return async (ctx: Context, next: NextFunction) => {
        // Simply pass through - session checks are done in handlers
        return next();
    };
}
