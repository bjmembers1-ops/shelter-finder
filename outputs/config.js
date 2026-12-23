// Static hosting configuration. The local Node server replaces this response
// with window.SHELTER_BACKEND = { mode: "local" } and uses the local SQLite API.
// Only publishable/anon keys belong here. Never put a service-role key here.
// To use another Supabase project, update its URL/key and the HTML connect-src
// policy. Apply the schema and deploy both submission functions before use.
window.SHELTER_SUPABASE = {
  url: "https://sveiatnrwkzzhvpzdagd.supabase.co",
  anonKey: "sb_publishable_t3ZdCQmlDaDm4Qk9ESq2bw_-2205ETs"
};
