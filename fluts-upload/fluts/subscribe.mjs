const API = 'https://api.buttondown.com/v1/subscribers';
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

/** Sends one email address to Buttondown. The key stays on the server. */
export async function subscribe(env, email, fetcher = fetch) {
  if (!env.BUTTONDOWN_API_KEY) return { stored: false };
  if (!EMAIL.test(email) || email.length > 254) throw Object.assign(new Error('Enter a valid email address.'), { status: 400 });
  let res;
  try {
    res = await fetcher(API, {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { authorization: `Token ${env.BUTTONDOWN_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email_address: email })
    });
  } catch { throw Object.assign(new Error('Could not reach the sign-up service. Try again in a minute.'), { status: 502 }); }
  if (res.ok) return { stored: true };
  const text = await res.text().catch(() => '');
  if ((res.status === 400 || res.status === 409) && /already|exist/i.test(text)) return { stored: true }; // already on the list
  console.error(`Buttondown refused a sign-up: HTTP ${res.status} ${text.slice(0, 300).replace(/\s+/g, ' ')}`);
  throw Object.assign(new Error(res.status === 401 || res.status === 403 ? 'Sign-up is not set up correctly yet.' : 'Could not save your email. Try again later.'), { status: 502 });
}
