import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** True als beide sleutels zijn ingevuld (in .env lokaal, of in Vercel). */
export const supabaseConfigured = Boolean(
  url && anonKey && !url.includes('jouw-project') && !anonKey.includes('plak-hier'),
);

/** Null als Supabase nog niet is gekoppeld; de app toont dan uitleg. */
export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url as string, anonKey as string)
  : null;
