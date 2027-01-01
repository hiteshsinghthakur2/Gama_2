export const SUPABASE_SETUP_SQL = `-- =========================================================================
-- CraftDaddy / BOS Cloud Storage Setup for Supabase
-- Run this script in your Supabase Dashboard: SQL Editor -> New Query -> Run
-- =========================================================================

-- 1. Create the user_data table if it doesn't already exist
CREATE TABLE IF NOT EXISTS public.user_data (
  id UUID DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  content JSONB NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  PRIMARY KEY (user_id, key_id)
);

-- 2. Migration: If user_data was previously created with UUID or auth constraints, fix them
DO $$
BEGIN
  -- Drop foreign key constraint on auth.users if it exists
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints 
    WHERE constraint_name = 'user_data_user_id_fkey' AND table_name = 'user_data'
  ) THEN
    ALTER TABLE public.user_data DROP CONSTRAINT user_data_user_id_fkey;
  END IF;

  -- Convert user_id column from UUID to TEXT if needed
  IF EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'user_data' AND column_name = 'user_id' AND data_type != 'text'
  ) THEN
    ALTER TABLE public.user_data ALTER COLUMN user_id TYPE TEXT USING user_id::TEXT;
  END IF;

  -- Ensure unique or primary key constraint on (user_id, key_id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint 
    WHERE conrelid = 'public.user_data'::regclass AND contype IN ('p', 'u')
  ) THEN
    ALTER TABLE public.user_data ADD CONSTRAINT user_data_user_id_key_id_key UNIQUE (user_id, key_id);
  END IF;
END $$;

-- 3. Enable Row Level Security (RLS)
ALTER TABLE public.user_data ENABLE ROW LEVEL SECURITY;

-- 4. Drop old conflicting policies if they exist
DROP POLICY IF EXISTS "Users can view their own data" ON public.user_data;
DROP POLICY IF EXISTS "Users can insert their own data" ON public.user_data;
DROP POLICY IF EXISTS "Users can update their own data" ON public.user_data;
DROP POLICY IF EXISTS "Users can delete their own data" ON public.user_data;
DROP POLICY IF EXISTS "Allow anon read-write access" ON public.user_data;
DROP POLICY IF EXISTS "Public access" ON public.user_data;

-- 5. Create policy allowing read and write via Anon Key
CREATE POLICY "Allow anon read-write access"
ON public.user_data
FOR ALL
TO anon, authenticated
USING (true)
WITH CHECK (true);

-- 6. Grant schema permissions to roles
GRANT ALL ON TABLE public.user_data TO anon, authenticated, service_role;
`;
