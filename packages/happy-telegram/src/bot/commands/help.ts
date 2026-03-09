import type { Context } from 'grammy';

export function helpCommand() {
    return async (ctx: Context) => {
        await ctx.reply(
            `📖 <b>Happy Bot Commands</b>\n\n`
            + `<b>Account</b>\n`
            + `/start - Link your Happy account\n`
            + `/settings - Manage settings\n\n`
            + `<b>Sessions</b>\n`
            + `/sessions - List and select sessions\n`
            + `/new [name] - Create a new session\n`
            + `/delete - Delete active session\n\n`
            + `<b>Machines</b>\n`
            + `/machines - List registered machines\n\n`
            + `<b>Chat</b>\n`
            + `Just send a text message to chat with the agent in your active session.\n\n`
            + `<b>Permissions</b>\n`
            + `When the agent needs permission, you'll see buttons to approve or deny.`,
            { parse_mode: 'HTML' }
        );
    };
}
