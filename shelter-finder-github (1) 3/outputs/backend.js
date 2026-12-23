/* Shared browser data adapter. Persistent records always come from the server. */
(() => {
  "use strict";
  const localConfig = window.SHELTER_BACKEND;
  const cloudConfig = window.SHELTER_SUPABASE;
  const mode = localConfig?.mode || (cloudConfig?.url && cloudConfig?.anonKey ? "supabase" : "unconfigured");
  let clientPromise;

  function failure(message, status) {
    const error = new Error(message);
    error.status = status;
    return error;
  }

  async function request(path, options = {}) {
    if (location.protocol === "file:") {
      throw failure("Start the Shelter Finder server and open its http://localhost address.");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(path, {
        ...options,
        credentials: "same-origin",
        headers: { Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}), ...options.headers },
        signal: controller.signal
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw failure(payload?.error?.message || payload?.error || "The request could not be completed.", response.status);
      if (!payload || typeof payload !== "object") throw failure("The data server returned an invalid response.");
      return payload;
    } catch (error) {
      if (error.name === "AbortError") throw failure("The data server took too long to respond. Please retry.");
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function getClient() {
    if (mode !== "supabase" || !cloudConfig?.url || !cloudConfig?.anonKey) {
      throw failure("The database is not configured. Start the local server or configure Supabase in config.js.");
    }
    if (!clientPromise) {
      clientPromise = (async () => {
        if (!window.supabase) {
          await new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.95.0";
            const timer = setTimeout(() => reject(failure("Could not load the database client. Check your connection and retry.")), 15000);
            script.onload = () => { clearTimeout(timer); resolve(); };
            script.onerror = () => { clearTimeout(timer); reject(failure("Could not load the database client. Check your connection and retry.")); };
            document.head.appendChild(script);
          });
        }
        if (!window.supabase) throw failure("The database client is unavailable.");
        return window.supabase.createClient(cloudConfig.url, cloudConfig.anonKey);
      })().catch((error) => { clientPromise = null; throw error; });
    }
    return clientPromise;
  }

  async function rows(table, publishedOnly = false) {
    const client = await getClient();
    const collected = [];
    for (let offset = 0; ; offset += 500) {
      let query = client.from(table).select("*").order("created_at", { ascending: false }).order("id", { ascending: true });
      if (publishedOnly) query = query.eq("published", true);
      const { data, error } = await query.range(offset, offset + 499);
      if (error) throw error;
      collected.push(...(data || []));
      if (!data || data.length < 500) break;
    }
    return collected;
  }

  async function submit(functionName, value) {
    await getClient();
    return request(cloudConfig.url.replace(/\/$/, "") + "/functions/v1/" + functionName, {
      method: "POST",
      headers: { apikey: cloudConfig.anonKey },
      body: JSON.stringify(value)
    });
  }

  async function adminSession() {
    if (mode === "local") return request("/api/admin/session");
    const client = await getClient();
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    const user = data.session?.user;
    if (!user) return { user: null, isAdmin: false };
    const { data: membership, error: membershipError } = await client.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
    if (membershipError) throw membershipError;
    return { user: { id: user.id, email: user.email }, isAdmin: Boolean(membership) };
  }

  window.ShelterBackend = Object.freeze({
    mode,
    async health() {
      return mode === "local" ? request("/api/health") : { ok: true, database: "supabase", setupRequired: false };
    },
    async listShelters() {
      return mode === "local" ? (await request("/api/shelters")).shelters : rows("shelters", true);
    },
    async listReviews() {
      return mode === "local" ? (await request("/api/reviews")).reviews : rows("reviews");
    },
    async submitShelter(value) {
      const result = mode === "local"
        ? await request("/api/shelters", { method: "POST", body: JSON.stringify(value) })
        : await submit("submit-shelter", value);
      if (!result.shelter?.id) throw failure("The shelter was not returned by the data server.");
      return result.shelter;
    },
    async submitReview(value) {
      const result = mode === "local"
        ? await request("/api/reviews", { method: "POST", body: JSON.stringify(value) })
        : await submit("submit-review", value);
      if (!result.review?.id) throw failure("The review was not returned by the data server.");
      return result.review;
    },
    adminSession,
    async adminSignIn(credentials) {
      if (mode === "local") return request("/api/admin/login", { method: "POST", body: JSON.stringify(credentials) });
      const client = await getClient();
      const { error } = await client.auth.signInWithPassword(credentials);
      if (error) throw error;
      const session = await adminSession();
      if (!session.isAdmin) {
        await client.auth.signOut();
        throw failure("This account is not approved for the backroom.", 403);
      }
      return session;
    },
    async adminSignOut() {
      if (mode === "local") return request("/api/admin/logout", { method: "POST", body: "{}" });
      const { error } = await (await getClient()).auth.signOut();
      if (error) throw error;
    },
    async adminListShelters() {
      return mode === "local" ? (await request("/api/admin/shelters")).shelters : rows("shelters");
    },
    async adminListReviews() {
      return mode === "local" ? (await request("/api/admin/reviews")).reviews : rows("reviews");
    },
    async adminExport() {
      if (mode === "local") return request("/api/admin/export");
      const [shelters, reviews] = await Promise.all([rows("shelters"), rows("reviews")]);
      return { version: 1, exportedAt: new Date().toISOString(), shelters, reviews };
    },
    async adminUpdateShelter(id, value) {
      if (mode === "local") return (await request("/api/admin/shelters/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(value) })).shelter;
      const { data, error } = await (await getClient()).from("shelters").update(value).eq("id", id).select().single();
      if (error) throw error;
      return data;
    },
    async adminDeleteShelter(id) {
      if (mode === "local") return request("/api/admin/shelters/" + encodeURIComponent(id), { method: "DELETE" });
      const { data, error } = await (await getClient()).from("shelters").delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw failure("The shelter was not found or access was denied.", 404);
    },
    async adminDeleteReview(id) {
      if (mode === "local") return request("/api/admin/reviews/" + encodeURIComponent(id), { method: "DELETE" });
      const { data, error } = await (await getClient()).from("reviews").delete().eq("id", id).select("id");
      if (error) throw error;
      if (!data?.length) throw failure("The review was not found or access was denied.", 404);
    }
  });
})();
