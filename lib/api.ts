import { SUPABASE_URL, supabase, type Estimation } from "@/lib/supabase";
import type { Couleur } from "@/supabase/functions/lm-immo-deal/marge";

async function appel<T>(body: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Session expirée, reconnecte-toi.");
  const r = await fetch(`${SUPABASE_URL}/functions/v1/lm-immo-deal`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
    body: JSON.stringify(body),
  });
  const res = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(res.error ?? `Erreur ${r.status}`);
  return res as T;
}

export type Analyse = {
  extraction: Record<string, unknown>;
  score_motivation_vendeur: number; signaux: string[];
  etat_estime: "a_renover_lourd" | "a_rafraichir" | "bon_etat" | "inconnu";
  travaux_m2_bas: number; travaux_m2_haut: number; red_flags: string[];
  potentiel_valorisation: string; resume: string; infos_manquantes: string[];
  erreur?: string;
};
export type Hypotheses = { prix_achat?: number | null; travaux_m2?: number | null; modele_travaux?: string | null; duree_mois?: number | null; exclus?: string[]; revente_recalculee?: { p25: number; mediane: number; p75: number } | null };
export type Fiche = {
  annonce: {
    id: string; source: string; url: string | null; titre: string | null; prix: number | null; surface: number | null; nb_pieces: number | null;
    type_local: string | null; code_postal: string | null; commune: string | null; quartier: string | null; adresse: string | null;
    description: string | null; lat: number | null; lon: number | null; precision_localisation: string | null;
    statut_pipeline: string; couleur: Couleur | null; score: number | null; first_seen_at: string; last_seen_at: string;
  };
  analyse: { modele: string; prompt_version: string; resultat: Analyse; cout_eur: number; created_at: string } | null;
  estimation: { resultat: Estimation; confiance: Estimation["confiance"]; created_at: string } | null;
  deal: { statut: string; hypotheses: Hypotheses; notes: string | null; updated_at: string } | null;
  prix_historique: { prix: number; vu_le: string }[];
  parametres: import("@/supabase/functions/lm-immo-deal/marge").Parametres;
};
export type BienListe = { id: string; titre: string | null; prix: number | null; surface: number | null; type_local: string | null; commune: string | null; source: string; couleur: Couleur | null; score: number | null; statut_pipeline: string; first_seen_at: string; statut: string | null };

export const api = {
  ajouter: (b: { url?: string; texte: string; adresse?: unknown; prix?: string; surface?: string; type_local?: string }) =>
    appel<{ id: string; deja_connu: boolean; changement_prix?: { avant: number; apres: number } }>({ action: "ajouter", ...b }),
  fiche: (id: string) => appel<Fiche>({ action: "fiche", id }),
  liste: () => appel<{ biens: BienListe[] }>({ action: "liste" }),
  majDeal: (id: string, b: { statut?: string; notes?: string; hypotheses?: Hypotheses }) => appel<{ ok: true }>({ action: "maj_deal", id, ...b }),
  reanalyser: (id: string) => appel<{ ok: boolean; erreur: string | null }>({ action: "reanalyser", id }),
};
