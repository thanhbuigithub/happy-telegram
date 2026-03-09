import axios from 'axios';
import { log } from '../utils/log.js';
import {
    authChallenge,
    decodeBase64,
    decrypt,
    encodeBase64,
    encrypt,
    getRandomBytes,
    libsodiumEncryptForPublicKey,
} from './encryption.js';

// --- Types ---

export type EncryptionInfo = {
    type: 'legacy';
    secret: Uint8Array;
} | {
    type: 'dataKey';
    publicKey: Uint8Array;
};

export type HappyCredentials = {
    token: string;
    secret: Uint8Array;
    encryption: EncryptionInfo;
};

export type SessionInfo = {
    id: string;
    seq: number;
    encryptionKey: Uint8Array;
    encryptionVariant: 'legacy' | 'dataKey';
    metadata: Record<string, unknown> | null;
    metadataVersion: number;
    agentState: Record<string, unknown> | null;
    agentStateVersion: number;
    createdAt: number;
    updatedAt: number;
    active: boolean;
    activeAt: number;
};

export type RawSession = {
    id: string;
    tag: string;
    seq: number;
    metadata: string;
    metadataVersion: number;
    agentState: string | null;
    agentStateVersion: number;
    dataEncryptionKey: string | null;
    createdAt: number;
    updatedAt: number;
    active: boolean;
    activeAt: number;
};

export type DecryptedMessage = {
    id: string;
    seq: number;
    localId: string | null;
    content: unknown;
    createdAt: number;
};

type V3GetSessionMessagesResponse = {
    messages: Array<{
        id: string;
        seq: number;
        content: { t: 'encrypted'; c: string };
        localId: string | null;
        createdAt: number;
        updatedAt: number;
    }>;
    hasMore: boolean;
};

type V3PostSessionMessagesResponse = {
    messages: Array<{
        id: string;
        seq: number;
        localId: string | null;
        createdAt: number;
        updatedAt: number;
    }>;
};

// --- API Client ---

export class HappyApiClient {
    constructor(
        private readonly serverUrl: string,
    ) {}

    /**
     * Authenticate with the Happy server using a secret key.
     * Returns JWT token and encryption info.
     */
    async authenticate(secret: Uint8Array): Promise<HappyCredentials> {
        const auth = authChallenge(secret);

        const response = await axios.post(`${this.serverUrl}/v1/auth`, {
            publicKey: encodeBase64(auth.publicKey),
            challenge: encodeBase64(auth.challenge),
            signature: encodeBase64(auth.signature),
        }, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 15000,
        });

        if (!response.data.success) {
            throw new Error('Authentication failed');
        }

        const encryptionInfo: EncryptionInfo = response.data.encryption?.type === 'dataKey'
            ? {
                type: 'dataKey',
                publicKey: decodeBase64(response.data.encryption.publicKey),
            }
            : {
                type: 'legacy',
                secret: secret,
            };

