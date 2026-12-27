# Version Control System

A Git-like version control tool combining a Node.js content-addressed CLI (`init`, `add`, `commit`, `log`, `status`, `diff`, `push`, `pull`, `revert`), an Express + MongoDB + Socket.IO REST API (users, repositories, issues, commits, user activity), and a React (Vite) dashboard with a live contribution heatmap and repository commit history view.

## Project Structure

- `backend/` — Express REST API, Mongoose models, JWT auth/authorization middleware, Socket.IO server, content-addressed CLI, and automated tests.
- `frontend/` — React + Vite dashboard using Primer React, a shared Axios client (`src/api.js`), live activity heatmap, and repository commit browser.

## Setup

### 1. Prerequisites

- Node.js 18+
- MongoDB (local instance or Atlas connection string)
- AWS S3 bucket and credentials (only required for CLI `push` and `pull`)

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
| `VCS_API_URL` | CLI | `http://localhost:3000` | Optional API base URL for syncing commit metadata on `push` |
| `VCS_TOKEN` | CLI | — | Bearer JWT token used by `push` when calling `POST /repo/:repoId/commits` |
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

## Content-Addressed Commit Data Model

Each commit is identified by a **SHA-256 hash** computed from:

- `parent` commit ID (`null` for the first commit)
- `date` (ISO-8601 timestamp)
- `message`
- Sorted list of tracked `{ name, hash }` file entries (where each file hash is the SHA-256 of its content)

File contents are stored once inside `.apnaGit/objects/<file-sha256>`. When a subsequent commit references an unchanged file (even if re-staged), the existing object blob is reused instead of duplicated.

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

# Stage a file, a folder, or everything (skips .apnaGit and node_modules)
node path/to/backend/index.js add index.js
node path/to/backend/index.js add src/
node path/to/backend/index.js add .

# Create a content-addressed commit and update HEAD
node path/to/backend/index.js commit "Initial commit"

# View commit history from HEAD back through parents
node path/to/backend/index.js log

# Inspect staged, modified, and new (untracked) files
node path/to/backend/index.js status

# Show a line-by-line diff between working copy and HEAD (no external diff library)
node path/to/backend/index.js diff src/index.js

# Upload missing objects & commits to S3, and sync commit metadata to the REST API
# (set VCS_TOKEN in env to authorize POST /repo/:repoId/commits)
node path/to/backend/index.js push

# Pull commits, objects, and HEAD from S3 (paginated)
node path/to/backend/index.js pull

# Preview files that would be overwritten (accepts full hash or unique 7-char short prefix)
node path/to/backend/index.js revert a1b2c3d

# Confirm overwriting working directory files
node path/to/backend/index.js revert a1b2c3d --force
```

## API Routes

Protected routes require `Authorization: Bearer <token>`. Owner-only routes return `403` if the authenticated user does not own the target resource.

### Users

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/signup` | Public | Register a user (unique username/email, valid email, password ≥ 8 chars) |
| `POST` | `/login` | Public | Authenticate and return `{ token, userId }` |
| `GET` | `/allUsers` | Public | List all users (passwords excluded) |
| `GET` | `/userProfile/:id` | Public | Get a single user profile (password excluded) |
| `GET` | `/user/:userId/activity` | Public | Daily commit counts for the last 12 months |
| `PUT` | `/updateProfile/:id` | Bearer + Owner | Update email and/or password |
| `DELETE` | `/deleteProfile/:id` | Bearer + Owner | Delete the user profile |

### Repositories

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/repo/create` | Bearer | Create a repository and add its ID to the owner's `repositories` |
| `GET` | `/repo/all` | Public | List all repositories (owner populated without password) |
| `GET` | `/repo/name/:name` | Public | Fetch a single repository by name (or 404) |
| `GET` | `/repo/user/:userID` | Public | Fetch repositories owned by a user (`{ repositories: [] }` if none) |
| `GET` | `/repo/:id` | Public | Fetch a single repository by ID (or 404) |
| `PUT` | `/repo/update/:id` | Bearer + Owner | Update only fields provided in the request body |
| `PATCH` | `/repo/toggle/:id` | Bearer + Owner | Toggle repository `visibility` |
| `DELETE` | `/repo/delete/:id` | Bearer + Owner | Delete a repository and remove its ID from the owner |

### Commits

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/repo/:repoId/commits` | Bearer + Owner | Store commit metadata (`409` if hash already exists for repo) |
| `GET` | `/repo/:repoId/commits` | Public | List commits newest first with pagination (`?page=1&limit=10`) |

### Issues

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/issue/create` | Bearer | Create an issue (`repository` in body) and push ID to `repository.issues` |
| `POST` | `/repo/:repoId/issues` | Bearer | Create an issue for `:repoId` and push ID to `repository.issues` |
| `GET` | `/repo/:repoId/issues` | Public | List all issues for `:repoId` |
| `GET` | `/issue/:id` | Public | Fetch a single issue by ID (or 404) |
| `PUT` | `/issue/update/:id` | Bearer + Repo Owner | Update provided fields (`title`, `description`, `status`) |
| `DELETE` | `/issue/delete/:id` | Bearer + Repo Owner | Delete an issue and remove its ID from `repository.issues` |

## Known Limitations

- **No frontend repository/issue creation UI yet**: Repositories and issues are created via the REST API; the React UI covers Signup, Login, Dashboard, Profile (with live activity heatmap), and Repository Overview/Commits (`/repo/:repoId`).
- **No follow/star API endpoints yet**: The User schema includes `followedUsers` and `starRepos` fields, but follow/star endpoints and UI actions are not yet implemented.
- **No branching or commit deletion tracking**: `HEAD` always points to the latest commit in a single linear chain; deleted working-tree files are not yet tracked in commits.
- **CLI S3 auth**: `push` and `pull` require a valid `S3_BUCKET`, `AWS_REGION`, and AWS credentials; there is no local bare-remote fallback.
- **Single-origin CORS**: `FRONTEND_ORIGIN` accepts a single origin string.
