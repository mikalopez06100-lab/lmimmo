import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  calculerMarge, calculerScore, classer, fourchetteSansExclus, hashAnnonce, margesTroisHypotheses,
  normaliserUrl, percentileCont, plafonnerConfiance, travauxM2Moyen, type Parametres,
} from "@/supabase/functions/lm-immo-deal/marge";
// @ts-expect-error module .mjs sans types
import { construirePrompt } from "../scripts/sync-prompt.mjs";

// Valeurs par défaut actuelles de lm_immo.parametres
const P: Parametres = {
  taux_frais_acquisition: 0.08, taux_portage_mensuel: 0.01, duree_mois: 9, taux_frais_revente: 0.04,
  seuil_vert: 0.15, seuil_jaune: 0.08, score_min_vert: 65,
};

describe("calculerMarge", () => {
  it("applique la formule du brief", () => {
    // T2 45 m², achat 150 000, travaux 500 €/m², 9 mois, revente 220 000
    const m = calculerMarge({ prix_achat: 150_000, surface: 45, travaux_m2: 500, duree_mois: 9, prix_revente: 220_000 }, P);
    expect(m.frais_acquisition).toBe(12_000);
    expect(m.travaux).toBe(22_500);
    expect(m.portage).toBe(13_500);
    expect(m.frais_revente).toBe(8_800);
    expect(m.cout_total).toBe(206_800);
    expect(m.marge_brute).toBe(13_200);
    expect(m.ratio_marge).toBeCloseTo(0.06, 5);
  });
  it("marge négative possible", () => {
    const m = calculerMarge({ prix_achat: 300_000, surface: 50, travaux_m2: 1000, duree_mois: 12, prix_revente: 280_000 }, P);
    expect(m.marge_brute).toBeLessThan(0);
    expect(m.ratio_marge).toBeLessThan(0);
  });
  it("calcule les 3 hypothèses, P25 la plus prudente", () => {
    const r = margesTroisHypotheses({ prix_achat: 150_000, surface: 45, travaux_m2: 500, duree_mois: 9 }, { p25: 200_000, mediane: 220_000, p75: 240_000 }, P);
    expect(r.p25.marge_brute).toBeLessThan(r.mediane.marge_brute);
    expect(r.mediane.marge_brute).toBeLessThan(r.p75.marge_brute);
  });
  it("moyenne des travaux", () => {
    expect(travauxM2Moyen(300, 700)).toBe(500);
    expect(travauxM2Moyen(null, 700)).toBe(700);
    expect(travauxM2Moyen(null, null)).toBe(0);
  });
});

describe("classer", () => {
  it("vert si ratio ≥ seuil_vert et score ≥ score_min_vert", () => {
    expect(classer(0.16, 70, "elevee", P)).toEqual({ couleur: "vert", mention: null });
  });
  it("jaune si ratio vert mais score insuffisant", () => {
    expect(classer(0.16, 60, "elevee", P).couleur).toBe("jaune");
  });
  it("jaune entre les deux seuils, rouge en dessous", () => {
    expect(classer(0.08, 90, "elevee", P).couleur).toBe("jaune");
    expect(classer(0.0799, 90, "elevee", P).couleur).toBe("rouge");
  });
  it("jamais vert si confiance faible : jaune + vérification manuelle", () => {
    expect(classer(0.30, 95, "faible", P)).toEqual({ couleur: "jaune", mention: "vérification manuelle" });
  });
  it("confiance moyenne n'empêche pas le vert", () => {
    expect(classer(0.20, 80, "moyenne", P).couleur).toBe("vert");
  });
});

describe("plafonnerConfiance", () => {
  it("plafonne à moyenne si localisation quartier/commune/inconnue", () => {
    expect(plafonnerConfiance("elevee", "quartier")).toBe("moyenne");
    expect(plafonnerConfiance("elevee", "commune")).toBe("moyenne");
    expect(plafonnerConfiance("elevee", null)).toBe("moyenne");
    expect(plafonnerConfiance("elevee", "adresse")).toBe("elevee");
    expect(plafonnerConfiance("elevee", "rue")).toBe("elevee");
    expect(plafonnerConfiance("faible", "commune")).toBe("faible");
  });
});

