type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const levels: Record<LogLevel, number> = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
};

let currentLevel: LogLevel = 'info';

export function setLogLevel(level: LogLevel) {
    currentLevel = level;
}

function shouldLog(level: LogLevel): boolean {
    return levels[level] >= levels[currentLevel];
}

export const log = {
    debug: (...args: unknown[]) => {
        if (shouldLog('debug')) console.log('[DEBUG]', ...args);
    },
    info: (...args: unknown[]) => {
        if (shouldLog('info')) console.log('[INFO]', ...args);
    },
    warn: (...args: unknown[]) => {
        if (shouldLog('warn')) console.warn('[WARN]', ...args);
    },
    error: (...args: unknown[]) => {
        if (shouldLog('error')) console.error('[ERROR]', ...args);
    },
};
