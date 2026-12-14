# Pixora

Pixora is a photo and video sharing platform in the Emnity ecosystem.

## Current stage

**Stage 2 — shared database foundation.**

The current build removes all invented demo accounts and sample posts. It includes:
- A responsive Pixora interface and navigation shell.
- An empty Stories row that will be populated from real Emnity connections.
- An empty feed rather than fabricated posts.
- A PostgreSQL connection using the existing Emnity Railway database.
- Health endpoints for checking the Pixora service and database connection.

The account list and feed intentionally remain empty until secure Emnity sign-in linking is implemented. Emnity currently uses a host-only `emnity.sid` session cookie with `SameSite=Lax`; Pixora runs on a separate Railway service/domain and must not attempt to read or forge that session. The next integration step is a short-lived, one-time authorization handoff between the two services.

## Railway setup

In the Pixora service's Variables tab, set:

```env
DATABASE_URL=${{postgres.DATABASE_URL}}
```

Use the exact Railway service name in the reference. In this project it is `postgres`.

Pixora connects to the existing database but does not create, alter, or own Emnity's `users`, `emnity_sessions`, or Plus tables. The current database connection is read-only at the application level: the health endpoints only run SELECT queries.

## Run locally

Requires Node.js 20+ and the Emnity PostgreSQL connection string in `DATABASE_URL`.

```bash
npm install
npm start
```

Open `http://localhost:3000`.

Health endpoints:
- `GET /api/health` — service and database status.
- `GET /api/emnity/status` — database connectivity.

## Planned stages

1. Foundation and responsive interface.
2. Shared Emnity identity, secure account linking, profiles, follows, privacy, and real feed data.
3. Posts, Reels, and 24-hour Stories.
4. Pixora notifications and Pixora-only messaging.
5. Emnity Plus entitlement integration.

## TikTok-style interface (phone + iPad)

On phones, iPads and any touch-first device (`pointer: coarse`, or a window under 1100px) Pixora switches to a
TikTok-style layout. Desktop keeps the original sidebar layout.

- **Home** is a full-screen vertical feed with swipe snapping. Tabs: Following / For You / Sparks.
- Double-tap to like, tap to pause, drag the bottom bar to scrub, right-hand action rail, comment bottom sheet.
- **Explore** has working search (people + captions), a Stories row and a thumbnail grid that opens the full-screen viewer.
- **Inbox** combines Messages and Activity (likes, comments, follows, messages) with an unread badge.
- Shared links (`/?post=ID`) open the post in the viewer.

Files: `public/reels.js` (feed, viewer, sheets), `public/tiktok.css` (theme). Change the accent colours in the
`:root` block at the top of `tiktok.css`.

New API endpoints: `GET /api/posts/:id`, `GET /api/search?q=`, `GET /api/notifications/unread-count`.
`like`, `save` and `follow` also accept an explicit desired state (`{liked}`, `{saved}`, `{follow}`).
