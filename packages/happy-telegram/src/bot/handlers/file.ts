import type { Context } from 'grammy';
import type { UserStore } from '../../services/userStore.js';

/**
 * Handle file/image/document uploads from Telegram.
 * Currently just notifies the user that file support is coming.
 */
export function fileHandler(userStore: UserStore) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        if (!userId || !userStore.isLinked(userId)) return;

        await ctx.reply(
            '📎 File uploads are not yet supported.\n\n'
            + 'Please send text messages to chat with the agent.'
        );
    };
}