describe("calculerScore", () => {
  it("bornes : 0 et 100", () => {
    expect(calculerScore({ ratio_p25: -0.2, motivation: 0, baisse_prix: false, age_jours: 365, nb_red_flags: 10 }, P).total).toBe(0);
    expect(calculerScore({ ratio_p25: 0.5, motivation: 10, baisse_prix: true, age_jours: 1, nb_red_flags: 0 }, P).total).toBe(100);
  });
  it("red flags plafonnés à −20", () => {
    expect(calculerScore({ ratio_p25: 0.5, motivation: 10, baisse_prix: true, age_jours: 1, nb_red_flags: 9 }, P).detail.red_flags).toBe(-20);
  });
  it("marge pleine à 1,5 × seuil_vert", () => {
    expect(calculerScore({ ratio_p25: 0.225, motivation: 0, baisse_prix: false, age_jours: 100, nb_red_flags: 0 }, P).detail.marge).toBe(40);
    expect(calculerScore({ ratio_p25: 0.1125, motivation: 0, baisse_prix: false, age_jours: 100, nb_red_flags: 0 }, P).detail.marge).toBe(20);
  });
});

describe("dédoublonnage", () => {
  it("hash stable : arrondi de surface, accents et casse de commune", () => {
    const a = hashAnnonce({ type_local: "Appartement", surface: 45.2, prix: 150000, commune: "Villefranche-sur-Mer" });
    const b = hashAnnonce({ type_local: "appartement", surface: 44.8, prix: 150000, commune: "villefranche sur mer" });
    expect(a).toBe(b);
    expect(hashAnnonce({ type_local: "Appartement", surface: 45, prix: 149000, commune: "Nice" })).not.toBe(hashAnnonce({ type_local: "Appartement", surface: 45, prix: 150000, commune: "Nice" }));
    expect(hashAnnonce({ type_local: "Appartement", surface: 45, prix: 150000, commune: "Èze" })).toBe("appartement|45|150000|eze");
  });
  it("hash null si un champ manque", () => {
    expect(hashAnnonce({ type_local: "Maison", surface: 100, prix: null, commune: "Nice" })).toBeNull();
  });
  it("URL normalisée : sans utm, fragment, www ni slash final", () => {
    expect(normaliserUrl("https://www.leboncoin.fr/ad/ventes_immobilieres/123/?utm_source=mail&xtor=AD-1#photos"))
      .toBe("https://leboncoin.fr/ad/ventes_immobilieres/123");
    expect(normaliserUrl("pas une url")).toBeNull();
  });
});

describe("percentiles et exclusion de comparables", () => {
  it("percentile_cont identique à Postgres", () => {
    expect(percentileCont([1, 2, 3, 4], 0.25)).toBeCloseTo(1.75);
    expect(percentileCont([1, 2, 3, 4], 0.5)).toBeCloseTo(2.5);
    expect(percentileCont([10], 0.75)).toBe(10);
  });
  it("exclure une vente atypique remonte la P25", () => {
    const v = [2533, 4800, 5000, 5100, 5300].map((p, i) => ({ id_mutation: `m${i}`, prix_m2: p }));
    const avec = fourchetteSansExclus(v, [], 60)!; const sans = fourchetteSansExclus(v, ["m0"], 60)!;
    expect(sans.prix_m2.p25).toBeGreaterThan(avec.prix_m2.p25);
    expect(sans.nb_ventes).toBe(4);
    expect(sans.prix_revente.p25 % 1000).toBe(0);
    expect(fourchetteSansExclus(v, v.map((x) => x.id_mutation), 60)).toBeNull();
  });
});

describe("prompt versionné", () => {
  it("prompt.ts est synchronisé avec prompts/analyse.md", () => {
    expect(readFileSync("supabase/functions/lm-immo-deal/prompt.ts", "utf8")).toBe(construirePrompt(readFileSync("prompts/analyse.md", "utf8")));
  });
});

