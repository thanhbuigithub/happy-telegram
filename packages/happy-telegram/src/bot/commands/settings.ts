import type { Context } from 'grammy';
import { InlineKeyboard } from 'grammy';
import type { UserStore } from '../../services/userStore.js';

export function settingsCommand(userStore: UserStore) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        if (!userId) return;

        const user = userStore.getUser(userId);
        if (!user) return;

        const permMode = user.settings.permissionMode || 'default';
        const model = user.settings.model || 'default';
        const notifications = user.settings.notifications !== false;

        const keyboard = new InlineKeyboard()
            .text(`Permission: ${permMode}`, 'settings:permission').row()
            .text(`Notifications: ${notifications ? 'ON' : 'OFF'}`, 'settings:notifications').row()
            .text('🔓 Unlink Account', 'settings:unlink').row();

        await ctx.reply(
            `⚙️ <b>Settings</b>\n\n`
            + `<b>Permission mode:</b> ${permMode}\n`
            + `<b>Notifications:</b> ${notifications ? 'ON' : 'OFF'}\n`,
            {
                parse_mode: 'HTML',
                reply_markup: keyboard,
            }
        );
    };
}
