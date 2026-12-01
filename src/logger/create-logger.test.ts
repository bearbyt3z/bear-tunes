import { once } from 'node:events';
import process from 'node:process';
import { Writable } from 'node:stream';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { createLogger } from './create-logger.js';

function createWritableStream(): Writable {
  return new Writable({
    write(_chunk, _encoding, callback): void {
      callback();
    },
  });
}

interface CapturedStream {
  stream: Writable;
  getOutput: () => string;
}

function createCapturedStream(): CapturedStream {
  let output = '';

  const stream = new Writable({
    write(chunk: Buffer | string, _encoding, callback): void {
      output += chunk.toString();
      callback();
    },
  });

  return {
    stream,
    getOutput: () => output,
  };
}

async function finishLogger(
  logger: ReturnType<typeof createLogger>,
): Promise<void> {
  const finished = once(logger, 'finish');

  logger.end();

  await finished;
}

beforeEach(() => {
  vi.stubEnv('LOG_LEVEL', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('createLogger', () => {
  describe('logger configuration', () => {
    it('uses silly as the global log level', () => {
      const logger = createLogger({
        streams: {},
      });

      expect(logger.level).toBe('silly');
    });

    it('disables automatic process termination after uncaught exceptions', () => {
      const logger = createLogger({
        streams: {},
      });

      expect(logger.exitOnError).toBe(false);
    });

    it('does not create default transports when custom streams are provided', () => {
      const logger = createLogger({
        streams: {},
      });

      expect(logger.transports).toHaveLength(0);
    });

    it('creates transports only for the provided output streams', () => {
      const logger = createLogger({
        streams: {
          combined: createWritableStream(),
          errors: createWritableStream(),
        },
      });

      const transportLevels = logger.transports
        .map((transport) => transport.level)
        .sort();

      expect(transportLevels).toEqual([
        'debug',
        'error',
      ]);
    });
  });

  describe('console log level configuration', () => {
    it('defaults to silly when LOG_LEVEL is not set', () => {
      const logger = createLogger({
        streams: {
          console: createWritableStream(),
        },
      });

      expect(logger.transports[0]?.level).toBe('silly');
    });

    it('uses LOG_LEVEL when consoleLevel is not provided', () => {
      vi.stubEnv('LOG_LEVEL', 'warn');

      const logger = createLogger({
        streams: {
          console: createWritableStream(),
        },
      });

      expect(logger.transports[0]?.level).toBe('warn');
    });

    it('prioritizes consoleLevel over LOG_LEVEL', () => {
      vi.stubEnv('LOG_LEVEL', 'trace');

      const logger = createLogger({
        consoleLevel: 'debug',
        streams: {
          console: createWritableStream(),
        },
      });

      expect(logger.transports[0]?.level).toBe('debug');
    });

    it.each([
      'error',
      'warn',
      'info',
      'http',
      'verbose',
      'debug',
      'silly',
    ])('accepts supported console level "%s"', (consoleLevel) => {
      const logger = createLogger({
        consoleLevel,
        streams: {
          console: createWritableStream(),
        },
      });

      expect(logger.transports[0]?.level).toBe(consoleLevel);
    });

    it('throws when consoleLevel is not a supported log level', () => {
      expect(() => createLogger({
        consoleLevel: 'trace',
        streams: {},
      })).toThrow('Invalid LOG_LEVEL "trace".');
    });

    it('throws when LOG_LEVEL is not a supported log level', () => {
      vi.stubEnv('LOG_LEVEL', 'trace');

      expect(() => createLogger({
        streams: {},
      })).toThrow('Invalid LOG_LEVEL "trace".');
    });
  });
});

describe('transport log filtering', () => {
  it('applies each transport log level independently', async () => {
    const consoleOutput = createCapturedStream();
    const combinedOutput = createCapturedStream();
    const errorsOutput = createCapturedStream();

    const logger = createLogger({
      consoleLevel: 'warn',
      streams: {
        console: consoleOutput.stream,
        combined: combinedOutput.stream,
        errors: errorsOutput.stream,
      },
    });

    logger.log('error', 'error message');
    logger.log('warn', 'warn message');
    logger.log('info', 'info message');
    logger.log('http', 'http message');
    logger.log('verbose', 'verbose message');
    logger.log('debug', 'debug message');
    logger.log('silly', 'silly message');

    await finishLogger(logger);

    const consoleLog = consoleOutput.getOutput();
    const combinedLog = combinedOutput.getOutput();
    const errorsLog = errorsOutput.getOutput();

    // Console transport receives warn and error messages only.
    expect(consoleLog).toContain('warn message');
    expect(consoleLog).toContain('error message');
    expect(consoleLog).not.toContain('info message');
    expect(consoleLog).not.toContain('debug message');
    expect(consoleLog).not.toContain('silly message');
    expect(consoleLog).not.toContain('http message');
    expect(consoleLog).not.toContain('verbose message');

    // Combined transport receives debug and more severe messages.
    // Its filtering is independent of the console level.
    expect(combinedLog).toContain('debug message');
    expect(combinedLog).toContain('verbose message');
    expect(combinedLog).toContain('info message');
    expect(combinedLog).toContain('warn message');
    expect(combinedLog).toContain('error message');
    expect(combinedLog).toContain('http message');
    expect(combinedLog).not.toContain('silly message');

    // Errors transport receives error messages only.
    expect(errorsLog).toContain('error message');
    expect(errorsLog).not.toContain('warn message');
    expect(errorsLog).not.toContain('info message');
    expect(errorsLog).not.toContain('debug message');
    expect(errorsLog).not.toContain('silly message');
    expect(errorsLog).not.toContain('http message');
    expect(errorsLog).not.toContain('verbose message');
  });
});

describe('log message formatting', () => {
  it('renders the message as the first line when no metadata is provided', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.info('Application started');

    await finishLogger(logger);

    const lines = output.getOutput().trimEnd().split('\n');

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/Application started$/);
  });

  it('renders metadata fields in alphabetical order', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.info('Track processed', {
      trackUrl: 'https://example.com/track',
      title: 'Test Track',
      artist: 'Test Artist',
      attempt: 2,
    });

    await finishLogger(logger);

    const lines = output.getOutput().trimEnd().split('\n');

    expect(lines[0]).toMatch(/Track processed$/);
    expect(lines.slice(1)).toEqual([
      '└─ artist: Test Artist',
      '└─ attempt: 2',
      '└─ title: Test Track',
      '└─ trackUrl: https://example.com/track',
    ]);
  });

  it('serializes metadata values into readable strings', async () => {
    const output = createCapturedStream();
    const circularValue: unknown[] = [];

    circularValue.push(circularValue);

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.info('Metadata values', {
      stringValue: 'plain text',
      numberValue: 42,
      booleanValue: true,
      nullValue: null,
      bigintValue: 123n,
      symbolValue: Symbol('track'),
      objectValue: {
        id: 123,
        active: true,
      },
      arrayValue: ['first', 'second'],
      circularValue,
      undefinedValue: undefined,
    });

    await finishLogger(logger);

    const log = output.getOutput();

    expect(log).toContain('└─ stringValue: plain text');
    expect(log).toContain('└─ numberValue: 42');
    expect(log).toContain('└─ booleanValue: true');
    expect(log).toContain('└─ nullValue: null');
    expect(log).toContain('└─ bigintValue: 123');
    expect(log).toContain('└─ symbolValue: Symbol(track)');
    expect(log).toContain('└─ objectValue: {"id":123,"active":true}');
    expect(log).toContain('└─ arrayValue: ["first","second"]');
    expect(log).toContain('└─ circularValue: [Unserializable value]');
    expect(log).not.toContain('undefinedValue');
  });

  it('renders undefined when JSON.stringify returns undefined', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.info('Metadata values', {
      value: {
        toJSON(): undefined {
          return undefined;
        },
      },
    });

    await finishLogger(logger);

    expect(output.getOutput()).toContain('└─ value: undefined');
  });

  it('uses the error message when its stack trace is unavailable in metadata', async () => {
    const output = createCapturedStream();
    const error = new Error('Metadata error');

    error.stack = undefined;

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.info('Metadata values', {
      metadataError: error,
    });

    await finishLogger(logger);

    expect(output.getOutput()).toContain(
      '└─ metadataError: Metadata error',
    );
  });

  it('omits unsupported function values from metadata', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.info('Metadata values', {
      callback: (): string => 'unsupported',
    });

    await finishLogger(logger);

    expect(output.getOutput()).not.toContain('callback');
  });
});

