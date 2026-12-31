# ClientProof

Client approvals without the confusion. ClientProof keeps a video project's scope, revisions and decisions together; Claude can prepare drafts through MCP, while the owner edits and publishes them.

## Local setup

1. Install Node.js 20.9 or later and run `npm install`.
2. Create a Supabase project and run `supabase/migrations/202612310001_clientproof.sql` in its SQL editor.
3. Copy the workspace UUID returned by `select id from public.workspaces limit 1;`.
4. Copy `.env.example` to `.env.local`; fill in the Supabase URL, Supabase secret key, workspace ID, MCP key, dashboard password, a long random session secret and the app URL.
5. Run `npm run dev`.

The application performs all Supabase access in server code with `SUPABASE_SECRET_KEY`. RLS is enabled and browser access is revoked. Never put this key in a `NEXT_PUBLIC_` variable.

## MCP connector

The stateless Streamable HTTP MCP endpoint is `/mcp`. In Claude, add a custom remote connector with the deployed URL `https://YOUR_DOMAIN/mcp`, choose bearer token authentication, and enter the value of `MCP_API_KEY`. The server registers `create_approval_draft`, `list_approval_requests`, and `get_approval_request`. Drafts stay drafts until the owner explicitly publishes them.

## Owner dashboard

Open `/dashboard` and use `APP_PASSWORD`. The owner session is an HTTP-only signed cookie. Set `SESSION_SECRET` to a random value of at least 32 bytes.

No customer records are seeded. Integration testing should use a separately labelled QA workspace.
