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
