CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    username text NOT NULL UNIQUE,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'developer', 'bidder', 'manager')),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    openai_api_key text,
    preferred_ai_model text DEFAULT 'gpt-4o',
    deepseek_api_key text,
    theme_preference text DEFAULT 'dark' CHECK (theme_preference IN ('light', 'dark'))
);

CREATE TABLE auth_sessions (
    token_hash text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamp without time zone NOT NULL
);

CREATE INDEX auth_sessions_user_id_idx ON auth_sessions(user_id);
CREATE INDEX auth_sessions_expires_at_idx ON auth_sessions(expires_at);
