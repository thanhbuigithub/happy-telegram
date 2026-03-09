import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { log } from '../utils/log.js';
import type { HappyCredentials, SessionInfo } from '../api/client.js';
import { decodeBase64, encodeBase64 } from '../api/encryption.js';

// --- Types ---

export type StoredUser = {
    telegramChatId: number;
    token: string;
    /** Base64-encoded 32-byte secret */
    secretB64: string;
    encryptionType: 'legacy' | 'dataKey';
    /** Base64-encoded public key (for dataKey type) */
    publicKeyB64?: string;
    activeSessionId: string | null;
    settings: UserSettings;
};

export type UserSettings = {
    permissionMode?: string;
    model?: string;
    notifications?: boolean;
};

type StoreData = {
    users: Record<string, StoredUser>; // keyed by telegramUserId string
};

// --- User Store ---

export class UserStore {
    private data: StoreData = { users: {} };
    /** In-memory cache of session info per user, keyed by telegramUserId */
    private sessionCache = new Map<string, Map<string, SessionInfo>>();

    constructor(private readonly filePath: string) {
        this.load();
    }

    /**
     * Link a Telegram user to a Happy account
     */
    linkUser(telegramUserId: number, chatId: number, credentials: HappyCredentials) {
        const key = String(telegramUserId);
        this.data.users[key] = {
            telegramChatId: chatId,
            token: credentials.token,
            secretB64: encodeBase64(credentials.secret),
            encryptionType: credentials.encryption.type,
            publicKeyB64: credentials.encryption.type === 'dataKey'
                ? encodeBase64(credentials.encryption.publicKey)
                : undefined,
            activeSessionId: null,
            settings: { notifications: true },
        };
        this.save();
        log.info(`Linked Telegram user ${telegramUserId} to Happy account`);
    }

    /**
     * Get stored user data
     */
    getUser(telegramUserId: number): StoredUser | null {
        return this.data.users[String(telegramUserId)] || null;
    }

    /**
     * Check if a user is linked
     */
    isLinked(telegramUserId: number): boolean {
        return String(telegramUserId) in this.data.users;
    }

    /**
     * Unlink a Telegram user
     */
    unlinkUser(telegramUserId: number) {
        const key = String(telegramUserId);
        delete this.data.users[key];
        this.sessionCache.delete(key);
        this.save();
        log.info(`Unlinked Telegram user ${telegramUserId}`);
    }

    /**
     * Get credentials from stored user data
     */
    getCredentials(telegramUserId: number): HappyCredentials | null {
        const user = this.getUser(telegramUserId);
        if (!user) return null;

        const secret = decodeBase64(user.secretB64);
        const encryption = user.encryptionType === 'dataKey' && user.publicKeyB64
            ? { type: 'dataKey' as const, publicKey: decodeBase64(user.publicKeyB64) }
            : { type: 'legacy' as const, secret };

        return {
            token: user.token,
            secret,
            encryption,
        };
    }

    /**
     * Update auth token (e.g., after re-authentication)
     */
    updateToken(telegramUserId: number, token: string) {
        const user = this.getUser(telegramUserId);
        if (user) {
            user.token = token;
            this.save();
        }
    }

    /**
     * Set active session for a user
     */
    setActiveSession(telegramUserId: number, sessionId: string | null) {
        const user = this.getUser(telegramUserId);
        if (user) {
            user.activeSessionId = sessionId;
            this.save();
        }
    }

    /**
     * Get active session ID
     */
    getActiveSessionId(telegramUserId: number): string | null {
        return this.getUser(telegramUserId)?.activeSessionId ?? null;
    }

    /**
     * Update user settings
     */
    updateSettings(telegramUserId: number, settings: Partial<UserSettings>) {
        const user = this.getUser(telegramUserId);
        if (user) {
            user.settings = { ...user.settings, ...settings };
            this.save();
        }
    }

    /**
     * Cache session info for a user
     */
    cacheSession(telegramUserId: number, session: SessionInfo) {
        const key = String(telegramUserId);
        if (!this.sessionCache.has(key)) {
            this.sessionCache.set(key, new Map());
        }
        this.sessionCache.get(key)!.set(session.id, session);
    }

    /**
     * Get cached session info
     */
    getCachedSession(telegramUserId: number, sessionId: string): SessionInfo | null {
        return this.sessionCache.get(String(telegramUserId))?.get(sessionId) ?? null;
    }

    /**
     * Get all cached sessions for a user
     */
    getCachedSessions(telegramUserId: number): SessionInfo[] {
        const map = this.sessionCache.get(String(telegramUserId));
        return map ? Array.from(map.values()) : [];
    }

    /**
     * Clear session cache for a user
     */
    clearSessionCache(telegramUserId: number) {
        this.sessionCache.delete(String(telegramUserId));
    }

    /**
     * Get all linked user IDs
     */
    getAllUserIds(): number[] {
        return Object.keys(this.data.users).map(Number);
    }

    /**
     * Get chat ID for a user
     */
    getChatId(telegramUserId: number): number | null {
        return this.getUser(telegramUserId)?.telegramChatId ?? null;
    }

    // --- Persistence ---

    private load() {
        try {
            if (existsSync(this.filePath)) {
                const raw = readFileSync(this.filePath, 'utf-8');
                this.data = JSON.parse(raw);
                log.info(`Loaded ${Object.keys(this.data.users).length} linked users`);
            }
        } catch (error) {
            log.warn('Failed to load user store, starting fresh:', error);
            this.data = { users: {} };
        }
    }

    private save() {
        try {
            const dir = dirname(this.filePath);
            if (!existsSync(dir)) {
                mkdirSync(dir, { recursive: true });
            }
            writeFileSync(this.filePath, JSON.stringify(this.data, null, 2));
        } catch (error) {
            log.error('Failed to save user store:', error);
        }
    }
}