        return {
            token: response.data.token,
            secret,
            encryption: encryptionInfo,
        };
    }

    /**
     * Fetch all sessions for a user
     */
    async getSessions(credentials: HappyCredentials): Promise<SessionInfo[]> {
        const response = await axios.get<{ sessions: RawSession[] }>(
            `${this.serverUrl}/v1/sessions`,
            {
                headers: this.authHeaders(credentials.token),
                timeout: 30000,
            }
        );

        const sessions: SessionInfo[] = [];

        for (const raw of response.data.sessions) {
            try {
                const { key, variant } = this.resolveSessionEncryption(credentials, raw.dataEncryptionKey);

                const metadata = decrypt(key, variant, decodeBase64(raw.metadata)) as Record<string, unknown> | null;
                const agentState = raw.agentState
                    ? decrypt(key, variant, decodeBase64(raw.agentState)) as Record<string, unknown> | null
                    : null;

                sessions.push({
                    id: raw.id,
                    seq: raw.seq,
                    encryptionKey: key,
                    encryptionVariant: variant,
                    metadata,
                    metadataVersion: raw.metadataVersion,
                    agentState,
                    agentStateVersion: raw.agentStateVersion,
                    createdAt: raw.createdAt,
                    updatedAt: raw.updatedAt,
                    active: raw.active,
                    activeAt: raw.activeAt,
                });
            } catch (error) {
                log.warn(`Failed to decrypt session ${raw.id}:`, error);
            }
        }

        return sessions;
    }

    /**
     * Get messages for a session (paginated)
     */
    async getMessages(
        token: string,
        sessionId: string,
        encryptionKey: Uint8Array,
        encryptionVariant: 'legacy' | 'dataKey',
        afterSeq: number = 0,
        limit: number = 100,
    ): Promise<{ messages: DecryptedMessage[]; hasMore: boolean; maxSeq: number }> {
        const response = await axios.get<V3GetSessionMessagesResponse>(
            `${this.serverUrl}/v3/sessions/${encodeURIComponent(sessionId)}/messages`,
            {
                params: { after_seq: afterSeq, limit },
                headers: this.authHeaders(token),
                timeout: 30000,
            }
        );

        const messages: DecryptedMessage[] = [];
        let maxSeq = afterSeq;

        for (const msg of response.data.messages) {
            if (msg.seq > maxSeq) maxSeq = msg.seq;
            if (msg.content?.t !== 'encrypted') continue;

            try {
                const content = decrypt(encryptionKey, encryptionVariant, decodeBase64(msg.content.c));
                messages.push({
                    id: msg.id,
                    seq: msg.seq,
                    localId: msg.localId,
                    content,
                    createdAt: msg.createdAt,
                });
            } catch (error) {
                log.warn(`Failed to decrypt message ${msg.id}:`, error);
            }
        }

        return { messages, hasMore: response.data.hasMore, maxSeq };
    }

    /**
     * Send a message to a session
     */
    async sendMessage(
        token: string,
        sessionId: string,
        encryptionKey: Uint8Array,
        encryptionVariant: 'legacy' | 'dataKey',
        text: string,
        meta?: Record<string, unknown>,
    ): Promise<void> {
        const content = {
            role: 'user',
            content: { type: 'text', text },
            meta: {
                sentFrom: 'telegram',
                ...meta,
            },
        };

        const encrypted = encodeBase64(encrypt(encryptionKey, encryptionVariant, content));
        const localId = crypto.randomUUID();

        await axios.post<V3PostSessionMessagesResponse>(
            `${this.serverUrl}/v3/sessions/${encodeURIComponent(sessionId)}/messages`,
            {
                messages: [{ content: encrypted, localId }],
            },
            {
                headers: this.authHeaders(token),
                timeout: 30000,
            }
        );
    }

    /**
     * Create a new session
     */
    async createSession(
        credentials: HappyCredentials,
        tag: string,
        metadata: Record<string, unknown>,
    ): Promise<SessionInfo> {
        let encryptionKey: Uint8Array;
        let encryptionVariant: 'legacy' | 'dataKey';
        let dataEncryptionKeyPayload: string | null = null;

        if (credentials.encryption.type === 'dataKey') {
            encryptionKey = getRandomBytes(32);
            encryptionVariant = 'dataKey';
            const encryptedDataKey = libsodiumEncryptForPublicKey(encryptionKey, credentials.encryption.publicKey);
            const bundle = new Uint8Array(encryptedDataKey.length + 1);
            bundle.set([0], 0);
            bundle.set(encryptedDataKey, 1);
            dataEncryptionKeyPayload = encodeBase64(bundle);
        } else {
            encryptionKey = credentials.encryption.secret;
            encryptionVariant = 'legacy';
        }

        const response = await axios.post(
            `${this.serverUrl}/v1/sessions`,
            {
                tag,
                metadata: encodeBase64(encrypt(encryptionKey, encryptionVariant, metadata)),
                agentState: null,
                dataEncryptionKey: dataEncryptionKeyPayload,
            },
            {
                headers: this.authHeaders(credentials.token),
                timeout: 30000,
            }
        );

        const raw = response.data.session;
        return {
            id: raw.id,
            seq: raw.seq,
            encryptionKey,
            encryptionVariant,
            metadata: decrypt(encryptionKey, encryptionVariant, decodeBase64(raw.metadata)) as Record<string, unknown>,
            metadataVersion: raw.metadataVersion,
            agentState: raw.agentState
                ? decrypt(encryptionKey, encryptionVariant, decodeBase64(raw.agentState)) as Record<string, unknown>
                : null,
            agentStateVersion: raw.agentStateVersion,
            createdAt: raw.createdAt,
            updatedAt: raw.updatedAt,
            active: false,
            activeAt: 0,
        };
    }

    /**
     * Delete a session
     */
    async deleteSession(token: string, sessionId: string): Promise<void> {
        await axios.delete(
            `${this.serverUrl}/v1/sessions/${encodeURIComponent(sessionId)}`,
            {
                headers: this.authHeaders(token),
                timeout: 15000,
            }
        );
    }

    /**
     * Get list of machines
     */
    async getMachines(token: string): Promise<Array<{ id: string; active: boolean; activeAt: number }>> {
        const response = await axios.get(
            `${this.serverUrl}/v1/machines`,
            {
                headers: this.authHeaders(token),
                timeout: 15000,
            }
        );
        return response.data.machines || [];
    }

    // --- Private helpers ---

    private authHeaders(token: string) {
        return {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json',
        };
    }

    private resolveSessionEncryption(
        credentials: HappyCredentials,
        dataEncryptionKeyB64: string | null,
    ): { key: Uint8Array; variant: 'legacy' | 'dataKey' } {
        if (credentials.encryption.type === 'legacy') {
            return { key: credentials.encryption.secret, variant: 'legacy' };
        }

        // For dataKey encryption, each session has its own key
        // But when listing sessions, we can't decrypt the per-session key without the private key
        // The mobile app handles this via its own key derivation
        // For the Telegram bot, we need the secret to decrypt
        // Fall back to trying legacy if dataEncryptionKey is present but we can't decrypt
        if (dataEncryptionKeyB64) {
            // The data encryption key is encrypted for the user's public key
            // We need the corresponding private key to decrypt it
            // Since we have the secret (seed), we can derive the keypair
            return { key: credentials.secret, variant: 'legacy' };
        }

        return { key: credentials.secret, variant: 'legacy' };
    }
}
