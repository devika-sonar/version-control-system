# Version Control System

A Git-like version control tool combining a Node.js content-addressed CLI (`init`, `add`, `rm`, `commit`, `log`, `status`, `diff`, `login`, `push`, `pull`, `checkout`), an Express + MongoDB + Socket.IO REST API (users, repositories, issues, commits, user activity), and a React (Vite) dashboard with a live contribution heatmap and repository commit history view.

## Project Structure

- `backend/` — Express REST API, Mongoose models, JWT auth/visibility middleware, security middleware (`helmet`, `express-rate-limit`), Socket.IO server, content-addressed CLI, shared hashing module (`utils/commitHash.js`), and automated tests.
- `frontend/` — React + Vite dashboard using Primer React, a shared Axios client (`src/api.js`), live activity heatmap, and repository commit browser.

## Setup

### 1. Prerequisites

- Node.js 18+
- MongoDB (local instance or Atlas connection string)
- AWS S3 bucket and credentials (optional: only needed for CLI `push` to S3 and `pull`; use `push --api-only` without it)

### 2. Install Dependencies

```bash
cd backend
npm install

cd ../frontend
npm install
```

### 3. Environment Variables

Copy `.env.example` to `backend/.env` and `frontend/.env` (keeping only the variables each side needs) and fill in real values. Never commit `.env` files.

| Variable | Side | Default | Description |
| --- | --- | --- | --- |
| `MONGODB_URI` | Backend | — (required) | MongoDB connection string |
| `JWT_SECRET_KEY` | Backend | — (required) | Secret used to sign and verify JWT tokens |
| `PORT` | Backend | `3000` | Port for the HTTP and Socket.IO server |
| `FRONTEND_ORIGIN` | Backend | `http://localhost:5173` | Allowed CORS origin for API and Socket.IO |
| `S3_BUCKET` | CLI | — | S3 bucket name for `push`/`pull` (also saved in `.apnaGit/config.json`) |
| `AWS_REGION` | CLI | — | AWS region for S3 (also saved in `.apnaGit/config.json`) |
| `AWS_ACCESS_KEY_ID` | CLI | — | AWS access key (or use standard AWS profile/IAM role) |
| `AWS_SECRET_ACCESS_KEY` | CLI | — | AWS secret key (or use standard AWS profile/IAM role) |
| `VCS_AUTHOR` | CLI | OS username | Default author name written into `.apnaGit/config.json` |
| `VCS_REPO_ID` | CLI | — | Optional repository ID for syncing commit metadata on `push` |
| `VCS_API_URL` | CLI | `http://localhost:3000` | Optional API base URL for `login` and `push` metadata sync |
| `VCS_TOKEN` | CLI | — | Optional env override for the token stored by `login` in `.apnaGit/config.json` |
| `VITE_API_URL` | Frontend | `http://localhost:3000` | Base URL for the backend API |

### 4. Run the App & Tests

```bash
# Backend server
cd backend
npm start       # runs: node index.js start
npm run dev     # runs: node --watch index.js start

# Backend tests
npm test        # runs unit + API tests via node --test

# Frontend dev & build
cd ../frontend
npm run dev
npm run build
```

## Content-Addressed Commit Model & Integrity

Both the CLI and the REST API share the exact same commit hashing function in `backend/utils/commitHash.js` (`computeCommitId` and `sha256`).

Each commit ID is a **SHA-256 hash** computed from:

- `parent` commit ID (`null` for the first commit)
- `date` (ISO-8601 timestamp)
- `message`
- Sorted list of tracked `{ name, hash }` file entries (where each file hash is the SHA-256 of its content)

File contents are stored once inside `.apnaGit/objects/<file-sha256>`. When a subsequent commit references an unchanged file (even if re-staged), the existing object blob is reused instead of duplicated. Deleted files staged with `rm` are dropped from the next commit's file list.

On `POST /repo/:repoId/commits`, the server:

1. Recomputes the commit hash from `(files, message, parent, date)` and rejects mismatches with `400`.
2. Rejects commit dates in the future beyond 5 minutes of clock skew with `400`.
3. Requires any non-`null` `parent` hash to already exist in that repository (`400` otherwise) and rejects dates earlier than the parent commit's date (`400`).

On the CLI side, `safeJoin(root, relPath)` blocks absolute paths, Windows drive letters, and `..` path traversal across `add`, `rm`, `diff`, `checkout`, and S3 keys in `pull`. Both `readObject` and `pull` verify every blob's SHA-256 digest against its hash and throw `"Corrupted object"` on mismatch before writing/returning data.

```mermaid
flowchart LR
  HEAD[".apnaGit/HEAD"] --> C2["commits/<commit2-sha>/commit.json"]
  C2 -->|"parent"| C1["commits/<commit1-sha>/commit.json"]
  C1 -->|"parent: null"| NULL["null"]

  C2 -->|"a.txt (modified)"| O1v2["objects/<sha256-a-v2>"]
  C2 -->|"b.txt (reused)"| O2["objects/<sha256-b>"]

  C1 -->|"a.txt"| O1v1["objects/<sha256-a-v1>"]
  C1 -->|"b.txt"| O2
```

