// Calcul de marge, classement et score LM-IMMO.
// Module pur, sans dépendance : importé par l'edge function (Deno) ET par l'appli Next (recalcul en direct).
// Tous les taux et seuils viennent de lm_immo.parametres.valeurs.

export type Confiance = "elevee" | "moyenne" | "faible";
export type Couleur = "vert" | "jaune" | "rouge";
export type Precision = "adresse" | "rue" | "quartier" | "commune";
export type Hypothese = "p25" | "mediane" | "p75";

export type Parametres = {
  taux_frais_acquisition: number;
  taux_portage_mensuel: number;
  duree_mois: number;
  taux_frais_revente: number;
  seuil_vert: number;
  seuil_jaune: number;
  score_min_vert: number;
  comparables?: { tolerance_surface?: number; min_ventes?: number };
  travaux_m2?: Partial<Record<ModeleTravaux, number>>;
  coef_revente?: Partial<Record<ModeleTravaux, number>>;
  duree_mois_modele?: Partial<Record<ModeleTravaux, number>>;
};

// ---------- Modèles de travaux (dans parametres.valeurs.travaux_m2 et .coef_revente) ----------
// Chaque modèle = un forfait de travaux en €/m² + un coefficient appliqué au prix de revente DVF.
export type ModeleTravaux = "revente_etat" | "rafraichissement" | "renovation_complete" | "haut_de_gamme";
export const MODELES_TRAVAUX: { id: ModeleTravaux; label: string }[] = [
  { id: "revente_etat", label: "Revente en l'état" },
  { id: "rafraichissement", label: "Rafraîchissement" },
  { id: "renovation_complete", label: "Rénovation complète" },
  { id: "haut_de_gamme", label: "Haut de gamme" },
];
const FORFAITS_DEFAUT: Record<ModeleTravaux, number> = { revente_etat: 0, rafraichissement: 500, renovation_complete: 1000, haut_de_gamme: 1500 };
const COEF_DEFAUT: Record<ModeleTravaux, number> = { revente_etat: 0.9, rafraichissement: 1, renovation_complete: 1.05, haut_de_gamme: 1.1 };
const DUREE_DEFAUT: Record<ModeleTravaux, number> = { revente_etat: 4, rafraichissement: 6, renovation_complete: 9, haut_de_gamme: 12 };
const ALIAS: Record<string, ModeleTravaux> = { aucun: "revente_etat" }; // ancien identifiant

function modeleValide(m: unknown): ModeleTravaux | null {
  if (typeof m !== "string") return null;
  const x = ALIAS[m] ?? m;
  return MODELES_TRAVAUX.some((t) => t.id === x) ? (x as ModeleTravaux) : null;
}

/** €/m² du modèle, lu dans les paramètres (valeurs de Michaël par défaut). */
export function forfaitTravaux(m: ModeleTravaux, p: Parametres): number {
  return p.travaux_m2?.[m] ?? FORFAITS_DEFAUT[m];
}

/** Coefficient sur le prix de revente DVF : 0,9 en l'état, 1 en rafraîchissement, 1,05 en rénovation complète, 1,1 en haut de gamme. */
export function coefRevente(m: ModeleTravaux | "personnalise", p: Parametres): number {
  if (m === "personnalise") return 1;
  return p.coef_revente?.[m] ?? COEF_DEFAUT[m];
}

/** Durée de portage par défaut du modèle (mois). « Personnalisé » : duree_mois générale. */
export function dureeModele(m: ModeleTravaux | "personnalise", p: Parametres): number {
  if (m === "personnalise") return p.duree_mois;
  return p.duree_mois_modele?.[m] ?? DUREE_DEFAUT[m];
}

/**
 * Modèle proposé d'après l'état estimé par l'IA. Haut de gamme et revente en l'état ne sont
 * jamais proposés : ce sont des choix de stratégie. Bon état → rafraîchissement ;
 * lourd ou inconnu → rénovation complète (prudent).
 */
export function modeleTravauxParDefaut(etat: string | null | undefined): ModeleTravaux {
  if (etat === "bon_etat" || etat === "a_rafraichir") return "rafraichissement";
  return "renovation_complete";
}

/**
 * Hypothèses de travaux retenues : montant saisi à la main > modèle choisi > modèle déduit de l'état.
 * Durée : saisie à la main > durée du modèle.
 */
