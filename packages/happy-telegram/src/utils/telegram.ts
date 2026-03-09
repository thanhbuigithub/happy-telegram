/**
 * Escape special characters for Telegram MarkdownV2
 * https://core.telegram.org/bots/api#markdownv2-style
 */
export function escapeMarkdownV2(text: string): string {
    return text.replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, '\\$1');
}

/**
 * Split a long message into multiple Telegram-safe chunks (max 4096 chars).
 * Tries to split at newlines, then at spaces, then hard-cuts.
 */
export function splitMessage(text: string, maxLength: number = 4096): string[] {
    if (text.length <= maxLength) {
        return [text];
    }

    const chunks: string[] = [];
    let remaining = text;

    while (remaining.length > 0) {
        if (remaining.length <= maxLength) {
            chunks.push(remaining);
            break;
        }

        // Try to find a newline to split at
        let splitAt = remaining.lastIndexOf('\n', maxLength);
        if (splitAt < maxLength * 0.3) {
            // Newline too early, try space
            splitAt = remaining.lastIndexOf(' ', maxLength);
        }
        if (splitAt < maxLength * 0.3) {
            // No good split point, hard cut
            splitAt = maxLength;
        }

        chunks.push(remaining.slice(0, splitAt));
        remaining = remaining.slice(splitAt).trimStart();
    }

    return chunks;
}

/**
 * Truncate text with ellipsis
 */
export function truncate(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text;
    return text.slice(0, maxLength - 3) + '...';
}

/**
 * Format a timestamp as relative time (e.g., "2m ago", "1h ago")
 */
export function relativeTime(timestamp: number): string {
    const diff = Date.now() - timestamp;
    const seconds = Math.floor(diff / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (seconds < 60) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    if (hours < 24) return `${hours}h ago`;
    return `${days}d ago`;
}

/**
 * Format session name from metadata
 */
export function formatSessionName(metadata: Record<string, unknown> | null, sessionId: string): string {
    if (!metadata) return sessionId.slice(0, 8);

    const name = metadata.name as string | undefined;
    const path = metadata.path as string | undefined;
    const host = metadata.host as string | undefined;

    if (name) return name;
    if (path) {
        // Extract last directory name from path
        const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
        const dirName = parts[parts.length - 1] || path;
        return host ? `${dirName} (${host})` : dirName;
    }
    return sessionId.slice(0, 8);
}
