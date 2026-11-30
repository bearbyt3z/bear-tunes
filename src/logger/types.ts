import type { Writable } from 'node:stream';
import type { TransformableInfo } from 'logform';

/**
 * Represents any value that can be attached to a log entry as structured
 * context or error data.
 *
 * The union intentionally includes plain objects, primitives, `Error`,
 * `null`, and `undefined` so the logger can normalize and render values
 * explicitly without relying on implicit object stringification.
 */
export type LoggerValue =
  | Error
  | object
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined;

/**
 * Winston log payload extended with fields used internally by the custom
 * formatting pipeline.
 *
 * @property error - Raw error value passed by the caller.
 * @property errorMessage - Human-readable error representation derived from `error`.
 * @property errorStack - Stack trace extracted from `Error` instances.
 * @property metadata - Additional non-reserved log properties collected for structured rendering.
 * @property timestamp - Formatted timestamp added by Winston's timestamp formatter.
 */
export type LoggerInfo = TransformableInfo & {
  error?: LoggerValue;
  errorMessage?: string;
  errorStack?: string;
  metadata?: Record<string, LoggerValue>;
  timestamp?: string;
};

/**
 * Writable streams used as destinations for individual logger transports.
 *
 * When provided through {@link CreateLoggerOptions.streams}, only transports
 * corresponding to defined streams are created.
 */
export interface LoggerOutputStreams {
  /** Stream receiving console log output. */
  console?: Writable;

  /** Stream receiving combined log output (debug level and higher). */
  combined?: Writable;

  /** Stream receiving error-level log output. */
  errors?: Writable;

  /** Stream receiving uncaught exception output. */
  exceptions?: Writable;
}

/**
 * Options used to configure a logger instance.
 */
export interface CreateLoggerOptions {
  /**
   * Minimum log level for the console transport.
   *
   * Defaults to the `LOG_LEVEL` environment variable, or `silly` when unset.
   * Must be one of Winston's supported npm log levels.
   */
  consoleLevel?: string;

  /**
   * Custom writable destinations for logger output.
   *
   * When provided, only transports for the defined streams are created.
   * Default console and file transports are not created.
   */
  streams?: LoggerOutputStreams;
}