### Local `commit.json` Schema

```json
{
  "id": "e3b0c442...",
  "parent": "9f86d081...",
  "message": "Update README",
  "author": "alice",
  "date": "2026-12-28T10:00:00.000Z",
  "files": [
    { "name": "README.md", "hash": "4e074085..." },
    { "name": "src/index.js", "hash": "2c26b46b..." }
  ]
}
```

### MongoDB `Commit` Schema

| Field | Type | Notes |
| --- | --- | --- |
| `repository` | `ObjectId` (ref `Repository`) | Required, indexed |
| `hash` | `String` | SHA-256 commit ID (unique per repository) |
| `parent` | `String \| null` | Parent commit hash (`null` for root commit) |
| `message` | `String` | Required |
| `author` | `ObjectId` (ref `User`) | Required, indexed |
| `date` | `Date` | Required |
| `fileCount` | `Number` | Non-negative count of files in the commit |
| `files` | `[{ name, hash }]` | File manifest for the "Files in this commit" UI |

## CLI Usage

Run commands from the directory you want to track (pointing `node` at `backend/index.js`):

```bash
# Initialize a new repository (.apnaGit/{commits,staging,objects,config.json})
node path/to/backend/index.js init --author alice --repo <repoId> --api-url http://localhost:3000

# Authenticate with the API (hidden password prompt; stores token in .apnaGit/config.json with mode 600)
node path/to/backend/index.js login alice@example.com

# Stage a file, a folder, or everything (skips .apnaGit and node_modules)
node path/to/backend/index.js add index.js
node path/to/backend/index.js add src/
node path/to/backend/index.js add .

# Remove a tracked file and stage its deletion for the next commit
node path/to/backend/index.js rm old-file.js

# Create a content-addressed commit (drops staged deletions) and update HEAD
node path/to/backend/index.js commit "Initial commit"

# View commit history from HEAD back through parents
node path/to/backend/index.js log

# Inspect staged files, staged deletions, modified, deleted, and new (untracked) files
node path/to/backend/index.js status

# Show a line-by-line diff between working copy and HEAD (no external diff library)
node path/to/backend/index.js diff src/index.js

# Upload missing objects & commits to S3, and sync commit metadata to the REST API
# (uses token saved by 'login'; VCS_TOKEN env var overrides it if set)
node path/to/backend/index.js push

# Push without AWS: skip S3 and only sync commit metadata to the website/API
node path/to/backend/index.js push --api-only

# Push to S3 only, without calling the API
node path/to/backend/index.js push --no-api
# (If S3 is not configured, push automatically skips S3 and syncs to the API instead.)

# Pull commits and integrity-verified objects from S3
# Only advances HEAD on fast-forward; stops without changing HEAD if histories diverged
node path/to/backend/index.js pull

# Preview files to be written and tracked files to be deleted (accepts full ID or unique short prefix)
node path/to/backend/index.js checkout a1b2c3d

# Confirm checkout (writes files, removes tracked files not in target commit, and moves HEAD)
node path/to/backend/index.js checkout a1b2c3d --force

# Deprecated alias for checkout (prints a deprecation warning)
node path/to/backend/index.js revert a1b2c3d --force
```

## Repository Visibility Rules

- Public repositories (`visibility !== false`) are readable by everyone.
- Private repositories (`visibility === false`) are visible **only** to their owner.
- Read routes use `optionalAuth` (populates `req.user` when a valid Bearer token is present; never fails when missing or invalid):
  - `GET /repo/all` and `GET /repo/user/:userID` omit private repositories for non-owners.
  - Direct lookups (`GET /repo/:id`, `GET /repo/name/:name`, `GET /repo/:repoId/commits`, `GET /repo/:repoId/issues`, `GET /issue/:id`) return **`404`** (not `403`) for non-owners so private repository existence is not leaked (`GET /issue/:id` returns `{ error: "Issue not found!" }` for private or orphaned issues).
  - Issue creation (`POST /issue/create` and `POST /repo/:repoId/issues`) returns **`404`** (`{ error: "Repository not found!" }`) when a non-owner attempts to open an issue on a private repository; any logged-in user can still create issues on public repositories.
- The frontend displays `"Repository not found or private."` on `404`.

## Security & Cascade Deletes

- **`helmet`** sets secure HTTP response headers across the API.
- **Rate limiting** (`express-rate-limit`): `/login` and `/signup` are limited to 10 requests per 15 minutes per IP.
- **User privacy**: `GET /allUsers` requires authentication and returns only `_id` and `username` (no `email` or `password`).
- **Cascade deletes**:
  - Deleting a repository deletes its issues and commits and removes its ID from the owner's `repositories` and other users' `starRepos`.
  - Deleting a user deletes their repositories, those repositories' issues and commits, commits authored by that user, and pulls references from other users' `followedUsers` and `starRepos`.

