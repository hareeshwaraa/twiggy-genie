import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query } from './db.js';
import { allergen } from './guards.js';

export const Profile = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string()).default([]),
  city: z.string().min(1),
  budget: z.number().positive().default(500),
  address: z.string().default(''),
});
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const tidy = p => ({ ...p, allergens: p.allergens.map(allergen) });

async function newToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await query(`insert into tokens (hash,user_id,expires_at) values ($1,$2, now() + interval '60 days')`, [sha(token), userId]);
  return token;
}
export async function createUser(email, password, profile) {
  const hash = password ? await bcrypt.hash(password, 10) : null;
  const [u] = await query('insert into users (email,password_hash,profile) values ($1,$2,$3) returning id', [email, hash, JSON.stringify(tidy(profile))]);
  return newToken(u.id);
}
export async function login(email, password) {
  const [u] = await query('select * from users where email=$1', [email]);
  if (!u?.password_hash || !(await bcrypt.compare(password, u.password_hash))) return null;
  return newToken(u.id);
}
export const saveProfile = (user, profile) => query('update users set profile=$2 where id=$1', [user.id, JSON.stringify(tidy(profile))]);

export async function requireUser(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer /i, '');
  const [u] = await query('select u.id, u.profile from tokens t join users u on u.id=t.user_id where t.hash=$1 and t.expires_at > now()', [sha(token)]);
  if (!u) return res.status(401).json({ error: 'bad or missing token' });
  req.user = u;
  req.token = token;
  next();
}
