import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[6-9]\d{9}$/;

const ROLE_MAP: Record<string, "Farmer" | "FPO Coordinator" | "Agri-commodity Trader"> = {
  "farmer": "Farmer",
  "fpo coordinator": "FPO Coordinator",
  "agri-commodity trader": "Agri-commodity Trader",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalizePhone(raw: string): string {
  const digits = raw.replace(/[\s\-()]/g, "");
  if (digits.startsWith("+91") && digits.length === 13) return digits.slice(3);
  if (digits.startsWith("91") && digits.length === 12) return digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) return digits.slice(1);
  return digits;
}

function getEnvKeys() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  let publicKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!publicKey) {
    try {
      const pub = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
      publicKey = pub["default"] ?? "";
    } catch {
      publicKey = "";
    }
  }
  let secretKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!secretKey) {
    try {
      const sec = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
      secretKey = sec["default"] ?? "";
    } catch {
      secretKey = "";
    }
  }
  return { supabaseUrl, publicKey, secretKey };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON request body." }, 400);
  }

  const action = typeof body.action === "string" ? body.action.trim() : "";
  const { supabaseUrl, publicKey, secretKey } = getEnvKeys();

  if (!supabaseUrl || !publicKey || !secretKey) {
    return json({ error: "Server authentication configuration is incomplete." }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const supabasePublic = createClient(supabaseUrl, publicKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. SIGN UP
  if (action === "signup") {
    const fullName = typeof body.fullName === "string" ? body.fullName.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const mobileRaw = typeof body.mobileNumber === "string" ? body.mobileNumber.trim() : "";
    const mobileNumber = normalizePhone(mobileRaw);
    const password = typeof body.password === "string" ? body.password : "";
    const confirmPassword =
      typeof body.confirmPassword === "string" ? body.confirmPassword : "";
    const roleRaw = typeof body.role === "string" ? body.role.trim().toLowerCase() : "";
    const role = ROLE_MAP[roleRaw];

    if (!fullName || fullName.length < 2 || fullName.length > 100) {
      return json(
        { error: "Full name must be between 2 and 100 characters.", field: "fullName" },
        400,
      );
    }
    if (!email || !EMAIL_RE.test(email)) {
      return json({ error: "Enter a valid email address.", field: "email" }, 400);
    }
    if (!mobileNumber || !PHONE_RE.test(mobileNumber)) {
      return json(
        {
          error: "Enter a valid 10-digit Indian mobile number starting with 6–9.",
          field: "mobileNumber",
        },
        400,
      );
    }
    if (!password || password.length < 6 || password.length > 128) {
      return json(
        { error: "Password must be between 6 and 128 characters.", field: "password" },
        400,
      );
    }
    if (password.trim().length === 0) {
      return json(
        { error: "Password cannot be only whitespace.", field: "password" },
        400,
      );
    }
    if (password !== confirmPassword) {
      return json(
        { error: "Passwords do not match.", field: "confirmPassword" },
        400,
      );
    }
    if (!role) {
      return json(
        {
          error:
            "Select a valid role: Farmer, FPO Coordinator, or Agri-commodity Trader.",
          field: "role",
        },
        400,
      );
    }

    // Check duplicate email or mobile number
    const { data: existingEmail } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("email", email)
      .maybeSingle();

    if (existingEmail) {
      return json(
        {
          error: "An account with this email address already exists.",
          field: "email",
        },
        409,
      );
    }

    const { data: existingMobile } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("mobile_number", mobileNumber)
      .maybeSingle();

    if (existingMobile) {
      return json(
        {
          error: "An account with this mobile number already exists.",
          field: "mobileNumber",
        },
        409,
      );
    }

    // Create auth user (password hashed by Supabase Auth; confirmed for immediate login)
    const { data: created, error: createErr } =
      await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: fullName,
          mobile_number: mobileNumber,
        },
        app_metadata: {
          role,
        },
      });

    if (createErr || !created.user) {
      const msg = createErr?.message ?? "Unable to create account.";
      if (msg.toLowerCase().includes("already") || msg.toLowerCase().includes("registered")) {
        return json(
          {
            error: "An account with this email address already exists.",
            field: "email",
          },
          409,
        );
      }
      return json({ error: msg }, 400);
    }

    const nowIso = new Date().toISOString();
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .insert({
        id: created.user.id,
        full_name: fullName,
        email,
        mobile_number: mobileNumber,
        role,
        last_login_at: nowIso,
      })
      .select("id, full_name, email, mobile_number, role, created_at, last_login_at")
      .single();

    if (profileErr) {
      // Rollback auth user to maintain consistency
      await supabaseAdmin.auth.admin.deleteUser(created.user.id);
      if (profileErr.code === "23505") {
        const isPhone = profileErr.message.includes("mobile");
        return json(
          {
            error: isPhone
              ? "An account with this mobile number already exists."
              : "An account with this email address already exists.",
            field: isPhone ? "mobileNumber" : "email",
          },
          409,
        );
      }
      return json({ error: "Failed to save user profile." }, 500);
    }

    // Sign in to return a real session for auto-login
    const { data: loginData, error: loginErr } =
      await supabasePublic.auth.signInWithPassword({ email, password });

    if (loginErr || !loginData.session) {
      return json(
        {
          user: created.user,
          profile,
          session: null,
          message: "Account created successfully. Please log in.",
        },
        201,
      );
    }

    return json(
      {
        user: loginData.user,
        session: loginData.session,
        profile,
      },
      201,
    );
  }

  // 2. LOGIN (Email or Mobile Number + Password)
  if (action === "login") {
    const identifierRaw =
      typeof body.identifier === "string" ? body.identifier.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!identifierRaw) {
      return json({ error: "Enter your email or mobile number." }, 400);
    }
    if (!password || password.length < 6) {
      return json({ error: "Invalid email/mobile number or password." }, 401);
    }

    const normalizedPhone = normalizePhone(identifierRaw);
    const isEmail = EMAIL_RE.test(identifierRaw.toLowerCase());
    const isPhone = PHONE_RE.test(normalizedPhone);

    if (!isEmail && !isPhone) {
      return json(
        { error: "Enter a valid email address or 10-digit mobile number." },
        400,
      );
    }

    let targetEmail = identifierRaw.toLowerCase();

    if (!isEmail && isPhone) {
      const { data: matchedProfile } = await supabaseAdmin
        .from("profiles")
        .select("email")
        .eq("mobile_number", normalizedPhone)
        .maybeSingle();

      if (!matchedProfile?.email) {
        return json({ error: "Invalid email/mobile number or password." }, 401);
      }
      targetEmail = matchedProfile.email;
    }

    const { data: authData, error: authErr } =
      await supabasePublic.auth.signInWithPassword({
        email: targetEmail,
        password,
      });

    if (authErr || !authData.session || !authData.user) {
      return json({ error: "Invalid email/mobile number or password." }, 401);
    }

    const nowIso = new Date().toISOString();
    const { data: profile, error: profErr } = await supabaseAdmin
      .from("profiles")
      .update({ last_login_at: nowIso })
      .eq("id", authData.user.id)
      .select("id, full_name, email, mobile_number, role, created_at, last_login_at")
      .maybeSingle();

    if (profErr) {
      return json({ error: "Failed to load user profile." }, 500);
    }

    // Ensure app_metadata.role matches stored profile role
    if (profile && authData.user.app_metadata?.role !== profile.role) {
      await supabaseAdmin.auth.admin.updateUserById(authData.user.id, {
        app_metadata: { role: profile.role },
      });
    }

    return json({
      user: authData.user,
      session: authData.session,
      profile,
    });
  }

  // 3. FORGOT PASSWORD
  if (action === "forgot-password") {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const redirectTo =
      typeof body.redirectTo === "string" ? body.redirectTo.trim() : "";

    if (!email || !EMAIL_RE.test(email)) {
      return json({ error: "Enter a valid registered email address." }, 400);
    }

    let safeRedirect: string | undefined = undefined;
    if (redirectTo) {
      try {
        const parsed = new URL(redirectTo);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          safeRedirect = parsed.toString();
        }
      } catch {
        return json({ error: "Invalid redirect URL." }, 400);
      }
    }

    const { error: resetErr } = await supabasePublic.auth.resetPasswordForEmail(
      email,
      safeRedirect ? { redirectTo: safeRedirect } : undefined,
    );

    if (resetErr) {
      return json({ error: resetErr.message || "Could not send reset email." }, 400);
    }

    return json({
      ok: true,
      message:
        "If an account exists for that email, a password reset link has been sent. Please check your inbox.",
    });
  }

  // 4. RECORD LOGIN / FETCH PROFILE (for authenticated sessions e.g. after recovery)
  if (action === "me") {
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return json({ error: "Authentication required." }, 401);
    }

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData.user) {
      return json({ error: "Invalid or expired session." }, 401);
    }

    const { data: profile, error: profErr } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name, email, mobile_number, role, created_at, last_login_at")
      .eq("id", userData.user.id)
      .maybeSingle();

    if (profErr || !profile) {
      return json({ error: "Profile not found." }, 404);
    }

    return json({ profile });
  }

  return json({ error: "Unsupported action." }, 400);
});