describe('error formatting', () => {
  it('renders an Error stack trace as an indented block', async () => {
    const output = createCapturedStream();
    const error = new Error('Unable to process track');

    error.stack = [
      'Error: Unable to process track',
      '    at processTrack (src/processor/index.ts:10:5)',
      '    at processFile (src/processor/index.ts:20:3)',
    ].join('\n');

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.error('Track processing failed', { error });

    await finishLogger(logger);

    const log = output.getOutput();

    expect(log).toContain([
      '└─ stack:',
      '    Error: Unable to process track',
      '        at processTrack (src/processor/index.ts:10:5)',
      '        at processFile (src/processor/index.ts:20:3)',
    ].join('\n'));
  });

  it('renders the error message when the stack trace is unavailable', async () => {
    const output = createCapturedStream();
    const error = new Error('Unable to read audio file');

    error.stack = undefined;

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.error('Audio file processing failed', { error });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ error:',
      '  └─ Unable to read audio file',
    ].join('\n'));
  });

  it('renders nested error causes in order', async () => {
    const output = createCapturedStream();

    const connectionError = new TypeError('Connection refused');
    const requestError = new Error('Request failed', {
      cause: connectionError,
    });
    const error = new Error('Unable to download artwork', {
      cause: requestError,
    });

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.error('Artwork download failed', { error });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ cause:',
      '  └─ Error: Request failed',
      '  └─ TypeError: Connection refused',
    ].join('\n'));
  });

  it('renders a non-Error cause as a serialized value', async () => {
    const output = createCapturedStream();

    const error = new Error('Request failed', {
      cause: {
        code: 'ETIMEDOUT',
        retryable: true,
      },
    });

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.error('Artwork download failed', { error });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ cause:',
      '  └─ {"code":"ETIMEDOUT","retryable":true}',
    ].join('\n'));
  });

  it('detects circular error cause chains', async () => {
    const output = createCapturedStream();
    const error = new Error('Circular failure');

    Object.defineProperty(error, 'cause', {
      value: error,
    });

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.error('Processing failed', { error });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ cause:',
      '  └─ [Circular error cause]',
    ].join('\n'));
  });

  it('renders non-Error error values as readable error messages', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.error('Artwork download failed', {
      error: {
        code: 'ETIMEDOUT',
        retryable: false,
      },
    });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ error:',
      '  └─ {"code":"ETIMEDOUT","retryable":false}',
    ].join('\n'));
  });

  it('renders a fallback for unsupported error causes', async () => {
    const output = createCapturedStream();

    const error = new Error('Request failed', {
      cause: (): string => 'unsupported',
    });

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.error('Artwork download failed', { error });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ cause:',
      '  └─ [Unsupported error cause]',
    ].join('\n'));
  });
});

