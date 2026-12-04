import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const OGD_RESOURCE =
  "https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070";
const DEFAULT_OGD_SAMPLE_KEY =
  "579b464db66ec23bdd000001cdd3946e44ce4aad7209ff7b23ac571b";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function getEnvKeys(overrideKey?: string) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  let secretKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!secretKey) {
    try {
      const sec = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
      secretKey = sec["default"] ?? "";
    } catch {
      secretKey = "";
    }
  }
  const envOgd = Deno.env.get("DATA_GOV_API_KEY") ?? "";
  const cleanOverride = (overrideKey ?? "").trim();
  const dataGovKey = cleanOverride || envOgd || DEFAULT_OGD_SAMPLE_KEY;
  const usingSampleKey = !cleanOverride && !envOgd;
  return { supabaseUrl, secretKey, dataGovKey, usingSampleKey };
}

function parseArrivalDate(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return new Date().toISOString().slice(0, 10);
}

function categorizeCommodity(name: string): { category: string; emoji: string } {
  const n = name.toLowerCase();
  // Vegetables
  if (/tomato/.test(n)) return { category: "Vegetables", emoji: "🍅" };
  if (/onion/.test(n)) return { category: "Vegetables", emoji: "🧅" };
  if (/potato|sweet potato/.test(n)) return { category: "Vegetables", emoji: "🥔" };
  if (/brinjal|eggplant/.test(n)) return { category: "Vegetables", emoji: "🍆" };
  if (/cabbage|cauliflower|knol khol|broccoli|spinach|methi|amaranthus|palak|greens|leafy/.test(n))
    return { category: "Vegetables", emoji: "🥬" };
  if (/carrot|radish|beetroot|turnip|yam|elephant yam|colacasia|arvi|tapioca/.test(n))
    return { category: "Vegetables", emoji: "🥕" };
  if (/green chilli|chilli red/.test(n) && /green/.test(n))
    return { category: "Vegetables", emoji: "🌶️" };
  if (/bhindi|ladies finger|okra|peas wet|beans|french beans|cluster beans|broad beans|cowpea.*veg|gourd|cucumber|kheera|pumpkin|capsicum|drumstick|tinda|parval|pointed gourd|ridge gourd|bitter gourd|bottle gourd|snake gourd|ash gourd|sponge gourd|squash|mushrooms|lotus stem/.test(n))
    return { category: "Vegetables", emoji: "🥒" };

  // Fruits
  if (/apple/.test(n)) return { category: "Fruits", emoji: "🍎" };
  if (/banana/.test(n)) return { category: "Fruits", emoji: "🍌" };
  if (/mango/.test(n)) return { category: "Fruits", emoji: "🥭" };
  if (/orange|mosambi|sweet lime|lemon|lime|kinnow|mandarin/.test(n))
    return { category: "Fruits", emoji: "🍊" };
  if (/watermelon|water melon|musk melon|kharbuja/.test(n))
    return { category: "Fruits", emoji: "🍉" };
  if (/grape|pomegranate|papaya|guava|pineapple|sapota|chikoos|ber|pear|plum|peach|litchi|jack fruit|custard apple|amla|fig|strawberry|kiwi/.test(n))
    return { category: "Fruits", emoji: "🍇" };

  // Grains & Cereals
  if (/wheat|paddy|dhan|rice|maize|bajra|jowar|ragi|barley|oats|millets|foxtail|kodo|kodra|sooji|atta/.test(n))
    return { category: "Grains", emoji: "🌾" };

  // Pulses & Legumes
  if (/gram|moong|urad|urd|arhar|tur|toor|masur|lentil|chana|pulses|cowpea|lobia|peas\(dry\)|rajma|moth|kulthi|horse gram|mataki|kabuli/.test(n))
    return { category: "Pulses", emoji: "🫘" };

  // Spices & Condiments
  if (/chilli|chillies|turmeric|garlic|ginger|coriander|cumin|jeera|pepper|cardamom|clove|fennel|saunf|fenugreek|tamarind|ajwain|nutmeg|mace|cinnamon|cinamon|bay leaf|curry leaves|mint|pudina|asafoetida/.test(n))
    return { category: "Spices", emoji: "🌶️" };

  // Oilseeds & Cash Crops
  if (/soyabean|soybean|mustard|groundnut|sesamum|til|sunflower|castor|linseed|niger|safflower|cotton|kapas|sugarcane|jute|tobacco|copra|coconut|tender coconut|arecanut|betelnut|rubber|coffee|tea/.test(n))
    return { category: "Oilseeds & Cash Crops", emoji: "🌱" };

  // Other (flowers, jaggery, dry fruits, fodder, honey, bamboo, etc.)
  if (/marigold|rose|jasmine|flower|chrysanthemum|tube rose/.test(n))
    return { category: "Other", emoji: "💐" };
  if (/gur|jaggery|honey|sugar/.test(n))
    return { category: "Other", emoji: "🍯" };
  if (/cashew|almond|walnut|raisin|dates/.test(n))
    return { category: "Other", emoji: "🌰" };
  if (/green avare|bhindi|radish|turnip|peas|bean|squash/.test(n))
    return { category: "Vegetables", emoji: "🥬" };

  return { category: "Other", emoji: "🌾" };
}

