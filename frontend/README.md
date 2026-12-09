# Expense Tracker Frontend

React-based frontend for the Expense Tracker application.

## Setup

1. Install dependencies:
```bash
npm install
```

2. Start development server (with the backend running on port 2626, see the root README):
```bash
npm run dev
```

The application will be available at http://localhost:5173

## Build

To create a production build:
```bash
npm run build
```

## API Configuration

By default the frontend calls `/api` on its own origin: the Vite dev server proxies `/api` to the backend on `http://localhost:2626` (`vite.config.js`), and in Docker the backend serves the built frontend itself on port 2424.

To point a dev build at a backend on another origin, set `VITE_API_BASE_URL` in `.env` (see `.env.example`); that backend must allow the origin with `CORS_ORIGIN`.