describe('validation issues formatting', () => {
  it('renders validation issues with paths, codes, messages, and string inputs', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.warn('Validation failed', {
      issues: [
        {
          path: ['release', 0, 'id'],
          code: 'invalid_type',
          message: 'Expected string',
          input: 'invalid-id',
        },
        {
          path: ['track', 'title'],
          code: 'too_small',
          message: 'Title is required',
        },
      ],
    });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ issues:',
      '  └─ 1. release.0.id (invalid_type): Expected string (input: invalid-id)',
      '  └─ 2. track.title (too_small): Title is required',
    ].join('\n'));
  });

  it('formats scalar paths and filters unsupported path segments', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.warn('Validation failed', {
      issues: [
        {
          path: 'release.id',
          code: 'custom',
          message: 'Invalid release ID',
        },
        {
          path: 0,
          code: 'custom',
          message: 'Invalid first entry',
        },
        {
          path: ['tracks', {}, 2, null, 'title'],
          code: 'invalid_type',
          message: 'Expected string',
        },
        {
          path: {
            key: 'tracks',
          },
          code: 'custom',
          message: 'Unsupported path',
        },
        {
          path: [],
          code: 'custom',
          message: 'Missing path',
        },
      ],
    });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ issues:',
      '  └─ 1. release.id (custom): Invalid release ID',
      '  └─ 2. 0 (custom): Invalid first entry',
      '  └─ 3. tracks.2.title (invalid_type): Expected string',
      '  └─ 4. custom: Unsupported path',
      '  └─ 5. custom: Missing path',
    ].join('\n'));
  });

  it('uses fallback values for malformed validation issues', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.warn('Validation failed', {
      issues: [
        null,
        'invalid issue',
        {
          path: ['track', 'title'],
          code: 42,
          message: null,
          input: 123,
        },
      ],
    });

    await finishLogger(logger);

    expect(output.getOutput()).toContain([
      '└─ issues:',
      '  └─ 1. [Invalid issue payload]',
      '  └─ 2. [Invalid issue payload]',
      '  └─ 3. track.title (unknown): Unknown validation error',
    ].join('\n'));

    expect(output.getOutput()).not.toContain('(input: 123)');
  });

  it('omits validation issues when the payload is not an array', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.warn('Validation failed', {
      issues: 'invalid payload',
    });

    await finishLogger(logger);

    expect(output.getOutput()).not.toContain('issues');
    expect(output.getOutput()).not.toContain('invalid payload');
  });
});