import { appliquerCoef, coefRevente, dureeModele, forfaitTravaux, modeleTravauxParDefaut, travauxRetenus } from "@/supabase/functions/lm-immo-deal/marge";
describe("modèles de travaux", () => {
  const PT: Parametres = {
    ...P,
    travaux_m2: { revente_etat: 0, rafraichissement: 500, renovation_complete: 1000, haut_de_gamme: 1500 },
    coef_revente: { revente_etat: 0.9, rafraichissement: 1, renovation_complete: 1.05, haut_de_gamme: 1.1 },
  };
  it("forfaits et coefficients lus dans les paramètres", () => {
    expect(forfaitTravaux("revente_etat", PT)).toBe(0);
    expect(forfaitTravaux("rafraichissement", PT)).toBe(500);
    expect(forfaitTravaux("renovation_complete", PT)).toBe(1000);
    expect(forfaitTravaux("haut_de_gamme", PT)).toBe(1500);
    expect(coefRevente("revente_etat", PT)).toBe(0.9);
    expect(coefRevente("haut_de_gamme", PT)).toBe(1.1);
    expect(coefRevente("rafraichissement", PT)).toBe(1);
    expect(coefRevente("renovation_complete", PT)).toBe(1.05);
    expect(coefRevente("personnalise", PT)).toBe(1);
    expect(forfaitTravaux("haut_de_gamme", { ...PT, travaux_m2: { haut_de_gamme: 1700 } })).toBe(1700);
  });
  it("valeurs par défaut si absentes des paramètres", () => {
    expect(coefRevente("revente_etat", P)).toBe(0.9);
    expect(coefRevente("haut_de_gamme", P)).toBe(1.1);
    expect(coefRevente("renovation_complete", P)).toBe(1.05);
    expect(forfaitTravaux("renovation_complete", P)).toBe(1000);
  });
  it("modèle proposé selon l'état : bon état → rafraîchissement, jamais haut de gamme ni en l'état", () => {
    expect(modeleTravauxParDefaut("bon_etat")).toBe("rafraichissement");
    expect(modeleTravauxParDefaut("a_rafraichir")).toBe("rafraichissement");
    expect(modeleTravauxParDefaut("a_renover_lourd")).toBe("renovation_complete");
    expect(modeleTravauxParDefaut("inconnu")).toBe("renovation_complete");
  });
  it("priorité : montant saisi > modèle choisi > état", () => {
    expect(travauxRetenus({}, "a_rafraichir", PT)).toEqual({ modele: "rafraichissement", travaux_m2: 500, coef_revente: 1, duree_mois: 6 });
    expect(travauxRetenus({ modele_travaux: "haut_de_gamme" }, "a_rafraichir", PT)).toEqual({ modele: "haut_de_gamme", travaux_m2: 1500, coef_revente: 1.1, duree_mois: 12 });
    expect(travauxRetenus({ modele_travaux: "revente_etat" }, "a_renover_lourd", PT)).toEqual({ modele: "revente_etat", travaux_m2: 0, coef_revente: 0.9, duree_mois: 4 });
    expect(travauxRetenus({ modele_travaux: "aucun" }, "a_renover_lourd", PT).modele).toBe("revente_etat");
    expect(travauxRetenus({ modele_travaux: "haut_de_gamme", travaux_m2: 800 }, "a_rafraichir", PT)).toEqual({ modele: "personnalise", travaux_m2: 800, coef_revente: 1, duree_mois: 9 });
    expect(travauxRetenus({ modele_travaux: "n_importe_quoi" }, "a_renover_lourd", PT).travaux_m2).toBe(1000);
  });
  it("durée de portage par modèle : 4 / 6 / 9 / 12 mois, la saisie l'emporte", () => {
    expect(dureeModele("revente_etat", P)).toBe(4);
    expect(dureeModele("rafraichissement", P)).toBe(6);
    expect(dureeModele("renovation_complete", P)).toBe(9);
    expect(dureeModele("haut_de_gamme", P)).toBe(12);
    expect(dureeModele("personnalise", P)).toBe(9);
    expect(dureeModele("haut_de_gamme", { ...P, duree_mois_modele: { haut_de_gamme: 14 } })).toBe(14);
    expect(travauxRetenus({ modele_travaux: "haut_de_gamme", duree_mois: 10 }, null, PT).duree_mois).toBe(10);
  });
  it("coefficient appliqué à toute la fourchette, arrondi au millier", () => {
    expect(appliquerCoef({ p25: 200_000, mediane: 220_000, p75: 240_000 }, 1.1)).toEqual({ p25: 220_000, mediane: 242_000, p75: 264_000 });
    expect(appliquerCoef({ p25: 200_000, mediane: 220_000, p75: 240_000 }, 0.9)).toEqual({ p25: 180_000, mediane: 198_000, p75: 216_000 });
  });
  it("T2 45 m² : rénovation complète vs revente en l'état vs haut de gamme", () => {
    const base = { prix_achat: 150_000, surface: 45 };
    const marche = { p25: 220_000, mediane: 220_000, p75: 220_000 };
    const run = (m: string) => {
      const t = travauxRetenus({ modele_travaux: m }, null, PT);
      return calculerMarge({ ...base, travaux_m2: t.travaux_m2, duree_mois: t.duree_mois, prix_revente: appliquerCoef(marche, t.coef_revente).p25 }, PT);
    };
    expect(run("renovation_complete")).toMatchObject({ travaux: 45_000, portage: 13_500, prix_revente: 231_000 });
    expect(run("revente_etat")).toMatchObject({ travaux: 0, prix_revente: 198_000, portage: 6_000 });
    expect(run("rafraichissement")).toMatchObject({ travaux: 22_500, portage: 9_000 });
    expect(run("haut_de_gamme")).toMatchObject({ travaux: 67_500, prix_revente: 242_000, portage: 18_000 });
  });
});
