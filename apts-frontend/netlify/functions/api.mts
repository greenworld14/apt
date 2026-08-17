import { getDatabase } from "@netlify/database";
import type { Config } from "@netlify/functions";
import { compare, hash } from "bcryptjs";

const allowedRoles = new Set(["developer", "bidder", "manager"]);
const corsHeaders = {
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
  "Access-Control-Allow-Origin": "*",
};

interface UserRow {
  id: string;
  password_hash: string;
  role: string;
  theme_preference: string | null;
  username: string;
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

async function readBody(req: Request) {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function errorCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }

  return String(error.code);
}

async function hashToken(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );

  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function bearerToken(req: Request) {
  const authorization = req.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return null;
  return authorization.slice(7).trim() || null;
}

async function authenticatedUser(req: Request) {
  const token = bearerToken(req);
  if (!token) return null;

  const db = getDatabase();
  const tokenHash = await hashToken(token);
  const rows = await db.sql`
    SELECT u.id, u.username, u.password_hash, u.role, u.theme_preference
    FROM auth_sessions AS sessions
    JOIN users AS u ON u.id = sessions.user_id
    WHERE sessions.token_hash = ${tokenHash}
      AND sessions.expires_at > CURRENT_TIMESTAMP
    LIMIT 1
  `;

  return (rows[0] as UserRow | undefined) ?? null;
}

async function register(req: Request) {
  const body = await readBody(req);
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const role = typeof body?.role === "string" ? body.role : "";

  if (username.length < 3 || username.length > 100) {
    return json({ error: "Username must be between 3 and 100 characters." }, 400);
  }
  if (password.length < 6) {
    return json({ error: "Password must contain at least 6 characters." }, 400);
  }
  if (!allowedRoles.has(role)) {
    return json({ error: "Role must be developer, bidder, or manager." }, 400);
  }

  try {
    const db = getDatabase();
    const passwordHash = await hash(password, 12);
    const rows = await db.sql`
      INSERT INTO users (username, password_hash, role)
      VALUES (${username}, ${passwordHash}, ${role})
      RETURNING id, username, role
    `;
    const user = rows[0] as Pick<UserRow, "id" | "username" | "role">;

    return json({ id: user.id, name: user.username, role: user.role }, 201);
  } catch (error) {
    if (errorCode(error) === "23505") {
      return json({ error: "That username is already registered." }, 409);
    }
    return json({ error: "Registration could not be completed." }, 500);
  }
}

async function login(req: Request) {
  const body = await readBody(req);
  const username = typeof body?.name === "string" ? body.name.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (!username || !password) {
    return json({ error: "Username and password are required." }, 400);
  }

  const db = getDatabase();
  const rows = await db.sql`
    SELECT id, username, password_hash, role, theme_preference
    FROM users
    WHERE username = ${username}
    LIMIT 1
  `;
  const user = rows[0] as UserRow | undefined;

  if (!user || !(await compare(password, user.password_hash))) {
    return json({ error: "Invalid credentials." }, 401);
  }

  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const tokenHash = await hashToken(token);
  await db.sql`DELETE FROM auth_sessions WHERE expires_at <= CURRENT_TIMESTAMP`;
  await db.sql`
    INSERT INTO auth_sessions (token_hash, user_id, expires_at)
    VALUES (${tokenHash}, ${user.id}, CURRENT_TIMESTAMP + INTERVAL '1 day')
  `;

  return json({ id: user.id, name: user.username, role: user.role, token });
}

async function getProfile(req: Request) {
  const user = await authenticatedUser(req);
  if (!user) return json({ error: "Unauthorized." }, 401);

  return json({
    id: user.id,
    username: user.username,
    role: user.role,
    theme_preference: user.theme_preference ?? "dark",
  });
}

async function getTheme(req: Request) {
  const user = await authenticatedUser(req);
  if (!user) return json({ error: "Unauthorized." }, 401);
  return json({ theme_preference: user.theme_preference ?? "dark" });
}

async function updateTheme(req: Request) {
  const user = await authenticatedUser(req);
  if (!user) return json({ error: "Unauthorized." }, 401);

  const body = await readBody(req);
  const theme = body?.theme_preference;
  if (theme !== "light" && theme !== "dark") {
    return json({ error: "Theme must be light or dark." }, 400);
  }

  const db = getDatabase();
  await db.sql`
    UPDATE users
    SET theme_preference = ${theme}
    WHERE id = ${user.id}
  `;
  return json({ success: true, theme_preference: theme });
}

async function health() {
  const db = getDatabase();
  await db.sql`SELECT 1`;
  return json({ status: "ok", database: "connected" });
}

export default async function handler(req: Request) {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const path = new URL(req.url).pathname.replace(/\/$/, "");

  try {
    if (path === "/api/health" && req.method === "GET") return await health();
    if (path === "/api/auth/register" && req.method === "POST") return await register(req);
    if (path === "/api/auth/login" && req.method === "POST") return await login(req);
    if (path === "/api/auth/me" && req.method === "GET") return await getProfile(req);
    if (path === "/api/auth/theme" && req.method === "GET") return await getTheme(req);
    if (path === "/api/auth/theme" && req.method === "PATCH") return await updateTheme(req);
    return json({ error: "API route not found." }, 404);
  } catch {
    return json({ error: "The API request could not be completed." }, 500);
  }
}

export const config: Config = {
  path: ["/api/health", "/api/auth/*"],
};