export function travauxRetenus(
  h: { travaux_m2?: number | null; modele_travaux?: string | null; duree_mois?: number | null },
  etat: string | null | undefined, p: Parametres,
) {
  const dureeSaisie = typeof h.duree_mois === "number" && Number.isFinite(h.duree_mois) && h.duree_mois > 0 ? h.duree_mois : null;
  if (typeof h.travaux_m2 === "number" && Number.isFinite(h.travaux_m2) && h.travaux_m2 >= 0) {
    return { modele: "personnalise" as const, travaux_m2: h.travaux_m2, coef_revente: 1, duree_mois: dureeSaisie ?? p.duree_mois };
  }
  const m = modeleValide(h.modele_travaux) ?? modeleTravauxParDefaut(etat);
  return { modele: m, travaux_m2: forfaitTravaux(m, p), coef_revente: coefRevente(m, p), duree_mois: dureeSaisie ?? dureeModele(m, p) };
}

/** Applique le coefficient de revente à la fourchette DVF (arrondi au millier, comme get_comparables). */
export function appliquerCoef(f: Fourchette, coef: number): Fourchette {
  if (coef === 1) return f;
  const k = (x: number) => Math.round((x * coef) / 1000) * 1000;
  return { p25: k(f.p25), mediane: k(f.mediane), p75: k(f.p75) };
}

export type Fourchette = { p25: number; mediane: number; p75: number };

export type EntreeMarge = {
  prix_achat: number;
  surface: number;
  travaux_m2: number; // €/m², forfait du modèle de travaux retenu
  duree_mois: number;
  prix_revente: number;
};

export type Marge = {
  prix_revente: number;
  prix_achat: number;
  frais_acquisition: number;
  travaux: number;
  portage: number;
  frais_revente: number;
  cout_total: number;
  marge_brute: number;
  ratio_marge: number;
};

const r0 = (n: number) => Math.round(n);

export function calculerMarge(e: EntreeMarge, p: Parametres): Marge {
  const frais_acquisition = e.prix_achat * p.taux_frais_acquisition;
  const travaux = e.surface * e.travaux_m2;
  const portage = e.prix_achat * p.taux_portage_mensuel * e.duree_mois;
  const frais_revente = e.prix_revente * p.taux_frais_revente;
  const cout_total = e.prix_achat + frais_acquisition + travaux + portage + frais_revente;
  const marge_brute = e.prix_revente - cout_total;
  return {
    prix_revente: r0(e.prix_revente), prix_achat: r0(e.prix_achat),
    frais_acquisition: r0(frais_acquisition), travaux: r0(travaux), portage: r0(portage),
    frais_revente: r0(frais_revente), cout_total: r0(cout_total), marge_brute: r0(marge_brute),
    ratio_marge: e.prix_revente > 0 ? marge_brute / e.prix_revente : -1,
  };
}

/** Marge sur les 3 hypothèses de revente (P25 / médiane / P75). */
export function margesTroisHypotheses(
  base: Omit<EntreeMarge, "prix_revente">, revente: Fourchette, p: Parametres,
): Record<Hypothese, Marge> {
  return {
    p25: calculerMarge({ ...base, prix_revente: revente.p25 }, p),
    mediane: calculerMarge({ ...base, prix_revente: revente.mediane }, p),
    p75: calculerMarge({ ...base, prix_revente: revente.p75 }, p),
  };
}

export function travauxM2Moyen(bas: number | null | undefined, haut: number | null | undefined): number {
  const v = [bas, haut].filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
}

/** Confiance plafonnée à « moyenne » si la localisation n'est connue qu'au quartier ou à la commune. */
export function plafonnerConfiance(c: Confiance, precision: Precision | null | undefined): Confiance {
  if ((precision === "quartier" || precision === "commune" || !precision) && c === "elevee") return "moyenne";
  return c;
}

/**
 * Score sur 100 : marge 40, motivation 30, réactivité 20, red flags jusqu'à −20.
 * Barèmes internes (À VALIDER par Michaël, le brief ne les fixe pas) :
 *  - marge : 0 pt si ratio P25 ≤ 0, 40 pts à 1,5 × seuil_vert, linéaire entre les deux ;
 *  - motivation : score_motivation_vendeur / 10 × 30 ;
 *  - réactivité : 10 pts si baisse de prix constatée + 10 pts de fraîcheur
 *    (10 si vue il y a ≤ 7 jours, décroît jusqu'à 0 à 60 jours) ;
 *  - red flags : −5 par red flag, plafonné à −20.
 * NB : 40 + 30 + 20 = 90, pas 100 (incohérence du brief). La partie positive est ramenée sur 100
 * (× 100/90) avant d'appliquer les red flags, pour que score_min_vert (65) garde son sens.
 */
