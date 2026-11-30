/**
 * Shared application logger for BearTunes.
 *
 * Exports the configured Winston logger used across the application. It renders
 * structured metadata, validation issues, and errors consistently to console
 * and log files. Formatting and transport configuration remain internal details.
 *
 * @module logger
 */

import process from 'node:process';

import * as winston from 'winston';

import type {
  CreateLoggerOptions,
  LoggerInfo,
  LoggerValue,
} from './types.js';

const supportedConsoleLevels = Object.keys(winston.config.npm.levels);

/**
 * Serializes a log value into a readable string for console and file output.
 *
 * Error values prefer stack traces, strings are returned as-is, and bigint
 * and symbol values are converted to strings. All remaining values are
 * serialized via JSON.stringify() when possible. If serialization returns
 * undefined, the literal string 'undefined' is returned. If serialization
 * throws, a fallback message is returned.
 *
 * @param value - Value attached to the log record.
 * @returns Human-readable string representation.
 */
function stringifyLogValue(value: LoggerValue): string {
  if (value instanceof Error) {
    return value.stack ?? value.message;
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'bigint' || typeof value === 'symbol') {
    return String(value);
  }

  if (value === undefined) {
    return 'undefined';
  }

  try {
    return JSON.stringify(value) ?? 'undefined';
  } catch {
    return '[Unserializable value]';
  }
}

/**
 * Type guard for non-null object values used during defensive log normalization.
 *
 * @param value - Unknown value to inspect.
 * @returns `true` when the value is an object and not `null`.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Checks whether a value can be preserved inside structured logger metadata.
 *
 * @param value - Unknown value to inspect.
 * @returns `true` when the value matches {@link LoggerValue}.
 */
function isLoggerValue(value: unknown): value is LoggerValue {
  return (
    value instanceof Error
    || value === null
    || value === undefined
    || typeof value === 'string'
    || typeof value === 'number'
    || typeof value === 'boolean'
    || typeof value === 'bigint'
    || typeof value === 'symbol'
    || typeof value === 'object'
  );
}

/**
 * Collects non-reserved logger fields into a typed metadata object without
 * using type assertions.
 *
 * Undefined values and reserved internal logger fields are skipped.
 *
 * @param info - Winston log payload.
 * @param excludedKeys - Keys reserved for internal logger processing.
 * @returns Structured metadata object or `undefined` when empty.
 */
function buildMetadata(
  info: LoggerInfo,
  excludedKeys: ReadonlySet<string>,
): Record<string, LoggerValue> | undefined {
  const metadata: Record<string, LoggerValue> = {};

  for (const [key, value] of Object.entries(info)) {
    if (excludedKeys.has(key) || value === undefined) {
      continue;
    }

    if (isLoggerValue(value)) {
      metadata[key] = value;
    }
  }

  return Object.keys(metadata).length > 0
    ? metadata
    : undefined;
}

/**
 * Formats a validation issue path into a dot-separated string.
 *
 * Supported inputs:
 * - array paths such as `['release', 0, 'id']`
 * - scalar paths such as `'release.id'` or `0`
 *
 * Unsupported values return `undefined` to avoid unsafe base stringification.
 *
 * @param path - Unknown path value from a validation issue.
 * @returns Dot-separated path string or `undefined`.
 */
function formatIssuePath(path: unknown): string | undefined {
  if (Array.isArray(path)) {
    const segments = path.filter((segment): segment is string | number => (
      typeof segment === 'string' || typeof segment === 'number'
    ));

    return segments.length > 0
      ? segments.map(String).join('.')
      : undefined;
  }

  if (typeof path === 'string' || typeof path === 'number') {
    return String(path);
  }

  return undefined;
}

/**
 * Converts an unknown validation issues payload into a readable list of lines.
 *
 * The function is designed mainly for Zod-like issues but remains defensive
 * when receiving malformed or unexpected values.
 *
 * @param value - Unknown issues payload attached to log metadata.
 * @returns Array of formatted issue lines.
 */
function formatIssues(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map((issue, index) => {
    if (!isRecord(issue)) {
      return `${index + 1}. [Invalid issue payload]`;
    }

    const path = formatIssuePath(issue.path);
    const code = typeof issue.code === 'string'
      ? issue.code
      : 'unknown';
    const message = typeof issue.message === 'string'
      ? issue.message
      : 'Unknown validation error';
    const input = typeof issue.input === 'string'
      ? issue.input
      : undefined;

    const baseLine = path
      ? `${index + 1}. ${path} (${code}): ${message}`
      : `${index + 1}. ${code}: ${message}`;

    return input !== undefined
      ? `${baseLine} (input: ${input})`
      : baseLine;
  });
}

