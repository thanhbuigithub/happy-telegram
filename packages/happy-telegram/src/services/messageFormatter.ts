import { escapeMarkdownV2, splitMessage, truncate } from '../utils/telegram.js';

// --- Types matching happy-wire session protocol ---

type SessionEnvelope = {
    id: string;
    time: number;
    role: 'user' | 'agent';
    turn?: string;
    subagent?: string;
    ev: SessionEvent;
};

type SessionEvent =
    | { t: 'text'; text: string; thinking?: boolean }
    | { t: 'service'; text: string }
    | { t: 'tool-call-start'; call: string; name: string; title: string; description: string; args: Record<string, unknown> }
    | { t: 'tool-call-end'; call: string }
    | { t: 'file'; ref: string; name: string; size: number; image?: { width: number; height: number; thumbhash: string } }
    | { t: 'turn-start' }
    | { t: 'turn-end'; status: 'completed' | 'failed' | 'cancelled' }
    | { t: 'start'; title?: string }
    | { t: 'stop' };

type MessageContent =
    | { role: 'user'; content: { type: 'text'; text: string }; meta?: Record<string, unknown> }
    | { role: 'agent'; content: { type: 'output'; data: unknown }; meta?: Record<string, unknown> }
    | { role: 'agent'; content: { type: 'acp'; provider: string; data: ACPMessageData }; meta?: Record<string, unknown> }
    | { role: 'session'; content: SessionEnvelope; meta?: Record<string, unknown> };

type ACPMessageData =
    | { type: 'message'; message: string }
    | { type: 'reasoning'; message: string }
    | { type: 'thinking'; text: string }
    | { type: 'tool-call'; callId: string; name: string; input: unknown; id: string }
    | { type: 'tool-result'; callId: string; output: unknown; id: string; isError?: boolean }
    | { type: 'file-edit'; description: string; filePath: string; diff?: string; id: string }
    | { type: 'terminal-output'; data: string; callId: string }
    | { type: 'task_started'; id: string }
    | { type: 'task_complete'; id: string }
    | { type: 'turn_aborted'; id: string }
    | { type: 'permission-request'; permissionId: string; toolName: string; description: string; options?: unknown }
    | { type: 'token_count'; [key: string]: unknown };

// --- Formatter ---

export type FormattedMessage = {
    text: string;
    parseMode: 'HTML' | 'MarkdownV2' | null;
    /** If true, this is a permission request that needs inline buttons */
    permissionRequest?: {
        permissionId: string;
        toolName: string;
        description: string;
    };
    /** If true, skip sending this message (internal event) */
    skip?: boolean;
};

/**
 * Format a decrypted Happy message for display in Telegram.
 * Uses HTML parse mode for easier formatting.
 */
export function formatMessage(content: unknown): FormattedMessage {
    if (!content || typeof content !== 'object') {
        return { text: '[Unknown message format]', parseMode: null };
    }

    const msg = content as MessageContent;

    // Session protocol messages
    if (msg.role === 'session') {
        return formatSessionProtocolMessage(msg.content);
    }

    // User text messages
    if (msg.role === 'user' && 'content' in msg && (msg.content as Record<string, unknown>).type === 'text') {
        return { text: '', parseMode: null, skip: true }; // Skip user's own messages
    }

    // Agent ACP messages
    if (msg.role === 'agent' && 'content' in msg) {
        const agentContent = msg.content as Record<string, unknown>;
        if (agentContent.type === 'acp') {
            return formatACPMessage(agentContent.data as ACPMessageData);
        }
        if (agentContent.type === 'output') {
            return formatAgentOutput(agentContent.data);
        }
    }

    return { text: '', parseMode: null, skip: true };
}

