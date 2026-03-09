import type { Context } from 'grammy';
import type { HappyApiClient } from '../../api/client.js';
import type { UserStore } from '../../services/userStore.js';
import type { HappySocket } from '../../api/socket.js';
import type { SessionManager } from '../../services/sessionManager.js';
import { decodeBase64 } from '../../api/encryption.js';
import { log } from '../../utils/log.js';

export function startCommand(
    apiClient: HappyApiClient,
    userStore: UserStore,
    socket: HappySocket,
    sessionManager: SessionManager,
) {
    return async (ctx: Context) => {
        const userId = ctx.from?.id;
        if (!userId) return;

        // Check for deep link payload (access key)
        const payload = ctx.match as string | undefined;

        if (!payload) {
            // No payload - show welcome and ask for access key
            if (userStore.isLinked(userId)) {
                await ctx.reply(
                    '✅ Your account is already linked!\n\n'
                    + 'Use /sessions to view your sessions\n'
                    + 'Use /help for all commands\n\n'
                    + 'To relink with a different account, send your access key.'
                );
                return;
            }

            await ctx.reply(
                '👋 Welcome to Happy Bot!\n\n'
                + 'To get started, I need your Happy access key.\n\n'
                + '1. Open your Happy app or CLI settings\n'
                + '2. Copy your access key (32-byte hex string)\n'
                + '3. Paste it here\n\n'
                + 'Or use the deep link from your Happy app.'
            );
            return;
        }

        // Process access key from deep link or direct paste
        await linkAccount(ctx, apiClient, userStore, socket, sessionManager, payload);
    };
}

export async function linkAccount(
    ctx: Context,
    apiClient: HappyApiClient,
    userStore: UserStore,
    socket: HappySocket,
    sessionManager: SessionManager,
    secretInput: string,
) {
    const userId = ctx.from?.id;
    const chatId = ctx.chat?.id;
    if (!userId || !chatId) return;

    try {
        // Parse the secret key (hex or base64)
        let secret: Uint8Array;
        try {
            if (/^[0-9a-fA-F]{64}$/.test(secretInput.trim())) {
                // Hex format (64 chars = 32 bytes)
                secret = new Uint8Array(Buffer.from(secretInput.trim(), 'hex'));
            } else {
                // Try base64
                secret = decodeBase64(secretInput.trim());
            }

            if (secret.length !== 32) {
                await ctx.reply('❌ Invalid key length. Expected 32 bytes (64 hex characters).');
                return;
            }
        } catch {
            await ctx.reply('❌ Invalid key format. Please provide a valid hex or base64 encoded key.');
            return;
        }

        await ctx.reply('🔄 Authenticating...');

        // Authenticate with Happy server
        const credentials = await apiClient.authenticate(secret);

        // Store credentials
        userStore.linkUser(userId, chatId, credentials);

        // Connect socket if not connected
        if (!socket.connected) {
            socket.connect(credentials.token);
        }

        // Load sessions
        await sessionManager.loadSessions(userId);

        await ctx.reply(
            '✅ Account linked successfully!\n\n'
            + 'Use /sessions to view your sessions\n'
            + 'Use /new to create a new session\n'
            + 'Use /help for all commands'
        );

        log.info(`User ${userId} linked successfully`);
    } catch (error) {
        log.error(`Failed to link user ${userId}:`, error);
        await ctx.reply('❌ Authentication failed. Please check your access key and try again.');
    }
}
