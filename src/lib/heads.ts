// HeadDB client — headdb.net's public v1 catalog API (86,260 heads, 11 categories).
// Reads only need CORS `*` (verified), no auth. The PNG image endpoint serves
// the rendered head directly as image/png.
//
// API notes (probed live):
//   GET /api/v1/heads?q=&category=&limit=&page=&sort=name&direction=asc
//     -> { items: Head[], pagination: { page, limit, total, totalPages } }
//     limit must be >= 12 (smaller values fail validation) and the service is
//     occasionally slow — every call here carries a generous timeout.
//   GET /api/v1/categories -> { items: [{ id, name, slug, headCount }] }
//   GET /api/v1/heads/{id}/image?size=64 -> image/png

const BASE = "https://headdb.net/api/v1";
const MIN_LIMIT = 12;
const TIMEOUT_MS = 20_000;

export type Head = {
  id: number;
  name: string;
  texture: string;
  textureSource?: string;
  textureUrl?: string;
  textureValue?: string;
  category?: { name: string; slug: string } | null;
  tags?: { name: string; slug: string }[];
};

export type HeadPage = {
  items: Head[];
  page: number;
  totalPages: number;
  total: number;
};

export type HeadCategory = { id: number; name: string; slug: string; headCount: number };

/** Direct PNG URL for a head's rendered image (square head icon). */
export function headImage(id: number, size = 64): string {
  return `${BASE}/heads/${id}/image?size=${size}`;
}

/** Rendered head image as a <img src> — HeadDB sends `access-control-allow-origin: *`. */
export function headImg(id: number, size = 64): string {
  return headImage(id, size);
}

async function getJson<T>(url: string): Promise<T> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error(`headdb ${r.status}`);
    return (await r.json()) as T;
  } finally {
    window.clearTimeout(t);
  }
}

/** Search / browse heads. `q` optional, `category` is a category slug. */
export async function fetchHeads(opts: {
  q?: string;
  category?: string;
  page?: number;
  limit?: number;
}): Promise<HeadPage> {
  const limit = Math.max(MIN_LIMIT, opts.limit ?? 24);
  const p = new URLSearchParams({ limit: String(limit), page: String(opts.page ?? 1), sort: "name", direction: "asc" });
  if (opts.q) p.set("q", opts.q.slice(0, 120));
  if (opts.category) p.set("category", opts.category);
  const j = await getJson<{ items: Head[]; pagination?: { page: number; totalPages: number; total: number } }>(
    `${BASE}/heads?${p.toString()}`,
  );
  return {
    items: j.items ?? [],
    page: j.pagination?.page ?? opts.page ?? 1,
    totalPages: j.pagination?.totalPages ?? 1,
    total: j.pagination?.total ?? (j.items?.length ?? 0),
  };
}

/** The 11 catalog categories with head counts. */
export async function fetchCategories(): Promise<HeadCategory[]> {
  const j = await getJson<{ items: HeadCategory[] }>(`${BASE}/categories`);
  return j.items ?? [];
}