function formatSessionProtocolMessage(envelope: SessionEnvelope): FormattedMessage {
    const ev = envelope.ev;

    switch (ev.t) {
        case 'text':
            if (envelope.role === 'user') {
                return { text: '', parseMode: null, skip: true };
            }
            if (ev.thinking) {
                return { text: `<i>💭 Thinking...</i>`, parseMode: 'HTML', skip: true };
            }
            return {
                text: escapeHtml(ev.text),
                parseMode: 'HTML',
            };

        case 'service':
            return {
                text: `<i>⚙️ ${escapeHtml(ev.text)}</i>`,
                parseMode: 'HTML',
            };

        case 'tool-call-start':
            return {
                text: `🔧 <b>${escapeHtml(ev.title || ev.name)}</b>\n<i>${escapeHtml(truncate(ev.description, 200))}</i>`,
                parseMode: 'HTML',
            };

        case 'tool-call-end':
            return { text: '', parseMode: null, skip: true };

        case 'file':
            return {
                text: `📎 <b>${escapeHtml(ev.name)}</b> (${formatFileSize(ev.size)})`,
                parseMode: 'HTML',
            };

        case 'turn-start':
            return { text: '', parseMode: null, skip: true };

        case 'turn-end':
            if (ev.status === 'failed') {
                return { text: '❌ Agent turn failed', parseMode: null };
            }
            if (ev.status === 'cancelled') {
                return { text: '⏹ Agent turn cancelled', parseMode: null };
            }
            return { text: '', parseMode: null, skip: true };

        case 'start':
            if (ev.title) {
                return {
                    text: `🚀 <b>Subagent: ${escapeHtml(ev.title)}</b>`,
                    parseMode: 'HTML',
                };
            }
            return { text: '', parseMode: null, skip: true };

        case 'stop':
            return { text: '', parseMode: null, skip: true };

        default:
            return { text: '', parseMode: null, skip: true };
    }
}

function formatACPMessage(data: ACPMessageData): FormattedMessage {
    switch (data.type) {
        case 'message':
            return {
                text: escapeHtml(data.message),
                parseMode: 'HTML',
            };

        case 'reasoning':
            return {
                text: `<i>💭 ${escapeHtml(truncate(data.message, 500))}</i>`,
                parseMode: 'HTML',
            };

        case 'thinking':
            return { text: '', parseMode: null, skip: true };

        case 'tool-call':
            return {
                text: `🔧 <b>${escapeHtml(data.name)}</b>`,
                parseMode: 'HTML',
            };

        case 'tool-result':
            if (data.isError) {
                return {
                    text: `❌ Tool error: ${escapeHtml(truncate(String(data.output), 200))}`,
                    parseMode: 'HTML',
                };
            }
            return { text: '', parseMode: null, skip: true };

        case 'file-edit':
            return {
                text: `📝 <b>${escapeHtml(data.filePath)}</b>\n<i>${escapeHtml(data.description)}</i>`,
                parseMode: 'HTML',
            };

        case 'terminal-output':
            return { text: '', parseMode: null, skip: true };

        case 'permission-request':
            return {
                text: `🔐 <b>Permission Required</b>\n\n<b>Tool:</b> ${escapeHtml(data.toolName)}\n<b>Action:</b> ${escapeHtml(data.description)}`,
                parseMode: 'HTML',
                permissionRequest: {
                    permissionId: data.permissionId,
                    toolName: data.toolName,
                    description: data.description,
                },
            };

        case 'task_started':
        case 'task_complete':
        case 'turn_aborted':
        case 'token_count':
            return { text: '', parseMode: null, skip: true };

        default:
            return { text: '', parseMode: null, skip: true };
    }
}

function formatAgentOutput(data: unknown): FormattedMessage {
    if (typeof data === 'string') {
        return { text: escapeHtml(data), parseMode: 'HTML' };
    }
    if (data && typeof data === 'object' && 'message' in data) {
        return { text: escapeHtml(String((data as Record<string, unknown>).message)), parseMode: 'HTML' };
    }
    return { text: '', parseMode: null, skip: true };
}

// --- Helpers ---

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Accumulator for batching rapid agent messages.
 * Collects text fragments over a debounce window and flushes as a single message.
 */
export class MessageAccumulator {
    private buffer: string[] = [];
    private timer: ReturnType<typeof setTimeout> | null = null;
    private readonly debounceMs: number;
    private readonly onFlush: (text: string) => void;

    constructor(onFlush: (text: string) => void, debounceMs: number = 500) {
        this.onFlush = onFlush;
        this.debounceMs = debounceMs;
    }

    /**
     * Add text to the buffer. Resets the debounce timer.
     */
    push(text: string) {
        this.buffer.push(text);
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => this.flush(), this.debounceMs);
    }

    /**
     * Immediately flush the buffer.
     */
    flush() {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        if (this.buffer.length > 0) {
            const combined = this.buffer.join('');
            this.buffer = [];
            if (combined.trim()) {
                this.onFlush(combined);
            }
        }
    }

    /**
     * Check if the buffer has content
     */
    get hasContent(): boolean {
        return this.buffer.length > 0;
    }
}

/**
 * Split formatted message into Telegram-safe chunks
 */
export function splitFormattedMessage(formatted: FormattedMessage): FormattedMessage[] {
    const chunks = splitMessage(formatted.text);
    return chunks.map(chunk => ({
        ...formatted,
        text: chunk,
    }));
}
