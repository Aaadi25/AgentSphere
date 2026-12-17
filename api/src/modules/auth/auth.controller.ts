import { z } from 'zod';
import type { Request, Response } from 'express';
import { authService } from './auth.service';
import { body } from '../../middleware/core';

export const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10, 'Password must be at least 10 characters').max(128),
  name: z.string().trim().min(1).max(120),
  orgName: z.string().trim().min(2).max(120),
});
export const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1).max(128) });
export const tokenSchema = z.object({ refreshToken: z.string().min(20).max(200) });

export const authController = {
  async signup(req: Request, res: Response) { res.status(201).json({ data: await authService.signup(body(req)) }); },
  async login(req: Request, res: Response) {
    const b = body<z.infer<typeof loginSchema>>(req);
    res.json({ data: await authService.login(b.email, b.password, { requestId: req.id, ip: req.ip }) });
  },
  async refresh(req: Request, res: Response) { res.json({ data: await authService.refresh(body<{ refreshToken: string }>(req).refreshToken) }); },
  async logout(req: Request, res: Response) { await authService.logout(body<{ refreshToken: string }>(req).refreshToken); res.status(204).end(); },
  async me(req: Request, res: Response) { res.json({ data: await authService.me(req.auth!.userId) }); },
};