export type EntreeScore = {
  ratio_p25: number;
  motivation: number; // 0–10
  baisse_prix: boolean;
  age_jours: number;
  nb_red_flags: number;
};
export function calculerScore(s: EntreeScore, p: Parametres) {
  const cible = 1.5 * p.seuil_vert;
  const marge = 40 * clamp(s.ratio_p25 / cible, 0, 1);
  const motivation = 30 * clamp(s.motivation / 10, 0, 1);
  const fraicheur = s.age_jours <= 7 ? 10 : 10 * clamp(1 - (s.age_jours - 7) / 53, 0, 1);
  const reactivite = (s.baisse_prix ? 10 : 0) + fraicheur;
  const red_flags = -Math.min(20, 5 * Math.max(0, s.nb_red_flags));
  const total = Math.round(clamp(((marge + motivation + reactivite) * 100) / 90 + red_flags, 0, 100));
  return { total, detail: { marge: r0(marge), motivation: r0(motivation), reactivite: r0(reactivite), red_flags } };
}

/** Classement sur l'hypothèse P25. Jamais vert si la confiance est faible. */
export function classer(ratio_p25: number, score: number, confiance: Confiance, p: Parametres): { couleur: Couleur; mention: string | null } {
  let couleur: Couleur = ratio_p25 >= p.seuil_vert && score >= p.score_min_vert ? "vert" : ratio_p25 >= p.seuil_jaune ? "jaune" : "rouge";
  if (couleur === "vert" && confiance === "faible") return { couleur: "jaune", mention: "vérification manuelle" };
  return { couleur, mention: confiance === "faible" ? "vérification manuelle" : null };
}

/** Hash de dédoublonnage : type + surface arrondie + prix + commune. */
export function hashAnnonce(a: { type_local?: string | null; surface?: number | null; prix?: number | null; commune?: string | null }): string | null {
  if (!a.type_local || !a.surface || !a.prix || !a.commune) return null;
  const commune = a.commune.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return [a.type_local.toLowerCase(), Math.round(a.surface), Math.round(a.prix), commune].join("|");
}

/** Normalise une URL d'annonce pour le dédoublonnage (sans paramètres de suivi ni fragment). */
export function normaliserUrl(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const x = new URL(u.trim());
    x.hash = "";
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|xtor|at_|fbclid|gclid)/i.test(k)) x.searchParams.delete(k);
    x.hostname = x.hostname.replace(/^www\./, "");
    return x.toString().replace(/\/$/, "");
  } catch { return null; }
}

/** Percentile continu (interpolation linéaire), identique à percentile_cont de Postgres. */
export function percentileCont(valeurs: number[], q: number): number {
  const v = [...valeurs].sort((a, b) => a - b);
  if (!v.length) return NaN;
  const pos = (v.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return v[lo] + (v[hi] - v[lo]) * (pos - lo);
}

/**
 * Fourchette recalculée sur les ventes affichées, hors comparables exclus.
 * Approximation assumée : get_comparables ne renvoie que les 40 ventes les plus proches,
 * le recalcul se fait donc sur ces 40 moins les exclues (pas sur la totalité).
 */
export function fourchetteSansExclus(ventes: { id_mutation: string; prix_m2: number }[], exclus: string[], surface: number) {
  const gardees = ventes.filter((v) => !exclus.includes(v.id_mutation)).map((v) => Number(v.prix_m2));
  if (gardees.length === 0) return null;
  const m2 = { p25: percentileCont(gardees, 0.25), mediane: percentileCont(gardees, 0.5), p75: percentileCont(gardees, 0.75) };
  const k = (x: number) => Math.round((x * surface) / 1000) * 1000;
  return {
    nb_ventes: gardees.length,
    prix_m2: { p25: r0(m2.p25), mediane: r0(m2.mediane), p75: r0(m2.p75) },
    prix_revente: { p25: k(m2.p25), mediane: k(m2.mediane), p75: k(m2.p75) },
  };
}

function clamp(x: number, a: number, b: number) { return Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : a; }
