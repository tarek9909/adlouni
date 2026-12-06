import type { NextFunction, Request, Response } from 'express';
import pino from 'pino';
import { config } from '../config.ts';

/** Structured JSON logs; phone numbers and addresses are masked (TRD section 19). */
export const logger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  redact: {
    paths: ['req.headers.cookie', 'req.headers.authorization', '*.password', '*.phone', '*.address', 'body.phone', 'body.address', '*.street', '*.building', '*.floor', '*.referencePoint', '*.reference_point', 'body.street', 'body.building', 'body.floor', 'body.referencePoint'],
    censor: '[masked]',
  },
});

/** One short line per request: method, path, status, time. Example: "GET /api/v1/store/home 200 12ms". */
export function requestLog(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    process.stdout.write(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(0)}ms
`);
  });
  next();
}
