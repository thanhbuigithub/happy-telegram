import { z } from 'zod';

const ConfigSchema = z.object({
    /** Telegram Bot token from @BotFather */
    telegramBotToken: z.string().min(1),
    /** Happy server URL (e.g., https://api.happy.dev) */
    serverUrl: z.string().url(),
    /** Data directory for persistent storage */
    dataDir: z.string().default('./data'),
    /** Log level */
    logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    /** Bot mode: long polling or webhook */
    botMode: z.enum(['polling', 'webhook']).default('polling'),
    /** Webhook URL (required if botMode is 'webhook') */
    webhookUrl: z.string().url().optional(),
    /** Webhook port (required if botMode is 'webhook') */
    webhookPort: z.number().optional(),
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(): Config {
    return ConfigSchema.parse({
        telegramBotToken: process.env.TELEGRAM_BOT_TOKEN,
        serverUrl: process.env.HAPPY_SERVER_URL,
        dataDir: process.env.HAPPY_DATA_DIR || './data',
        logLevel: process.env.LOG_LEVEL || 'info',
        botMode: process.env.BOT_MODE || 'polling',
        webhookUrl: process.env.WEBHOOK_URL,
        webhookPort: process.env.WEBHOOK_PORT ? parseInt(process.env.WEBHOOK_PORT) : undefined,
    });
}
