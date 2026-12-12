// Supabase connection (public publishable key; safe to expose, data is protected by RLS)
window.CMS_CONFIG = {
  url: 'https://metbubslijehaqhiduww.supabase.co',
  key: 'sb_publishable_Xh5RTaAUXAdn_sYPUN23Vg_XY5H9Fdv',
  bucket: 'site-media'
};
// Cloudflare Turnstile public site key (CAPTCHA for the booking form). Leave empty to hide the online booking form.
window.CMS_CONFIG.turnstileSiteKey = '0x4AAAAAAGsh7-6iS70RvhFw';