/**
 * Formats the complete cause chain attached to an error.
 *
 * The direct cause and each nested Error cause are rendered as
 * `ErrorName: message`. Circular cause chains are detected to prevent
 * infinite traversal. A terminal non-Error cause is rendered as a value.
 *
 * @param error - Root error whose cause chain should be formatted.
 * @returns Readable lines describing the nested error causes.
 */
function formatErrorCauses(error: Error): string[] {
  const causes: string[] = [];
  const seenErrors = new Set<Error>([error]);

  let cause: unknown = error.cause;

  while (cause instanceof Error) {
    if (seenErrors.has(cause)) {
      causes.push('[Circular error cause]');
      return causes;
    }

    seenErrors.add(cause);
    causes.push(`${cause.name}: ${cause.message}`);

    cause = cause.cause;
  }

  if (cause !== undefined) {
    const renderedCause = isLoggerValue(cause)
      ? stringifyLogValue(cause)
      : '[Unsupported error cause]';

    causes.push(renderedCause);
  }

  return causes;
}

/**
 * Winston format that moves non-reserved top-level log fields into a dedicated
 * `metadata` object used by the multiline renderer.
 */
const normalizeError = winston.format((info: LoggerInfo) => {
  const error = info.error;

  if (error instanceof Error) {
    info.errorMessage = error.message;
    info.errorStack = error.stack;
  } else if (error !== undefined) {
    info.errorMessage = stringifyLogValue(error);
  }

  return info;
});

/**
 * Winston format that collects all non-reserved properties from the log record
 * into a dedicated `metadata` object.
 *
 * This keeps rendering logic simple and avoids coupling output formatting to
 * ad-hoc top-level fields.
 */
const collectMetadata = winston.format((info: LoggerInfo) => {
  const excludedKeys = new Set([
    'level',
    'message',
    'timestamp',
    'label',
    'error',
    'errorMessage',
    'errorStack',
    'metadata',
    'splat',
  ]);

  info.metadata = buildMetadata(info, excludedKeys);

  return info;
});

/**
 * Builds the first line of the rendered log block.
 *
 * File transports include a timestamp, while console output typically keeps
 * the headline shorter and relies on color for fast scanning.
 *
 * @param message - Main log message.
 * @param timestamp - Optional timestamp prefix.
 * @returns Header line.
 */
function renderHeader(message: string, timestamp?: string): string {
  return timestamp
    ? `${timestamp} ${message}`
    : message;
}

/**
 * Renders a single top-level metadata line attached to the main log message.
 *
 * Example:
 * `└─ trackUrl: "https://example.com"`
 *
 * @param label - Metadata field name.
 * @param value - Preformatted metadata value.
 * @returns Rendered metadata line.
 */
function renderFieldLine(label: string, value: string): string {
  return `└─ ${label}: ${value}`;
}

/**
 * Renders a titled nested list section.
 *
 * Example:
 * `└─ issues:`
 * `  └─ 1. field (invalid_type): ...`
 *
 * @param title - Section title.
 * @param items - Section item lines.
 * @returns Rendered section lines.
 */
function renderSectionLines(title: string, items: string[]): string[] {
  if (items.length === 0) {
    return [];
  }

  return [
    `└─ ${title}:`,
    ...items.map((item) => `  └─ ${item}`),
  ];
}

/**
 * Renders an indented multiline block, intended primarily for stack traces.
 *
 * Stack traces read better as a text block than as a nested tree of bullet-like
 * entries, so the function uses indentation without repeating `└─` on each line.
 *
 * @param title - Section title.
 * @param lines - Raw lines to indent.
 * @returns Rendered block lines.
 */
function renderIndentedBlock(title: string, lines: string[]): string[] {
  if (lines.length === 0) {
    return [];
  }

  return [
    `└─ ${title}:`,
    ...lines.map((line) => `    ${line}`),
  ];
}

/**
 * Renders a complete multiline log block.
 *
 * Layout:
 * - headline
 * - top-level metadata fields
 * - optional `issues` section
 * - optional `cause` section
 * - optional `error` or `stack` section
 *
 * @param info - Winston log payload after normalization.
 * @param withTimestamp - Whether the header should include a timestamp.
 * @returns Final multiline log string.
 */
