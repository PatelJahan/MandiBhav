/**
 * Shared Supabase Auth & Database helper for MandiBhav.
 * Uses only the public Supabase URL and Publishable Key (never secret/service-role keys).
 */
(function (global) {
  "use strict";

  const DEFAULT_CONFIG = {
    supabaseUrl: "https://ouacupgpnqldplelimny.supabase.co",
    supabasePublishableKey: "sb_publishable_LKhEd8NM00bR2noV6B599Q_9dQOGpBc",
  };

  const cfg = Object.assign({}, DEFAULT_CONFIG, global.__MANDIBHAV_CONFIG__ || {});
  const REMEMBER_KEY = "mandibhav_remember_v1";
  const GUEST_KEY = "mandibhav_guest_v1";

  let clientInstance = null;

  function getClient() {
    if (clientInstance) return clientInstance;
    if (!global.supabase || typeof global.supabase.createClient !== "function") {
      throw new Error(
        "Supabase JS library failed to load. Check your internet connection and reload.",
      );
    }
    clientInstance = global.supabase.createClient(
      cfg.supabaseUrl,
      cfg.supabasePublishableKey,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      },
    );
    return clientInstance;
  }

  async function callEdgeFunction(fnName, payload, accessToken) {
    const headers = {
      "Content-Type": "application/json",
      apikey: cfg.supabasePublishableKey,
    };
    if (accessToken) {
      headers.Authorization = "Bearer " + accessToken;
    }

    const res = await fetch(cfg.supabaseUrl + "/functions/v1/" + fnName, {
      method: "POST",
      headers,
      body: JSON.stringify(payload || {}),
    });

    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }

    if (!res.ok) {
      const err = new Error(data.error || "Request failed. Please try again.");
      err.status = res.status;
      err.field = data.field || null;
      throw err;
    }
    return data;
  }

  function callAuthApi(payload, accessToken) {
    return callEdgeFunction("auth-api", payload, accessToken);
  }

  function callMandiSync(payload, accessToken) {
    return callEdgeFunction("mandi-sync", payload, accessToken);
  }

  function isGuestMode() {
    try {
      return sessionStorage.getItem(GUEST_KEY) === "1";
    } catch {
      return false;
    }
  }

  function enterGuestMode() {
    try {
      sessionStorage.setItem(GUEST_KEY, "1");
    } catch {}
  }

  function exitGuestMode() {
    try {
      sessionStorage.removeItem(GUEST_KEY);
    } catch {}
  }

  function getRememberedIdentifier() {
    try {
      return localStorage.getItem(REMEMBER_KEY) || "";
    } catch {
      return "";
    }
  }

  function setRememberedIdentifier(identifier, remember) {
    try {
      if (remember && identifier) {
        localStorage.setItem(REMEMBER_KEY, identifier);
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
    } catch {}
  }

  /**
   * Verifies the current Supabase session with the Auth server (getUser),
   * and fetches the user's profile (name, role, mobile, timestamps) via RLS.
   * Returns null if unauthenticated.
   */
  async function getAuthenticatedUser() {
    const sb = getClient();
    const { data: sessionData } = await sb.auth.getSession();
    const session = sessionData && sessionData.session;
    if (!session) return null;

    const { data: userData, error: userErr } = await sb.auth.getUser();
    if (userErr || !userData || !userData.user) {
      await sb.auth.signOut().catch(() => {});
      return null;
    }

    const user = userData.user;
    const { data: profile, error: profErr } = await sb
      .from("profiles")
      .select("id, full_name, email, mobile_number, role, created_at, last_login_at")
      .eq("id", user.id)
      .maybeSingle();

    if (profErr || !profile) {
      try {
        const res = await callAuthApi({ action: "me" }, session.access_token);
        if (res && res.profile) {
          return { user, session, profile: res.profile };
        }
      } catch {}
      return {
        user,
        session,
        profile: {
          id: user.id,
          full_name: (user.user_metadata && user.user_metadata.full_name) || user.email,
          email: user.email,
          mobile_number: (user.user_metadata && user.user_metadata.mobile_number) || "",
          role: (user.app_metadata && user.app_metadata.role) || "Farmer",
          created_at: user.created_at,
          last_login_at: user.last_sign_in_at,
        },
      };
    }

    return { user, session, profile };
  }

  async function requireAuthOrGuest() {
    try {
      const auth = await getAuthenticatedUser();
      if (auth) {
        exitGuestMode();
        return {
          isGuest: false,
          user: auth.user,
          session: auth.session,
          profile: auth.profile,
        };
      }
    } catch (e) {
      console.error("Auth check failed:", e);
    }

    if (isGuestMode()) {
      return {
        isGuest: true,
        user: null,
        session: null,
        profile: {
          id: null,
          full_name: "Guest User",
          email: "",
          mobile_number: "",
          role: "Guest",
        },
      };
    }

    global.location.replace("login.html");
    return null;
  }

  async function logout(redirectToLogin) {
    exitGuestMode();
    try {
      const sb = getClient();
      await sb.auth.signOut();
    } catch {}
    if (redirectToLogin !== false) {
      global.location.replace("login.html?loggedOut=1");
    }
  }

  global.MandiAuth = {
    config: cfg,
    getClient,
    callAuthApi,
    callMandiSync,
    isGuestMode,
    enterGuestMode,
    exitGuestMode,
    getRememberedIdentifier,
    setRememberedIdentifier,
    getAuthenticatedUser,
    requireAuthOrGuest,
    logout,
  };
})(window);
