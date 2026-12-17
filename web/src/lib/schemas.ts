import { z } from 'zod';
import { PRIORITIES } from './types';

// Client-side validation is for usability ONLY. The API re-validates everything.
export const loginSchema = z.object({ email: z.string().trim().min(1, 'Email is required').email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
export const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  orgName: z.string().trim().min(2, 'Organization name must be at least 2 characters').max(120),
  email: z.string().trim().min(1, 'Email is required').email('Enter a valid email'),
  password: z.string().min(10, 'Password must be at least 10 characters').max(128),
});
export const projectSchema = z.object({
  key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Key: 2-10 characters, A-Z and 0-9, starting with a letter'),
  name: z.string().trim().min(1, 'Name is required').max(160),
  description: z.string().max(5000).optional(),
});
export const taskCreateSchema = z.object({ title: z.string().trim().min(1, 'Title is required').max(300), priority: z.enum(PRIORITIES), dueDate: z.string().optional() });
export const inviteSchema = z.object({ email: z.string().trim().min(1, 'Email is required').email('Enter a valid email'), role: z.enum(['project_manager', 'member', 'auditor']) });
export const nameSchema = z.object({ name: z.string().trim().min(1, 'Name is required').max(120) });
export const commentSchema = z.object({ body: z.string().trim().min(1, 'Write something first').max(10000) });
