import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Vang het type van een Supabase-mail-link (invite/recovery) en eventuele
// linkfouten op vóórdat de client de URL-hash verwerkt en leegmaakt.
function initialAuthParams(): URLSearchParams {
  const params = new URLSearchParams(window.location.search);
  const hash = window.location.hash.replace(/^#/, '');
  if (hash) {
    for (const [key, value] of new URLSearchParams(hash)) {
      if (!params.has(key)) params.set(key, value);
    }
  }
  return params;
}

const authParams = initialAuthParams();

/** 'invite', 'recovery', 'signup', ... als de pagina via een mail-link is geopend. */
export const initialAuthLinkType: string | null = authParams.get('type');

/** True als de mail-link verlopen/ongeldig was (fout in de URL). */
export const initialAuthLinkFailed: boolean = Boolean(
  authParams.get('error') || authParams.get('error_code') || authParams.get('error_description'),
);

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
