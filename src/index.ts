import { createClient } from "@supabase/supabase-js";

interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  BROKER_PORTAL_ORIGINS?: string;
}

const AIRPORT_COLUMNS = "id,ident,type,name,latitude_deg,longitude_deg,elevation_ft,continent,country_name,iso_country,region_name,iso_region,local_region,municipality,scheduled_service,gps_code,icao_code,iata_code,local_code,home_link,wikipedia_link,keywords,score,last_updated";

function allowedOrigins(env: Env): string[] {
  return (env.BROKER_PORTAL_ORIGINS || "https://broker.15dwings.com.ng").split(",").map(v => v.trim()).filter(Boolean);
}

function json(status: number, payload: unknown, origin: string, origins: string[]): Response {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Vary": "Origin", "X-Content-Type-Options": "nosniff" });
  if (origin && origins.includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function safeSearchTerm(value: string): string {
  return value.normalize("NFKC").trim().replace(/[^\p{L}\p{N} .'-]/gu, "").slice(0, 80);
}

async function authenticateBroker(request: Request, env: Env): Promise<boolean> {
  const bearer = (request.headers.get("Authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!bearer) return false;
  const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(bearer);
  const user = authData?.user;
  if (authError || !user?.id || !user.email_confirmed_at) return false;
  const { data: memberships, error: membershipError } = await admin.from("broker_team_members")
    .select("id, broker_id, is_active, member_status, password_set_at").eq("auth_user_id", user.id).limit(2);
  if (membershipError || (memberships && memberships.length > 1)) return false;
  let brokerId: string | null = null;
  if (memberships?.length === 1) {
    const member = memberships[0];
    if (!member.is_active || member.member_status !== "ACTIVE" || !member.password_set_at) return false;
    brokerId = member.broker_id;
  } else {
    const { data: principal, error } = await admin.from("brokers").select("id").eq("auth_user_id", user.id).maybeSingle();
    if (error || !principal?.id) return false;
    brokerId = principal.id;
  }
  if (!brokerId) return false;
  const { data: broker, error: brokerError } = await admin.from("brokers")
    .select("id, platform_access_status").eq("id", brokerId).maybeSingle();
  return !brokerError && broker?.platform_access_status === "ACTIVE";
}

async function searchAirports(url: URL, env: Env): Promise<unknown> {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("BROKER_AIRFIELDS_NOT_CONFIGURED");
  const term = safeSearchTerm(url.searchParams.get("q") || url.searchParams.get("search") || "");
  if (term.length < 2) return { success: true, data: [], count: 0, query: term };
  const parsedLimit = Number.parseInt(url.searchParams.get("limit") || "15", 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(30, Math.max(1, parsedLimit)) : 15;
  const pattern = "%" + term + "%";
  const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const filters = [
    'name.ilike."' + pattern + '"',
    'municipality.ilike."' + pattern + '"',
    'country_name.ilike."' + pattern + '"',
    'iata_code.ilike."' + pattern + '"',
    'icao_code.ilike."' + pattern + '"',
    'gps_code.ilike."' + pattern + '"',
    'ident.ilike."' + pattern + '"',
    'local_code.ilike."' + pattern + '"',
    'keywords.ilike."' + pattern + '"'
  ].join(",");
  const { data, error } = await admin.from("airports").select(AIRPORT_COLUMNS)
    .or(filters).neq("type", "closed").order("name", { ascending: true }).limit(limit);
  if (error) throw error;
  const airports = data || [];
  return { success: true, data: airports, count: airports.length, query: term };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin") || "";
    const origins = allowedOrigins(env);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS") {
      if (!origin || !origins.includes(origin)) return json(403, { success: false, error: "BROKER_PORTAL_ORIGIN_DENIED" }, origin, origins);
      return new Response(null, { status: 204, headers: {
        "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "86400", "Vary": "Origin"
      } });
    }
    if (!origin || !origins.includes(origin)) return json(403, { success: false, error: "BROKER_PORTAL_ORIGIN_DENIED" }, origin, origins);
    if (request.method !== "GET") return json(405, { success: false, error: "METHOD_NOT_ALLOWED" }, origin, origins);
    if (path === "/health") return json(200, { success: true, service: "broker-airfields" }, origin, origins);
    if (path !== "/api/v1/airports/search") return json(404, { success: false, error: "NOT_FOUND" }, origin, origins);
    if (!await authenticateBroker(request, env)) return json(401, { success: false, error: "BROKER_AUTH_INVALID_OR_UNVERIFIED" }, origin, origins);
    try {
      return json(200, await searchAirports(url, env), origin, origins);
    } catch (error) {
      console.error("BROKER_AIRPORT_SEARCH_FAILED", error);
      return json(500, { success: false, error: "BROKER_AIRPORT_SEARCH_FAILED" }, origin, origins);
    }
  }
};
