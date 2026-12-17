import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncH, authenticate, validate } from '../../middleware/core';
import { authController as c, loginSchema, signupSchema, tokenSchema } from './auth.controller';

const limiter = rateLimit({ windowMs: 60_000, limit: process.env.NODE_ENV === 'test' ? 10_000 : 20, standardHeaders: true, legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } } });
export const authRoutes = Router();
authRoutes.post('/signup', limiter, validate(signupSchema), asyncH(c.signup));
authRoutes.post('/login', limiter, validate(loginSchema), asyncH(c.login));
authRoutes.post('/refresh', limiter, validate(tokenSchema), asyncH(c.refresh));
authRoutes.post('/logout', validate(tokenSchema), asyncH(c.logout));
authRoutes.get('/me', authenticate, asyncH(c.me));
