import { loadConfig } from './config.js';
import { HappyApiClient } from './api/client.js';
import { HappySocket } from './api/socket.js';
import { UserStore } from './services/userStore.js';
import { SessionManager } from './services/sessionManager.js';
import { createBot } from './bot/bot.js';
import { log, setLogLevel } from './utils/log.js';
import { join } from 'node:path';

async function main() {
    // Load configuration
    const config = loadConfig();
    setLogLevel(config.logLevel);

    log.info('Starting Happy Telegram Bot...');
    log.info(`Server: ${config.serverUrl}`);
    log.info(`Mode: ${config.botMode}`);

    // Initialize services
    const apiClient = new HappyApiClient(config.serverUrl);
    const socket = new HappySocket(config.serverUrl);
    const userStore = new UserStore(join(config.dataDir, 'users.json'));
    const sessionManager = new SessionManager(apiClient, socket, userStore);

    // Connect socket for first linked user (if any)
    const linkedUsers = userStore.getAllUserIds();
    if (linkedUsers.length > 0) {
        const firstUser = linkedUsers[0];
        const credentials = userStore.getCredentials(firstUser);
        if (credentials) {
            log.info(`Connecting socket for user ${firstUser}...`);
            socket.connect(credentials.token);

            // Wait for connection
            await new Promise<void>((resolve) => {
                const timeout = setTimeout(() => {
                    log.warn('Socket connection timeout, continuing anyway...');
                    resolve();
                }, 5000);

                socket.once('connected', () => {
                    clearTimeout(timeout);
                    resolve();
                });
            });

            // Load sessions for all users
            await sessionManager.initializeAllUsers();
        }
    }

    // Create and start bot
    const bot = createBot(config, apiClient, socket, userStore, sessionManager);

    // Graceful shutdown
    const shutdown = async () => {
        log.info('Shutting down...');
        socket.disconnect();
        await bot.stop();
        process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    // Start the bot
    if (config.botMode === 'webhook' && config.webhookUrl) {
        log.info(`Starting webhook mode on ${config.webhookUrl}`);
        // For webhook mode, you'd typically use a web framework
        // This is a placeholder - implement webhook server if needed
        log.error('Webhook mode not yet implemented. Use polling mode.');
        process.exit(1);
    } else {
        log.info('Starting long polling mode...');
        await bot.start({
            onStart: (botInfo) => {
                log.info(`Bot started as @${botInfo.username}`);
                log.info(`Linked users: ${linkedUsers.length}`);
            },
        });
    }
}

main().catch((error) => {
    log.error('Fatal error:', error);
    process.exit(1);
});