async function fetchOgdBatch(
  apiKey: string,
  limit: number,
  offset: number,
  state?: string,
  commodity?: string,
) {
  const url = new URL(OGD_RESOURCE);
  url.searchParams.set("api-key", apiKey);
  url.searchParams.set("format", "json");
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("offset", String(offset));
  if (state && state !== "All") url.searchParams.set("filters[state]", state);
  if (commodity) url.searchParams.set("filters[commodity]", commodity);

  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 16000);
  try {
    const res = await fetch(url.toString(), { signal: ac.signal });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = {};
    }
    if (res.status === 429) {
      throw new Error("RATE_LIMIT_429");
    }
    if (!res.ok) {
      throw new Error(String(parsed.error || `OGD HTTP ${res.status}`));
    }
    return parsed;
  } finally {
    clearTimeout(t);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const action = typeof body.action === "string" ? body.action.trim() : "status";
  const overrideKey =
    typeof body.dataGovApiKey === "string" ? body.dataGovApiKey : undefined;
  const { supabaseUrl, secretKey, dataGovKey, usingSampleKey } =
    getEnvKeys(overrideKey);

  if (!supabaseUrl || !secretKey) {
    return json({ error: "Server config missing." }, 500);
  }

  const supabaseAdmin = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  if (action === "status") {
    const [
      { data: lastSync },
      { count: liveCount },
      { count: demoCount },
      { data: facets },
    ] = await Promise.all([
      supabaseAdmin
        .from("sync_logs")
        .select("source, status, records_synced, api_updated_at, message, created_at")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("mandi_prices")
        .select("id", { count: "exact", head: true })
        .eq("is_demo", false),
      supabaseAdmin
        .from("mandi_prices")
        .select("id", { count: "exact", head: true })
        .eq("is_demo", true),
      supabaseAdmin.rpc("get_mandi_facets", {
        p_include_demo: false,
        p_category: "All",
        p_state: "All",
      }),
    ]);

    const cropsArr = Array.isArray(facets?.crops) ? facets.crops : [];
    const statesArr = Array.isArray(facets?.states) ? facets.states : [];
    const districtsArr = Array.isArray(facets?.districts) ? facets.districts : [];

    return json({
      lastSync: lastSync ?? null,
      liveCount: liveCount ?? 0,
      demoCount: demoCount ?? 0,
      distinctCrops: cropsArr.length,
      distinctStates: statesArr.length,
      distinctDistricts: districtsArr.length,
      usingSampleKey,
    });
  }

  if (action === "sync") {
    const stateFilter =
      typeof body.state === "string" && body.state.trim() && body.state !== "All"
        ? body.state.trim()
        : undefined;
    const commodityFilter =
      typeof body.commodity === "string" && body.commodity.trim()
        ? body.commodity.trim()
        : undefined;

    const startOffset =
      typeof body.offset === "number" && Number.isFinite(body.offset) && body.offset >= 0
        ? Math.floor(body.offset)
        : 0;

    const maxPages = usingSampleKey
      ? 1
      : Math.min(
          3,
          Math.max(
            1,
            typeof body.pages === "number" && Number.isFinite(body.pages)
              ? Math.floor(body.pages)
              : 2,
          ),
        );

    const perPageLimit = usingSampleKey
      ? 10
      : Math.min(
          1000,
          Math.max(
            10,
            typeof body.limit === "number" && Number.isFinite(body.limit)
              ? Math.floor(body.limit)
              : 1000,
          ),
        );

    const rawRecords: Record<string, unknown>[] = [];
    let apiUpdatedAt = "";
    let totalAvailable = 0;
    let currentOffset = startOffset;
    let fetchedPages = 0;

    try {
      for (let p = 0; p < maxPages; p++) {
        const payload = await fetchOgdBatch(
          dataGovKey,
          perPageLimit,
          currentOffset,
          stateFilter,
          commodityFilter,
        );
        fetchedPages++;
        const pageRecords = Array.isArray(payload.records)
          ? (payload.records as Record<string, unknown>[])
          : [];
        if (!apiUpdatedAt && payload.updated_date) {
          apiUpdatedAt = String(payload.updated_date);
        }
        if (!totalAvailable && payload.total) {
          totalAvailable = Number(payload.total) || 0;
        }
        rawRecords.push(...pageRecords);
        currentOffset += pageRecords.length;
        if (pageRecords.length < perPageLimit || (totalAvailable > 0 && currentOffset >= totalAvailable)) {
          break;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Sync failed";
      const isRateLimit = msg === "RATE_LIMIT_429";
      const humanMsg = isRateLimit
        ? usingSampleKey
          ? "Shared data.gov.in sample key rate limit reached (429). Configure DATA_GOV_API_KEY secret for up to 1,000 live records per page."
          : "Your data.gov.in API key hit a temporary rate limit (429). Please retry shortly."
        : `Live Agmarknet sync error (${msg}). Existing database records remain active.`;

      await supabaseAdmin.from("sync_logs").insert({
        source: "Agmarknet (data.gov.in)",
        status: isRateLimit ? "rate_limited" : "warning",
        records_synced: 0,
        message: humanMsg,
      });

      return json({
        syncedCount: 0,
        fetchedRawCount: rawRecords.length,
        nextOffset: currentOffset,
        hasMore: false,
        totalAvailable,
        usingSampleKey,
        rateLimited: isRateLimit,
        warning: humanMsg,
      });
    }

    const nowIso = new Date().toISOString();
    const deduped = new Map<string, Record<string, unknown>>();
    const newCommodities = new Map<
      string,
      { name: string; category: string; emoji: string }
    >();
    const newMandis = new Map<
      string,
      { mandi_name: string; district: string; state: string; region: string }
    >();

    for (const rec of rawRecords) {
      const crop = String(rec.commodity ?? "").trim();
      const mandi = String(rec.market ?? "").trim();
      const state = String(rec.state ?? "").trim();
      const district = String(rec.district ?? "").trim() || state;
      const variety = String(rec.variety ?? "FAQ").trim() || "FAQ";
      const grade = String(rec.grade ?? "FAQ").trim() || "FAQ";
      const reportedDate = parseArrivalDate(rec.arrival_date);

      let minP = Math.round(Number(rec.min_price) || 0);
      let maxP = Math.round(Number(rec.max_price) || 0);
      let modalP = Math.round(Number(rec.modal_price) || 0);

      if (modalP <= 0 && minP > 0 && maxP > 0) modalP = Math.round((minP + maxP) / 2);
      if (minP <= 0) minP = modalP;
      if (maxP <= 0) maxP = modalP;
      if (minP > maxP) [minP, maxP] = [maxP, minP];
      if (modalP < minP) minP = modalP;
      if (modalP > maxP) maxP = modalP;

      if (!crop || !mandi || !state || minP <= 0 || modalP <= 0 || maxP <= 0) {
        continue;
      }

      const { category, emoji } = categorizeCommodity(crop);
      const externalKey = `${crop}|${mandi}|${state}|${variety}|${reportedDate}`.toLowerCase();

      deduped.set(externalKey, {
        crop,
        category,
        mandi,
        state,
        district,
        variety,
        grade,
        min_price: minP,
        max_price: maxP,
        modal_price: modalP,
        reported_date: reportedDate,
        is_demo: false,
        source: "Agmarknet (data.gov.in)",
        fetched_at: nowIso,
        external_key: externalKey,
      });

      if (!newCommodities.has(crop)) {
        newCommodities.set(crop, { name: crop, category, emoji });
      }
      const mandiKey = `${mandi}|${state}`;
      if (!newMandis.has(mandiKey)) {
        newMandis.set(mandiKey, {
          mandi_name: mandi,
          district,
          state,
          region: "India",
        });
      }
    }

    const rows = Array.from(deduped.values());
    const CHUNK = 500;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      const { error: upsertErr } = await supabaseAdmin
        .from("mandi_prices")
        .upsert(slice, { onConflict: "external_key" });
      if (upsertErr) {
        return json({ error: upsertErr.message }, 500);
      }
    }

    if (newCommodities.size > 0) {
      const commArr = Array.from(newCommodities.values());
      for (let i = 0; i < commArr.length; i += CHUNK) {
        await supabaseAdmin
          .from("commodities")
          .upsert(commArr.slice(i, i + CHUNK), {
            onConflict: "name",
            ignoreDuplicates: true,
          });
      }
    }

    if (newMandis.size > 0) {
      const mandiArr = Array.from(newMandis.values());
      for (let i = 0; i < mandiArr.length; i += CHUNK) {
        await supabaseAdmin
          .from("mandi_directory")
          .upsert(mandiArr.slice(i, i + CHUNK), {
            onConflict: "mandi_name,state",
            ignoreDuplicates: true,
          });
      }
    }

    const hasMore =
      !usingSampleKey &&
      rawRecords.length > 0 &&
      (totalAvailable > 0 ? currentOffset < totalAvailable : rawRecords.length === maxPages * perPageLimit);

    await supabaseAdmin.from("sync_logs").insert({
      source: "Agmarknet (data.gov.in)",
      status: "ok",
      records_synced: rows.length,
      api_updated_at: apiUpdatedAt || nowIso,
      message: `Synced ${rows.length} verified records from Agmarknet (offset ${startOffset}→${currentOffset} of ${totalAvailable || "?"}).`,
    });

    return json({
      syncedCount: rows.length,
      fetchedRawCount: rawRecords.length,
      fetchedPages,
      nextOffset: currentOffset,
      hasMore,
      apiUpdatedAt: apiUpdatedAt || nowIso,
      totalAvailable,
      usingSampleKey,
    });
  }

  return json({ error: "Unsupported action." }, 400);
});
