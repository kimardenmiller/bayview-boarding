import { supabase } from '../supabase';

// One place for every server call the admin panel makes (Dec 9, 2026 -
// the tabbed admin redesign). Each helper returns `{ data, error }`
// where `error` is a ready-to-show message, or null on success, so the
// tabs never repeat supabase.functions.invoke's own error-shape checks.
//
// The admin password is sent on every call, the same as before - there's
// still no admin login session (out of scope for this round).

// `allowEmpty`: an empty reply still counts as success (send-confirmation
// - only an explicit error means the text didn't go out).
async function call(fn, body, { allowEmpty = false } = {}) {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error || (!data && !allowEmpty) || data?.error) {
    return { data: data || null, error: data?.error || 'Request failed' };
  }
  return { data, error: null };
}

export function makeAdminApi(pw) {
  return {
    // admin-data: no action = the plain read (dogs + totalStays).
    admin(action, fields = {}) {
      return call('admin-data', action ? { password: pw, action, ...fields } : { password: pw });
    },
    // send-confirmation: every client-facing text the panel sends.
    text(body) {
      return call('send-confirmation', body, { allowEmpty: true });
    },
    // settings: no updates = the admin-only read of the whole row.
    settings(updates) {
      return call('settings', updates ? { password: pw, updates } : { password: pw });
    },
    feedback(fields = {}) {
      return call('feedback', { password: pw, ...fields });
    },
    testers(fields) {
      return call('testers', { password: pw, ...fields });
    },
    aboutPhotos(body) {
      return call('about-photos', body);
    },
  };
}
