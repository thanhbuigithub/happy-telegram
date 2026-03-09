import { io, Socket } from 'socket.io-client';
import { EventEmitter } from 'node:events';
import { log } from '../utils/log.js';
import { decodeBase64, decrypt } from './encryption.js';
import type { HappyCredentials, SessionInfo } from './client.js';

// --- Types from happy-wire ---

interface ServerToClientEvents {
    update: (data: UpdatePayload) => void;
    ephemeral: (data: EphemeralPayload) => void;
    error: (data: { message: string }) => void;
}

interface ClientToServerEvents {
    'ping': (callback: () => void) => void;
    'session-alive': (data: { sid: string; time: number; thinking: boolean }) => void;
    'update-state': (
        data: { sid: string; expectedVersion: number; agentState: string | null },
        cb: (answer: UpdateStateResponse) => void
    ) => void;
}

type UpdatePayload = {
    id: string;
    seq: number;
    body: UpdateBody;
    createdAt: number;
};

type UpdateBody =
    | { t: 'new-message'; sid: string; message: { id: string; seq: number; localId: string | null; content: { t: 'encrypted'; c: string }; createdAt: number; updatedAt: number } }
    | { t: 'update-session'; id: string; metadata?: { version: number; value: string } | null; agentState?: { version: number; value: string | null } | null }
    | { t: 'new-session'; id: string; createdAt: number; updatedAt: number }
    | { t: 'delete-session'; sid: string }
    | { t: 'update-machine'; machineId: string }
    | { t: 'new-artifact' }
    | { t: 'update-artifact' }
    | { t: 'delete-artifact' };

type EphemeralPayload = {
    type: 'activity';
    id: string;
    active: boolean;
    activeAt: number;
    thinking: boolean;
};

type UpdateStateResponse =
    | { result: 'error' }
    | { result: 'version-mismatch'; version: number; agentState: string | null }
    | { result: 'success'; version: number; agentState: string | null };

// --- Events emitted by HappySocket ---

export type HappySocketEvents = {
    'message': (sessionId: string, content: unknown, messageId: string, seq: number) => void;
    'session-update': (sessionId: string) => void;
    'new-session': (sessionId: string) => void;
    'delete-session': (sessionId: string) => void;
    'activity': (sessionId: string, thinking: boolean) => void;
    'connected': () => void;
    'disconnected': (reason: string) => void;
};

/**
 * Manages a user-scoped Socket.IO connection to the Happy server.
 * Receives real-time updates for all sessions and forwards them as typed events.
 */
export class HappySocket extends EventEmitter {
    private socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
    private sessionEncryptions = new Map<string, { key: Uint8Array; variant: 'legacy' | 'dataKey' }>();

    constructor(
        private readonly serverUrl: string,
    ) {
        super();
    }

    /**
     * Register encryption keys for a session (must be called before messages can be decrypted)
     */
    registerSession(sessionId: string, encryptionKey: Uint8Array, variant: 'legacy' | 'dataKey') {
        this.sessionEncryptions.set(sessionId, { key: encryptionKey, variant });
    }

    /**
     * Unregister a session's encryption keys
     */
    unregisterSession(sessionId: string) {
        this.sessionEncryptions.delete(sessionId);
    }

