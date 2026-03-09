import type { Context } from 'grammy';
import type { HappyApiClient } from '../../api/client.js';
import type { UserStore } from '../../services/userStore.js';
import { relativeTime } from '../../utils/telegram.js';

export function machinesCommand(
    apiClient: HappyApiClient,
    userStore: UserStore,
) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        if (!userId) return;

        const credentials = userStore.getCredentials(userId);
        if (!credentials) return;

        try {
            const machines = await apiClient.getMachines(credentials.token);

            if (machines.length === 0) {
                await ctx.reply('No machines registered. Start a Happy CLI daemon to register one.');
                return;
            }

            const lines = machines.map(m => {
                const status = m.active ? '🟢' : '⚪';
                const time = relativeTime(m.activeAt);
                return `${status} <code>${m.id.slice(0, 12)}</code> (${time})`;
            });

            await ctx.reply(
                `🖥 <b>Machines</b> (${machines.length})\n\n${lines.join('\n')}`,
                { parse_mode: 'HTML' }
            );
        } catch {
            await ctx.reply('❌ Failed to load machines.');
        }
    };
}
