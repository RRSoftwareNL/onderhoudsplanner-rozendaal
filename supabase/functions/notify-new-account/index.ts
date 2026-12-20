// Melding per e-mail aan alleen de beheerders zodra er een nieuw
// account (rij in public.profiles) wordt aangemaakt.
//
// Route: Database Webhook op public.profiles (INSERT) -> deze Edge
// Function -> Resend. De ontvangers worden bij elke melding vers
// opgehaald uit profiles waar is_admin = true, dus een nieuwe
// medebeheerder krijgt de meldingen automatisch en een ex-beheerder
// niet meer. Er staan geen sleutels of e-mailadressen in deze code.
//
// Secrets (Supabase dashboard -> Edge Functions -> Secrets):
//   RESEND_API_KEY   API-sleutel van Resend
//   EMAIL_FROM       afzender, bijv. "Onderhoudsplanner <planner@jouwdomein.nl>"
//   WEBHOOK_SECRET   zelfbedacht geheim; dezelfde waarde als header
//                    x-webhook-secret in de Database Webhook
// SUPABASE_URL en SUPABASE_SERVICE_ROLE_KEY zet Supabase zelf klaar
// in de Edge Function-omgeving; die hoef je niet in te vullen en de
// service_role key mag nooit in de app of in GitHub staan.
//
// Deployen en koppelen: zie supabase/melding-nieuw-account.sql.

interface ProfileRecord {
  id?: string;
  email?: string;
  display_name?: string | null;
  created_at?: string | null;
}

interface WebhookPayload {
  type?: string;
  table?: string;
  schema?: string;
  record?: ProfileRecord | null;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Alleen POST' }, 405);

  const webhookSecret = Deno.env.get('WEBHOOK_SECRET');
  if (!webhookSecret || req.headers.get('x-webhook-secret') !== webhookSecret) {
    return json({ error: 'Ongeldig webhook-geheim' }, 401);
  }

  const resendApiKey = Deno.env.get('RESEND_API_KEY');
  const emailFrom = Deno.env.get('EMAIL_FROM');
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!resendApiKey || !emailFrom || !supabaseUrl || !serviceRoleKey) {
    return json({ error: 'Secrets ontbreken in de Edge Function' }, 500);
  }

  let payload: WebhookPayload;
  try {
    payload = (await req.json()) as WebhookPayload;
  } catch {
    return json({ error: 'Ongeldige JSON' }, 400);
  }

  if (payload.type !== 'INSERT' || payload.table !== 'profiles' || !payload.record?.email) {
    return json({ ok: true, skipped: 'Geen nieuw profiel' });
  }

  // Ontvangers: alleen beheerders, vers uit profiles.
  const adminsResponse = await fetch(
    `${supabaseUrl}/rest/v1/profiles?select=email&is_admin=eq.true`,
    {
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
    },
  );
  if (!adminsResponse.ok) {
    return json({ error: 'Beheerders ophalen mislukt' }, 502);
  }
  const admins = (await adminsResponse.json()) as { email: string }[];
  const recipients = [...new Set(admins.map((admin) => admin.email).filter(Boolean))];
  if (recipients.length === 0) {
    return json({ ok: true, skipped: 'Nog geen beheerders' });
  }

  const record = payload.record;
  const name = record.display_name || record.email;
  const created = record.created_at
    ? new Date(record.created_at).toLocaleString('nl-NL', {
        timeZone: 'Europe/Amsterdam',
        dateStyle: 'full',
        timeStyle: 'short',
      })
    : null;
  const plannerUrl =
    Deno.env.get('PLANNER_URL') ?? 'https://onderhoudsplanner-rozendaal.vercel.app';

  const text = [
    'Er is een nieuw account aangemaakt in de onderhoudsplanner van kasteel Rozendaal.',
    '',
    `Naam: ${name}`,
    `E-mailadres: ${record.email}`,
    ...(created ? [`Aangemaakt: ${created}`] : []),
    '',
    `Kijk in het tabblad Team bij "Nieuwe accounts": ${plannerUrl}`,
    'Voeg het e-mailadres toe bij een teamlid als dit account bij het team hoort,',
    'of maak het medebeheerder als dat de bedoeling is.',
    '',
    'Deze melding gaat alleen naar de beheerders van de planner.',
  ].join('\n');

  const html = `<p>Er is een nieuw account aangemaakt in de onderhoudsplanner van kasteel Rozendaal.</p>
<ul>
  <li><strong>Naam:</strong> ${escapeHtml(name)}</li>
  <li><strong>E-mailadres:</strong> ${escapeHtml(record.email)}</li>
  ${created ? `<li><strong>Aangemaakt:</strong> ${escapeHtml(created)}</li>` : ''}
</ul>
<p>Kijk in het tabblad <strong>Team</strong> bij <strong>Nieuwe accounts</strong>:
<a href="${escapeHtml(plannerUrl)}">${escapeHtml(plannerUrl)}</a></p>
<p>Voeg het e-mailadres toe bij een teamlid als dit account bij het team hoort,
of maak het medebeheerder als dat de bedoeling is.</p>
<p><em>Deze melding gaat alleen naar de beheerders van de planner.</em></p>`;

  const resendResponse = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${resendApiKey}`,
      'Content-Type': 'application/json',
      // Voorkomt dubbele mail als de webhook een keer opnieuw probeert.
      'Idempotency-Key': `nieuw-account-${record.id ?? record.email}`,
    },
    body: JSON.stringify({
      from: emailFrom,
      to: recipients,
      subject: `Nieuw account in de onderhoudsplanner: ${record.email}`,
      text,
      html,
    }),
  });

  if (!resendResponse.ok) {
    const detail = await resendResponse.text();
    console.error('Resend-fout', resendResponse.status, detail);
    return json({ error: 'E-mail versturen mislukt' }, 502);
  }

  return json({ ok: true, recipients: recipients.length });
});
