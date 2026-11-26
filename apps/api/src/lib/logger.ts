import pino from 'pino';
import { config } from '../config.ts';

/** Structured JSON logs; phone numbers and addresses are masked (TRD section 19). */
export const logger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  redact: {
    paths: ['req.headers.cookie', 'req.headers.authorization', '*.password', '*.phone', '*.address', 'body.phone', 'body.address'],
    censor: '[masked]',
  },
});
