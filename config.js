// =====================================================================
// Supabase connection: paste your two values here (see README, step 3).
//
//  SUPABASE_URL  → Project Settings → Data API → Project URL
//                  looks like https://abcdefghijklmnop.supabase.co
//  SUPABASE_KEY  → Project Settings → API Keys → "Publishable key"
//                  (sb_publishable_...). On older projects use the
//                  legacy "anon public" key (a long eyJ... string).
//
// Both are safe to publish in a static site: Row Level Security in the
// database decides what each logged-in user can see.
//
// NEVER put the "secret" / "service_role" key here. It bypasses RLS.
// =====================================================================
window.IRONHOUR_CONFIG = {
  SUPABASE_URL: "https://ibgyhqwmnfzyciybfoaw.supabase.co",
  SUPABASE_KEY: "sb_publishable_6FV6yiJrCCPQcWqvW-6JdQ_smcbdMnX",
  // Name of the AI coach Edge Function in Supabase (Edge Functions list)
  COACH_FUNCTION: "clever-processor"
};
