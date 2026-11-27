// API Adresse (BAN) — appelée depuis le navigateur, limitée au 06.
export type Adresse = { label: string; lat: number; lon: number; citycode: string; type: string; city: string; postcode: string };
export async function chercherAdresse(q: string): Promise<Adresse[]> {
  if (q.trim().length < 4) return [];
  const u = new URL("https://api-adresse.data.gouv.fr/search/");
  u.searchParams.set("q", q); u.searchParams.set("limit", "6"); u.searchParams.set("lat", "43.70"); u.searchParams.set("lon", "7.25");
  const r = await fetch(u.toString());
  if (!r.ok) return [];
  const j = await r.json();
  return (j.features ?? [])
    .filter((f: any) => String(f.properties.citycode ?? "").startsWith("06"))
    .map((f: any) => ({ label: f.properties.label, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], citycode: f.properties.citycode, type: f.properties.type, city: f.properties.city, postcode: f.properties.postcode }));
}
