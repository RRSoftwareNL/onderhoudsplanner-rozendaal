// Teamlid uitnodigen vanuit de planner, alleen door een beheerder.
//
// Route: tabblad Team in de planner -> deze Edge Function -> Supabase
// Auth Admin API (inviteUserByEmail). Zo hoeft "Allow new users to
// sign up" nooit open te staan voor een nieuw teamlid: uitnodigen kan
// altijd, ook als zelf aanmelden dicht staat.
//
// Beveiliging, in twee lagen:
//   1. In de planner zijn de uitnodigknoppen alleen zichtbaar voor
//      beheerders.
//   2. Deze functie controleert zelf ook wie er belt: de JWT van de
//      aanvrager wordt geverifieerd en in public.profiles moet
//      is_admin = true staan. Een niet-beheerder kan de functie dus
//      ook niet via een omweg (directe aanroep) gebruiken.
//
// Secrets: SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY zet Supabase zelf
// klaar in de Edge Function-omgeving; die hoef je niet in te vullen.
// De service_role key omzeilt alle beveiliging en mag nooit in de
// browser, in Vercel of in GitHub staan — alleen hier, server-side,
// gebruikt deze functie hem.
//
// Deployen (eenmalig, eerst in het testproject, daarna live):
//   Supabase dashboard -> Edge Functions -> Deploy a new function ->
//   Via editor, naam "invite-member", plak deze code, Deploy.
//   Laat "Verify JWT" voor deze functie AAN staan (anders dan bij
//   notify-new-account, waar een webhook zonder gebruikers-JWT belt).
// Er zijn geen extra secrets nodig.
//
// De uitnodigingslink stuurt het teamlid naar de planner (redirectTo
// uit de app; dat adres moet in Authentication -> URL Configuration
// bij de Redirect URLs staan, anders valt Supabase terug op de
// Site URL). Daar kiest het teamlid zelf een wachtwoord.

import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function fail(code: string, error: string, status: number): Response {
  return json({ ok: false, code, error }, status);
}

interface InviteBody {
  email?: unknown;
  name?: unknown;
  role?: unknown;
  redirectTo?: unknown;
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function cleanRedirect(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return fail('method_not_allowed', 'Alleen POST is toegestaan.', 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  // Legacy service_role key; nieuwere projecten hebben daarnaast
  // SUPABASE_SECRET_KEYS met een "default" secret key.
  let serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!serviceRoleKey) {
    try {
      const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<
        string,
        string
      >;
      serviceRoleKey = secretKeys['default'];
    } catch {
      serviceRoleKey = undefined;
    }
  }
  if (!supabaseUrl || !serviceRoleKey) {
    return fail(
      'not_configured',
      'De uitnodigfunctie is nog niet goed ingesteld in Supabase. Controleer de Edge Function en probeer het daarna opnieuw.',
      500,
    );
  }

  // Wie belt er? De planner stuurt de sessie-JWT van de ingelogde
  // gebruiker mee. Verify JWT staat aan, maar we controleren hier
  // zelf ook wie het is en of diegene beheerder is.
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return fail('not_authenticated', 'Log eerst in om een teamlid uit te nodigen.', 401);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const {
    data: { user },
    error: userError,
  } = await admin.auth.getUser(token);
  if (userError || !user) {
    return fail(
      'not_authenticated',
      'Je sessie is verlopen. Log opnieuw in en probeer het daarna nog een keer.',
      401,
    );
  }

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('id, email, is_admin')
    .eq('id', user.id)
    .maybeSingle();
  if (profileError) {
    console.error('Profiel ophalen mislukt', profileError.message);
    return fail('invite_failed', 'Uitnodigen mislukt. Probeer het opnieuw.', 500);
  }
  if (!profile?.is_admin) {
    return fail(
      'not_admin',
      'Alleen een beheerder kan teamleden uitnodigen.',
      403,
    );
  }

  let body: InviteBody;
  try {
    body = (await req.json()) as InviteBody;
  } catch {
    return fail('invalid_body', 'Ongeldige invoer. Vul een e-mailadres in.', 400);
  }

  const email = cleanText(body.email, 254).toLowerCase();
  const name = cleanText(body.name, 120);
  const role = cleanText(body.role, 120);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail(
      'invalid_email',
      'Dit e-mailadres lijkt niet te kloppen. Controleer het en probeer opnieuw.',
      400,
    );
  }
  if (user.email && email === user.email.toLowerCase()) {
    return fail(
      'already_registered',
      'Dit is je eigen e-mailadres; je hebt al een account.',
      409,
    );
  }

  const redirectTo =
    cleanRedirect(body.redirectTo) ??
    Deno.env.get('PLANNER_URL') ??
    'https://onderhoudsplanner-rozendaal.vercel.app';

  const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo,
    data: {
      ...(name ? { display_name: name } : {}),
      ...(role ? { team_role: role } : {}),
    },
  });

  if (inviteError) {
    const message = inviteError.message ?? '';
    console.error('Uitnodigen mislukt', inviteError.status, message);
    if (/already.*registered|already exists|email_exists/i.test(message)) {
      return fail(
        'already_registered',
        'Er bestaat al een account met dit e-mailadres. Het teamlid kan gewoon inloggen, of via "Wachtwoord vergeten?" een nieuw wachtwoord kiezen.',
        409,
      );
    }
    if (/rate limit|too many|over_email_send_rate_limit/i.test(message)) {
      return fail(
        'rate_limited',
        'Er zijn net te veel e-mails verstuurd. Wacht even en probeer het daarna opnieuw.',
        429,
      );
    }
    if (/invalid email|unable to validate/i.test(message)) {
      return fail(
        'invalid_email',
        'Dit e-mailadres lijkt niet te kloppen. Controleer het en probeer opnieuw.',
        400,
      );
    }
    return fail(
      'invite_failed',
      'De uitnodiging versturen is mislukt. Controleer het e-mailadres en probeer het opnieuw; lukt het nog niet, kijk dan in Supabase onder Edge Functions → invite-member → Logs.',
      502,
    );
  }

  return json({
    ok: true,
    email,
    message: `Uitnodiging verstuurd naar ${email}. Het teamlid klikt op de link in de e-mail en kiest in de planner een wachtwoord.`,
  });
});
