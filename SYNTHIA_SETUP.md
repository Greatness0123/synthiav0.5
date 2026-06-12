# SYNTHIA SETUP GUIDE

## Part 1: Supabase Initialization

### Step 1: Create Project
Create a new project at [supabase.com](https://supabase.com).

### Step 2: Storage
Create a public bucket named `synthia-frames`.

### Step 3: Database Schema
Copy the contents of `supabase_schema.sql` from the project root and run it in the Supabase SQL Editor.

## Part 2: Coordinator Setup

### Step 1: Install
```bash
cd coordinator
npm install
```

### Step 2: Environment
Create `.env` in `coordinator/`:
```env
SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...
```

### Step 3: Run
```bash
npm run dev
```