function renderLog(info: LoggerInfo, withTimestamp: boolean): string {
  const lines: string[] = [
    renderHeader(
      String(info.message),
      withTimestamp ? info.timestamp : undefined,
    ),
  ];

  const metadata = info.metadata ?? {};
  const { issues, ...restMetadata } = metadata;

  const metadataLines = Object.entries(restMetadata)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => renderFieldLine(key, stringifyLogValue(value)));

  const issueLines = renderSectionLines('issues', formatIssues(issues));

  const causeLines = info.error instanceof Error
    ? renderSectionLines(
      'cause',
      formatErrorCauses(info.error),
    )
    : [];

  const errorLines = info.errorStack
    ? renderIndentedBlock('stack', info.errorStack.split('\n'))
    : info.errorMessage
      ? renderSectionLines('error', [info.errorMessage])
      : [];

  lines.push(...metadataLines);
  lines.push(...issueLines);
  lines.push(...causeLines);
  lines.push(...errorLines);

  return lines.join('\n');
}

/**
 * Console formatter optimized for readable CLI output.
 *
 * The final rendered block is colorized as a whole based on the log level.
 */
const consoleFormat = winston.format.combine(
  normalizeError(),
  collectMetadata(),
  winston.format.printf((info: LoggerInfo) => renderLog(info, false)),
  winston.format.colorize({ all: true }),
);

/**
 * File formatter optimized for human-readable persisted logs.
 *
 * Includes timestamp information and uses the same structural rendering as the
 * console formatter for consistency across transports.
 */
const fileFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss (Z)' }),
  normalizeError(),
  collectMetadata(),
  winston.format.printf((info: LoggerInfo) => renderLog(info, true)),
);

/**
 * Creates a Winston logger with the application formatting and transport configuration.
 *
 * When `options.streams` is omitted, the default console and file transports
 * are created, including a file handler for uncaught exceptions.
 *
 * When custom streams are provided, only the corresponding transports are
 * created. The `exceptions` stream, when provided, is registered as the handler
 * for uncaught exceptions. No default file transports are created.
 *
 * The console transport level is resolved from `options.consoleLevel`, then
 * `LOG_LEVEL`, and defaults to `silly`. The global logger level remains `silly`
 * so each transport can apply its own level independently.
 *
 * Winston does not terminate the process after logging an uncaught exception;
 * process termination is left to the application's exception handling logic.
 *
 * @param options - Logger configuration and optional output streams.
 * @returns Configured Winston logger instance.
 */
export function createLogger(
  options: CreateLoggerOptions = {},
): winston.Logger {
  const consoleLevel = options.consoleLevel
    ?? process.env.LOG_LEVEL
    ?? 'silly';

  if (!supportedConsoleLevels.includes(consoleLevel)) {
    throw new Error(
      `Invalid LOG_LEVEL "${consoleLevel}". Supported values: ${supportedConsoleLevels.join(', ')}.`,
    );
  }

  const transports = options.streams === undefined
    ? [
      new winston.transports.Console({
        level: consoleLevel,
        format: consoleFormat,
      }),
      new winston.transports.File({
        level: 'debug',
        filename: './logs/combined.log',
        format: fileFormat,
      }),
      new winston.transports.File({
        level: 'error',
        filename: './logs/errors.log',
        format: fileFormat,
      }),
    ]
    : [
      ...(options.streams.console === undefined
        ? []
        : [
          new winston.transports.Stream({
            stream: options.streams.console,
            level: consoleLevel,
            format: consoleFormat,
          }),
        ]),
      ...(options.streams.combined === undefined
        ? []
        : [
          new winston.transports.Stream({
            stream: options.streams.combined,
            level: 'debug',
            format: fileFormat,
          }),
        ]),
      ...(options.streams.errors === undefined
        ? []
        : [
          new winston.transports.Stream({
            stream: options.streams.errors,
            level: 'error',
            format: fileFormat,
          }),
        ]),
    ];

  const exceptionHandlers = options.streams === undefined
    ? [
      new winston.transports.File({
        level: 'error',
        filename: './logs/exceptions.log',
        format: fileFormat,
      }),
    ]
    : options.streams.exceptions === undefined
      ? []
      : [
        new winston.transports.Stream({
          stream: options.streams.exceptions,
          level: 'error',
          format: fileFormat,
        }),
      ];

  return winston.createLogger({
    // Keep the global level at 'silly' so Winston passes all log messages to the
    // transports, allowing each transport to apply its own level independently.
    level: 'silly',

    // Let the application's uncaughtException handler in main.ts control process
    // termination instead of allowing Winston to exit immediately after logging.
    exitOnError: false,

    transports,
    ...(exceptionHandlers.length > 0 ? { exceptionHandlers } : {}),
  });
}