describe('default transport configuration', () => {
  it('creates the default transports and exception handler', () => {
    const listenerCount = process.listenerCount('uncaughtException');
    const logger = createLogger();

    try {
      expect(logger.transports).toHaveLength(4);

      expect(
        logger.transports.slice(0, 3).map((transport) => transport.level),
      ).toEqual([
        'silly',
        'debug',
        'error',
      ]);

      expect(logger.transports[1]).toHaveProperty('dirname', './logs');
      expect(logger.transports[1]).toHaveProperty('filename', 'combined.log');

      expect(logger.transports[2]).toHaveProperty('dirname', './logs');
      expect(logger.transports[2]).toHaveProperty('filename', 'errors.log');

      expect(logger.transports[3]).toHaveProperty(
        'transport.dirname',
        './logs',
      );
      expect(logger.transports[3]).toHaveProperty(
        'transport.filename',
        'exceptions.log',
      );

      expect(logger.transports[3]).toHaveProperty(
        'handleExceptions',
        true,
      );

      expect(process.listenerCount('uncaughtException')).toBe(
        listenerCount + 1,
      );
    } finally {
      logger.close();
    }

    expect(process.listenerCount('uncaughtException')).toBe(listenerCount);
  });
});

describe('console output formatting', () => {
  it('renders colored output without a timestamp', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        console: output.stream,
      },
    });

    logger.info('Console message');

    await finishLogger(logger);

    const log = output.getOutput();

    expect(log).toContain('Console message');
    expect(log).toContain('\u001B[');
    expect(log).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe('file output formatting', () => {
  it('includes a timestamp in the log header', async () => {
    const output = createCapturedStream();

    const logger = createLogger({
      streams: {
        combined: output.stream,
      },
    });

    logger.info('Timestamped message');

    await finishLogger(logger);

    const header = output.getOutput().split('\n')[0] ?? '';

    expect(header).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \([^)]*\) Timestamped message$/,
    );
  });
});

describe('exception handler lifecycle', () => {
  it('registers and removes an uncaughtException listener for a custom exception stream', () => {
    const listenerCount = process.listenerCount('uncaughtException');

    const logger = createLogger({
      streams: {
        exceptions: createWritableStream(),
      },
    });

    try {
      expect(process.listenerCount('uncaughtException')).toBe(
        listenerCount + 1,
      );
    } finally {
      logger.close();
    }

    expect(process.listenerCount('uncaughtException')).toBe(listenerCount);
  });

  it('does not register an uncaughtException listener without an exception stream', () => {
    const listenerCount = process.listenerCount('uncaughtException');

    const logger = createLogger({
      streams: {},
    });

    try {
      expect(process.listenerCount('uncaughtException')).toBe(listenerCount);
    } finally {
      logger.close();
    }
  });
});
