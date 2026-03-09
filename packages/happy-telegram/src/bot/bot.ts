import { Bot } from 'grammy';
import type { Config } from '../config.js';
import type { HappyApiClient } from '../api/client.js';
import type { HappySocket } from '../api/socket.js';
import type { UserStore } from '../services/userStore.js';
import type { SessionManager } from '../services/sessionManager.js';
import { log } from '../utils/log.js';

// Commands
import { startCommand } from './commands/start.js';
import { sessionsCommand } from './commands/sessions.js';
import { newCommand } from './commands/new.js';
import { deleteCommand } from './commands/delete.js';
import { machinesCommand } from './commands/machines.js';
import { settingsCommand } from './commands/settings.js';
import { helpCommand } from './commands/help.js';

// Handlers
import { messageHandler } from './handlers/message.js';
import { callbackHandler } from './handlers/callback.js';
import { fileHandler } from './handlers/file.js';

// Middleware
import { authMiddleware } from './middleware/auth.js';

// Services
import {
    formatMessage,
    splitFormattedMessage,
    MessageAccumulator,
} from '../services/messageFormatter.js';
import { InlineKeyboard } from 'grammy';

/**
 * Create and configure the grammY bot instance with all commands, handlers, and real-time integration.
 */
export function createBot(
    config: Config,
    apiClient: HappyApiClient,
    socket: HappySocket,
    userStore: UserStore,
    sessionManager: SessionManager,
): Bot {
    const bot = new Bot(config.telegramBotToken);

    // --- Error handler ---
    bot.catch((err) => {
        log.error('Bot error:', err.error);
    });

    // --- Middleware ---
    bot.use(authMiddleware(userStore));

    // --- Commands ---
    bot.command('start', startCommand(apiClient, userStore, socket, sessionManager));
    bot.command('sessions', sessionsCommand(sessionManager, userStore));
    bot.command('new', newCommand(sessionManager));
    bot.command('delete', deleteCommand(sessionManager, userStore));
    bot.command('machines', machinesCommand(apiClient, userStore));
    bot.command('settings', settingsCommand(userStore));
    bot.command('help', helpCommand());

    // --- Callback queries (inline keyboard buttons) ---
    bot.on('callback_query:data', callbackHandler(sessionManager, userStore, socket));

    // --- File uploads ---
    bot.on('message:document', fileHandler(userStore));
    bot.on('message:photo', fileHandler(userStore));

    // --- Text messages (sent to agent) ---
    bot.on('message:text', messageHandler(sessionManager, userStore, apiClient, socket));

    // --- Set bot commands for menu ---
    bot.api.setMyCommands([
        { command: 'sessions', description: 'List and select sessions' },
        { command: 'new', description: 'Create a new session' },
        { command: 'delete', description: 'Delete active session' },
        { command: 'machines', description: 'List registered machines' },
        { command: 'settings', description: 'Bot settings' },
        { command: 'help', description: 'Show all commands' },
    ]).catch(err => log.warn('Failed to set bot commands:', err));

    // --- Real-time message forwarding from Socket.IO to Telegram ---
    setupRealtimeForwarding(bot, socket, userStore);

    return bot;
}

/**
 * Set up real-time forwarding of agent messages from Socket.IO to Telegram.
 * Uses message accumulation to batch rapid text events.
 */
function setupRealtimeForwarding(
    bot: Bot,
    socket: HappySocket,
    userStore: UserStore,
) {
    // Per-user, per-session message accumulators
    const accumulators = new Map<string, MessageAccumulator>();

    function getAccumulator(chatId: number, sessionId: string): MessageAccumulator {
        const key = `${chatId}:${sessionId}`;
        let acc = accumulators.get(key);
        if (!acc) {
            acc = new MessageAccumulator(async (text: string) => {
                try {
                    // Split if too long
                    const chunks = splitLongText(text);
                    for (const chunk of chunks) {
                        await bot.api.sendMessage(chatId, chunk, { parse_mode: 'HTML' });
                    }
                } catch (error) {
                    log.error(`Failed to send accumulated message to chat ${chatId}:`, error);
                }
            }, 600); // 600ms debounce
            accumulators.set(key, acc);
        }
        return acc;
    }

    // Handle incoming messages from Socket.IO
    socket.on('message', (sessionId: string, content: unknown, messageId: string, seq: number) => {
        // Find which Telegram user this session belongs to
        const userIds = userStore.getAllUserIds();

        for (const userId of userIds) {
            const user = userStore.getUser(userId);
            if (!user) continue;
            if (user.settings.notifications === false) continue;

            const cached = userStore.getCachedSession(userId, sessionId);
            if (!cached) continue;

            const chatId = user.telegramChatId;
            const formatted = formatMessage(content);

            if (formatted.skip) return;

            // Handle permission requests with inline buttons
            if (formatted.permissionRequest) {
                const keyboard = new InlineKeyboard()
                    .text('✅ Approve', `permission:accept:${sessionId}:${formatted.permissionRequest.permissionId}`)
                    .text('❌ Deny', `permission:deny:${sessionId}:${formatted.permissionRequest.permissionId}`);

                bot.api.sendMessage(chatId, formatted.text, {
                    parse_mode: formatted.parseMode || undefined,
                    reply_markup: keyboard,
                }).catch(err => log.error('Failed to send permission request:', err));
                return;
            }

            // Accumulate text messages
            if (formatted.text) {
                const acc = getAccumulator(chatId, sessionId);
                acc.push(formatted.text);
            }
        }
    });

    // Handle activity (thinking) events
    socket.on('activity', (sessionId: string, thinking: boolean) => {
        if (!thinking) return;

        const userIds = userStore.getAllUserIds();
        for (const userId of userIds) {
            const user = userStore.getUser(userId);
            if (!user || user.settings.notifications === false) continue;

            const cached = userStore.getCachedSession(userId, sessionId);
            if (!cached) continue;

            // Only show typing action for the active session
            if (user.activeSessionId === sessionId) {
                bot.api.sendChatAction(user.telegramChatId, 'typing')
                    .catch(() => {}); // Ignore errors
            }
        }
    });

    // Clean up accumulators when sessions are deleted
    socket.on('delete-session', (sessionId: string) => {
        for (const [key, acc] of accumulators.entries()) {
            if (key.endsWith(`:${sessionId}`)) {
                acc.flush();
                accumulators.delete(key);
            }
        }
    });
}

function splitLongText(text: string, maxLength: number = 4096): string[] {
    if (text.length <= maxLength) return [text];

    const chunks: string[] = [];
    let remaining = text;

    while (remaining.length > 0) {
        if (remaining.length <= maxLength) {
            chunks.push(remaining);
            break;
        }

        let splitAt = remaining.lastIndexOf('\n', maxLength);
        if (splitAt < maxLength * 0.3) {
            splitAt = remaining.lastIndexOf(' ', maxLength);
        }
        if (splitAt < maxLength * 0.3) {
            splitAt = maxLength;
        }

        chunks.push(remaining.slice(0, splitAt));
        remaining = remaining.slice(splitAt).trimStart();
    }

    return chunks;
}