    /**
     * Connect to the Happy server with user-scoped connection
     */
    connect(token: string) {
        if (this.socket?.connected) {
            log.warn('Socket already connected');
            return;
        }

        this.socket = io(this.serverUrl, {
            auth: {
                token,
                clientType: 'user-scoped' as const,
            },
            path: '/v1/updates',
            reconnection: true,
            reconnectionAttempts: Infinity,
            reconnectionDelay: 1000,
            reconnectionDelayMax: 5000,
            transports: ['websocket'],
            withCredentials: true,
            autoConnect: false,
        });

        this.socket.on('connect', () => {
            log.info('Socket connected to Happy server');
            this.emit('connected');
        });

        this.socket.on('disconnect', (reason) => {
            log.info('Socket disconnected:', reason);
            this.emit('disconnected', reason);
        });

        this.socket.on('connect_error', (error) => {
            log.error('Socket connection error:', error.message);
        });

        this.socket.on('error', (data) => {
            log.error('Socket error:', data.message);
        });

        // Handle persistent updates
        this.socket.on('update', (data: UpdatePayload) => {
            try {
                this.handleUpdate(data);
            } catch (error) {
                log.error('Error handling update:', error);
            }
        });

        // Handle ephemeral events (activity/thinking)
        this.socket.on('ephemeral', (data: EphemeralPayload) => {
            if (data.type === 'activity') {
                this.emit('activity', data.id, data.thinking);
            }
        });

        this.socket.connect();
    }

    /**
     * Disconnect from the server
     */
    disconnect() {
        if (this.socket) {
            this.socket.removeAllListeners();
            this.socket.disconnect();
            this.socket = null;
        }
    }

    /**
     * Check if connected
     */
    get connected(): boolean {
        return this.socket?.connected ?? false;
    }

    /**
     * Respond to a permission request by updating agent state
     */
    async respondToPermission(
        sessionId: string,
        credentials: HappyCredentials,
        session: SessionInfo,
        permissionId: string,
        decision: 'approved' | 'denied',
    ): Promise<void> {
        if (!this.socket?.connected) {
            throw new Error('Socket not connected');
        }

        const { key, variant } = this.sessionEncryptions.get(sessionId) || {};
        if (!key || !variant) {
            throw new Error(`No encryption for session ${sessionId}`);
        }

        const currentState = session.agentState || {};
        const requests = (currentState as Record<string, unknown>).requests as Record<string, unknown> || {};
        const request = requests[permissionId] as Record<string, unknown> | undefined;

        if (!request) {
            throw new Error(`Permission request ${permissionId} not found`);
        }

        // Move from requests to completedRequests
        const updatedState = {
            ...currentState,
            requests: Object.fromEntries(
                Object.entries(requests).filter(([id]) => id !== permissionId)
            ),
            completedRequests: {
                ...((currentState as Record<string, unknown>).completedRequests as Record<string, unknown> || {}),
                [permissionId]: {
                    ...request,
                    completedAt: Date.now(),
                    status: decision === 'approved' ? 'approved' : 'denied',
                    decision: decision === 'approved' ? 'approved' : 'denied',
                },
            },
        };

        const { encodeBase64, encrypt } = await import('./encryption.js');
        const encrypted = encodeBase64(encrypt(key, variant, updatedState));

        return new Promise<void>((resolve, reject) => {
            this.socket!.emit('update-state', {
                sid: sessionId,
                expectedVersion: session.agentStateVersion,
                agentState: encrypted,
            }, (answer) => {
                if (answer.result === 'success') {
                    resolve();
                } else {
                    reject(new Error(`Failed to update agent state: ${answer.result}`));
                }
            });
        });
    }

    // --- Private ---

    private handleUpdate(data: UpdatePayload) {
        const body = data.body;

        switch (body.t) {
            case 'new-message': {
                const enc = this.sessionEncryptions.get(body.sid);
                if (!enc) {
                    log.debug(`No encryption for session ${body.sid}, skipping message`);
                    return;
                }

                if (body.message.content.t !== 'encrypted') return;

                try {
                    const content = decrypt(enc.key, enc.variant, decodeBase64(body.message.content.c));
                    this.emit('message', body.sid, content, body.message.id, body.message.seq);
                } catch (error) {
                    log.error(`Failed to decrypt message in session ${body.sid}:`, error);
                }
                break;
            }

            case 'update-session':
                this.emit('session-update', body.id);
                break;

            case 'new-session':
                this.emit('new-session', body.id);
                break;

            case 'delete-session':
                this.emit('delete-session', body.sid);
                break;

            default:
                // Ignore other update types (artifacts, machines, etc.)
                break;
        }
    }
}