## API Routes

Protected routes require `Authorization: Bearer <token>`. Owner-only routes return `403` if the authenticated user does not own the target resource.

### Users

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/signup` | Public (rate limited) | Register a user (unique username/email, valid email, password ≥ 8 chars) |
| `POST` | `/login` | Public (rate limited) | Authenticate and return `{ token, userId }` |
| `GET` | `/allUsers` | Bearer | List users (`_id` and `username` only) |
| `GET` | `/userProfile/:id` | Public | Get a single user profile (password excluded) |
| `GET` | `/user/:userId/activity` | Public | Daily commit counts for the last 12 months |
| `PUT` | `/updateProfile/:id` | Bearer + Owner | Update email and/or password |
| `DELETE` | `/deleteProfile/:id` | Bearer + Owner | Delete profile and cascade to owned repos, issues, commits, and refs |

### Repositories

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/repo/create` | Bearer | Create a repository and add its ID to the owner's `repositories` |
| `GET` | `/repo/all` | Optional Bearer | List visible repositories (owner populated without password) |
| `GET` | `/repo/name/:name` | Optional Bearer | Fetch a visible repository by name (`404` if missing/private) |
| `GET` | `/repo/user/:userID` | Optional Bearer | Fetch visible repositories owned by a user (`{ repositories: [] }` if none) |
| `GET` | `/repo/:id` | Optional Bearer | Fetch a visible repository by ID (`404` if missing/private) |
| `PUT` | `/repo/update/:id` | Bearer + Owner | Update only fields provided in the request body |
| `PATCH` | `/repo/toggle/:id` | Bearer + Owner | Toggle repository `visibility` |
| `DELETE` | `/repo/delete/:id` | Bearer + Owner | Delete repository and cascade to its issues, commits, and refs |

### Commits

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/repo/:repoId/commits` | Bearer + Owner | Validate hash/date/parent and store commit metadata (`409` on duplicate hash) |
| `GET` | `/repo/:repoId/commits` | Optional Bearer | List commits newest first with pagination (`?page=1&limit=10`; `404` if private/missing) |

### Issues

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/issue/create` | Bearer | Create an issue (`repository` in body; `404` if private and not owner) and push ID to `repository.issues` |
| `POST` | `/repo/:repoId/issues` | Bearer | Create an issue for `:repoId` (`404` if private and not owner) and push ID to `repository.issues` |
| `GET` | `/repo/:repoId/issues` | Optional Bearer | List all issues for `:repoId` (`404` if private/missing) |
| `GET` | `/issue/:id` | Optional Bearer | Fetch a single issue by ID (`404` `{ error: "Issue not found!" }` if missing, orphaned, or in a private repo for non-owners) |
| `PUT` | `/issue/update/:id` | Bearer + Repo Owner | Update provided fields (`title`, `description`, `status`) |
| `DELETE` | `/issue/delete/:id` | Bearer + Repo Owner | Delete an issue and remove its ID from `repository.issues` |

## Known Limitations

- **No branches or merges**: `HEAD` tracks a single linear commit chain. `pull` only fast-forwards `HEAD` and aborts if local and remote histories diverge; resolving divergence requires manual action.
- **Single-user sync**: `push` and `pull` sync directly to a shared S3 prefix (`objects/`, `commits/`, `HEAD`) with no per-user ref locking or optimistic concurrency control on S3 objects.
- **`localStorage` JWT token tradeoff**: The React frontend stores the JWT in `localStorage` for simplicity, which is accessible to JavaScript if an XSS vulnerability occurs (HttpOnly, Secure, SameSite cookies would offer stronger protection).
- **In-memory rate limiting**: `express-rate-limit` uses its default in-memory store, which resets on server restarts and is not shared across multiple server instances (use a Redis/shared store in production).
- **CLI file permissions on Windows**: `login` sets mode `0o600` on `.apnaGit/config.json`, which enforces owner-only permissions on POSIX systems; Windows uses NTFS ACLs instead of POSIX mode bits.
- **No frontend repository/issue creation UI yet**: Repositories and issues are created via the REST API; the React UI covers Signup, Login, Dashboard, Profile (with live activity heatmap), and Repository Overview/Commits (`/repo/:repoId`).
- **No follow/star API endpoints yet**: The User schema includes `followedUsers` and `starRepos` fields (cleaned up on cascade delete), but follow/star endpoints and UI actions are not yet implemented.
- **Single-origin CORS & S3 credentials**: `FRONTEND_ORIGIN` accepts a single origin string, and CLI `push`/`pull` require a configured `S3_BUCKET`, `AWS_REGION`, and AWS credentials (no local bare-remote fallback).
