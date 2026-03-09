import type { HappyApiClient, HappyCredentials, SessionInfo } from '../api/client.js';
import type { HappySocket } from '../api/socket.js';
import type { UserStore } from './userStore.js';
import { log } from '../utils/log.js';

/**
 * Manages session state for all linked Telegram users.
 * Handles session loading, caching, and Socket.IO registration.
 */
export class SessionManager {
    constructor(
        private readonly apiClient: HappyApiClient,
        private readonly socket: HappySocket,
        private readonly userStore: UserStore,
    ) {}

    /**
     * Load and cache sessions for a user, register encryption keys with the socket
     */
    async loadSessions(telegramUserId: number): Promise<SessionInfo[]> {
        const credentials = this.userStore.getCredentials(telegramUserId);
        if (!credentials) throw new Error('User not linked');

        const sessions = await this.apiClient.getSessions(credentials);

        this.userStore.clearSessionCache(telegramUserId);
        for (const session of sessions) {
            this.userStore.cacheSession(telegramUserId, session);
            this.socket.registerSession(session.id, session.encryptionKey, session.encryptionVariant);
        }

        return sessions;
    }

    /**
     * Get cached session, loading if needed
     */
    async getSession(telegramUserId: number, sessionId: string): Promise<SessionInfo | null> {
        let session = this.userStore.getCachedSession(telegramUserId, sessionId);
        if (session) return session;

        // Reload sessions
        const sessions = await this.loadSessions(telegramUserId);
        return sessions.find(s => s.id === sessionId) ?? null;
    }

    /**
     * Get active session for a user
     */
    async getActiveSession(telegramUserId: number): Promise<SessionInfo | null> {
        const activeId = this.userStore.getActiveSessionId(telegramUserId);
        if (!activeId) return null;
        return this.getSession(telegramUserId, activeId);
    }

    /**
     * Set active session
     */
    setActiveSession(telegramUserId: number, sessionId: string) {
        this.userStore.setActiveSession(telegramUserId, sessionId);
    }

    /**
     * Send a text message to the active session
     */
    async sendMessage(telegramUserId: number, text: string): Promise<void> {
        const activeSession = await this.getActiveSession(telegramUserId);
        if (!activeSession) throw new Error('No active session');

        const credentials = this.userStore.getCredentials(telegramUserId);
        if (!credentials) throw new Error('User not linked');

        const user = this.userStore.getUser(telegramUserId);
        const meta: Record<string, unknown> = {};
        if (user?.settings.permissionMode) {
            meta.permissionMode = user.settings.permissionMode;
        }
        if (user?.settings.model) {
            meta.model = user.settings.model;
        }

        await this.apiClient.sendMessage(
            credentials.token,
            activeSession.id,
            activeSession.encryptionKey,
            activeSession.encryptionVariant,
            text,
            meta,
        );
    }

    /**
     * Create a new session
     */
    async createSession(telegramUserId: number, name: string): Promise<SessionInfo> {
        const credentials = this.userStore.getCredentials(telegramUserId);
        if (!credentials) throw new Error('User not linked');

        const tag = `telegram-${Date.now()}`;
        const metadata = {
            path: '/telegram',
            host: 'telegram-bot',
            name,
        };

        const session = await this.apiClient.createSession(credentials, tag, metadata);
        this.userStore.cacheSession(telegramUserId, session);
        this.socket.registerSession(session.id, session.encryptionKey, session.encryptionVariant);
        this.userStore.setActiveSession(telegramUserId, session.id);

        return session;
    }

    /**
     * Delete a session
     */
    async deleteSession(telegramUserId: number, sessionId: string): Promise<void> {
        const credentials = this.userStore.getCredentials(telegramUserId);
        if (!credentials) throw new Error('User not linked');

        await this.apiClient.deleteSession(credentials.token, sessionId);
        this.socket.unregisterSession(sessionId);

        // If it was the active session, clear it
        if (this.userStore.getActiveSessionId(telegramUserId) === sessionId) {
            this.userStore.setActiveSession(telegramUserId, null);
        }
    }

    /**
     * Initialize socket connections for all linked users
     */
    async initializeAllUsers() {
        const userIds = this.userStore.getAllUserIds();
        for (const userId of userIds) {
            try {
                await this.loadSessions(userId);
                log.info(`Loaded sessions for user ${userId}`);
            } catch (error) {
                log.warn(`Failed to load sessions for user ${userId}:`, error);
            }
        }
    }
}
