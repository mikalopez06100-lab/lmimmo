import { createClient } from "@supabase/supabase-js";

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
export const supabase = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { persistSession: true, storageKey: "lm-immo-auth" },
});

export type Comparable = {
  id_mutation: string; date_mutation: string; valeur_fonciere: number; surface_bati: number;
  nb_pieces: number | null; prix_m2: number; adresse: string; nom_commune: string; dist: number; lat: number; lon: number;
};
export type Estimation = {
  type_local: string; surface: number; date_reference_dvf: string; rayon_m: number | null; mois: number;
  niveau_elargissement: number; commune: string; nb_ventes: number; confiance: "elevee" | "moyenne" | "faible";
  prix_m2: { p25: number; mediane: number; p75: number };
  prix_revente: { p25: number; mediane: number; p75: number };
  ventes: Comparable[];
};

export async function estimer(params: { lat: number; lon: number; type: string; surface: number; code_commune?: string }): Promise<Estimation> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Session expirée, reconnecte-toi.");
  const r = await fetch(`${SUPABASE_URL}/functions/v1/lm-immo-estimer`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
    body: JSON.stringify(params),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? `Erreur ${r.status}`);
  return body as Estimation;
}
