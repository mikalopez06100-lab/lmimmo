"use client";
import { use, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import AuthGate from "@/components/AuthGate";
import Nav from "@/components/Nav";
import { api, type Fiche } from "@/lib/api";
import {
  appliquerCoef, calculerScore, classer, coefRevente, dureeModele, forfaitTravaux, fourchetteSansExclus, margesTroisHypotheses, MODELES_TRAVAUX, travauxRetenus, type Confiance, type Hypothese, type ModeleTravaux,
} from "@/supabase/functions/lm-immo-deal/marge";

const Carte = dynamic(() => import("@/components/CarteComparables"), { ssr: false });
const eur = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? "—" : Math.round(n).toLocaleString("fr-FR") + " €");
const pct = (r: number) => (r * 100).toFixed(1).replace(".", ",") + " %";
const PASTILLE = { vert: "🟢 À contacter", jaune: "🟡 À surveiller", rouge: "🔴 À ignorer" } as const;
const CONF: Record<Confiance, string> = { elevee: "Confiance élevée", moyenne: "Confiance moyenne", faible: "Confiance faible — vérification manuelle" };
const ETAT: Record<string, string> = { a_renover_lourd: "À rénover lourdement", a_rafraichir: "À rafraîchir", bon_etat: "Bon état", inconnu: "État inconnu" };
const STATUTS = ["nouveau", "contacte", "visite", "offre", "abandonne", "achete"];
const LIGNES: [keyof ReturnType<typeof margesTroisHypotheses>["p25"], string][] = [
  ["prix_revente", "Prix de revente"], ["prix_achat", "Prix d'achat"], ["frais_acquisition", "Frais d'acquisition"],
  ["travaux", "Travaux"], ["portage", "Portage"], ["frais_revente", "Frais de revente"], ["marge_brute", "Marge brute"],
];
const num0 = (s: string) => (s.trim() === "0" ? 0 : num(s));
const num = (s: string) => { const n = Number(s.replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : null; };

function FicheDeal({ id }: { id: string }) {
  const [f, setF] = useState<Fiche | null>(null); const [err, setErr] = useState<string | null>(null);
  const [prixAchat, setPrixAchat] = useState(""); const [travaux, setTravaux] = useState(""); const [modele, setModele] = useState<ModeleTravaux | "personnalise">("renovation_complete"); const [duree, setDuree] = useState("");
  const [exclus, setExclus] = useState<string[]>([]); const [statut, setStatut] = useState("nouveau"); const [notes, setNotes] = useState("");
  const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);

  async function charger() {
    try {
      const r = await api.fiche(id); setF(r);
      const h = r.deal?.hypotheses ?? {}; const an = r.analyse?.resultat;
      setPrixAchat(String(h.prix_achat ?? r.annonce.prix ?? ""));
      const tr = travauxRetenus(h, an && !an.erreur ? an.etat_estime : null, r.parametres);
      setModele(tr.modele); setTravaux(String(tr.travaux_m2));
      setDuree(String(tr.duree_mois));
      setExclus(h.exclus ?? []); setStatut(r.deal?.statut ?? "nouveau"); setNotes(r.deal?.notes ?? "");
    } catch (e: any) { setErr(e.message); }
  }
  useEffect(() => { charger(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const calc = useMemo(() => {
    if (!f?.estimation || !f.annonce.surface) return null;
    const est = f.estimation.resultat; const surface = Number(f.annonce.surface);
    const recalc = exclus.length ? fourchetteSansExclus(est.ventes, exclus, surface) : null;
    const marche = recalc?.prix_revente ?? est.prix_revente;
    const coef = coefRevente(modele, f.parametres);
    const revente = appliquerCoef(marche, coef);
    const base = { prix_achat: num(prixAchat) ?? 0, surface, travaux_m2: num0(travaux) ?? 0, duree_mois: num(duree) ?? dureeModele(modele, f.parametres) };
    const marges = margesTroisHypotheses(base, revente, f.parametres);
    const an = f.analyse?.resultat;
    const baisse = f.prix_historique.some((p) => Number(p.prix) > Number(f.annonce.prix));
    const score = calculerScore({
      ratio_p25: marges.p25.ratio_marge, motivation: an && !an.erreur ? an.score_motivation_vendeur : 0, baisse_prix: baisse,
      age_jours: (Date.now() - new Date(f.annonce.first_seen_at).getTime()) / 86400000, nb_red_flags: an && !an.erreur ? an.red_flags.length : 0,
    }, f.parametres);
    const cl = classer(marges.p25.ratio_marge, score.total, f.estimation.confiance, f.parametres);
    // Prix d'achat max pour atteindre le seuil vert sur P25 (marge linéaire en prix d'achat)
    const k = 1 + f.parametres.taux_frais_acquisition + f.parametres.taux_portage_mensuel * base.duree_mois;
    const prixMaxVert = (revente.p25 * (1 - f.parametres.taux_frais_revente - f.parametres.seuil_vert) - surface * base.travaux_m2) / k;
    return { marche, coef, revente, recalc, marges, score, cl, prixMaxVert };
  }, [f, prixAchat, travaux, duree, exclus, modele]);

  async function sauver(extra: { statut?: string; notes?: string } = {}) {
    if (!f) return; setBusy(true); setMsg(null);
    try {
      await api.majDeal(id, {
        ...extra,
        hypotheses: { prix_achat: num(prixAchat), travaux_m2: modele === "personnalise" ? num0(travaux) : null, modele_travaux: modele === "personnalise" ? null : modele, duree_mois: num(duree) === dureeModele(modele, f.parametres) ? null : num(duree), exclus, revente_recalculee: calc?.recalc?.prix_revente ?? null },
      });
      setMsg("Enregistré."); await charger();
    } catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  }
  async function reanalyser() {
    setBusy(true); setMsg("Analyse en cours…");
    try { const r = await api.reanalyser(id); setMsg(r.ok ? "Analyse refaite." : `Échec : ${r.erreur}`); await charger(); }
    catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  }

  if (err) return <main className="wrap"><Nav /><p className="err">{err}</p></main>;
  if (!f) return <main className="wrap"><Nav /><p className="muted">Chargement…</p></main>;
  const a = f.annonce; const an = f.analyse?.resultat; const est = f.estimation?.resultat; const analyseOk = an && !an.erreur;
  const deja = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("deja");

  return (
    <main className="wrap">
      <Nav />
      {deja && <p className="warn">Cette annonce était déjà connue : fiche existante affichée.</p>}
      <header className="stack">
        <h1>{a.titre ?? `${a.type_local ?? "Bien"} ${a.surface ?? "?"} m²`}</h1>
        <p className="muted">
          {a.type_local ?? "type ?"} · {a.surface ?? "?"} m²{a.nb_pieces ? ` · ${a.nb_pieces} p.` : ""} · {eur(a.prix)} · {a.adresse ?? a.quartier ?? ""} {a.commune ?? ""}
          {" · "}localisation : {a.precision_localisation ?? "inconnue"}
          {a.url && <> · <a href={a.url} target="_blank" rel="noreferrer">annonce ({a.source})</a></>}
        </p>
      </header>

      {a.statut_pipeline === "analyse_echouee" && (
        <div className="card stack"><p className="err">Analyse IA échouée{an?.erreur ? ` : ${an.erreur}` : ""}.</p>
          <button onClick={reanalyser} disabled={busy}>Relancer l'analyse</button></div>
      )}
      {!est && analyseOk && <p className="warn card">Pas d'estimation DVF : il manque {!a.lat ? "la localisation" : !a.surface ? "la surface" : !a.type_local ? "le type" : "le prix"}. Corrige l'annonce via /ajouter (champs de correction) ou relance l'analyse.</p>}

      {calc && f.estimation && est && (
        <section className="card stack">
          <div className="verdict">
            <span className={`verdict-c ${calc.cl.couleur}`}>{PASTILLE[calc.cl.couleur]}</span>
            <span className="score-big">{calc.score.total}<small>/100</small></span>
          </div>
          {calc.cl.mention && <p className="warn">⚠ {calc.cl.mention}</p>}
          <p className="muted small">Score : marge {calc.score.detail.marge}/40 · motivation {calc.score.detail.motivation}/30 · réactivité {calc.score.detail.reactivite}/20 · red flags {calc.score.detail.red_flags} (ramené sur 100). Classement sur l'hypothèse P25 (prudente).</p>
          <p className="muted small">Prix d'achat maximum pour viser {pct(f.parametres.seuil_vert)} de marge en P25 : <strong>{eur(calc.prixMaxVert)}</strong></p>
        </section>
      )}

      {analyseOk && an && (
        <section className="card stack">
          <p><strong>{an.resume}</strong></p>
          <p className="muted small">{ETAT[an.etat_estime]} · avis IA sur les travaux {an.travaux_m2_bas}–{an.travaux_m2_haut} €/m² (indicatif, la marge utilise ton forfait) · motivation vendeur {an.score_motivation_vendeur}/10</p>
          {an.signaux.length > 0 && <div><h3>Signaux</h3><ul>{an.signaux.map((s) => <li key={s}>{s}</li>)}</ul></div>}
          {an.red_flags.length > 0 && <div><h3>Red flags</h3><ul className="rf">{an.red_flags.map((s) => <li key={s}>{s}</li>)}</ul></div>}
          <div><h3>Potentiel</h3><p>{an.potentiel_valorisation}</p></div>
          {an.infos_manquantes.length > 0 && <div><h3>À demander au vendeur</h3><ul>{an.infos_manquantes.map((s) => <li key={s}>{s}</li>)}</ul></div>}
          <p className="muted small">Analyse {f.analyse!.modele} · {f.analyse!.prompt_version} · {Number(f.analyse!.cout_eur).toFixed(3).replace(".", ",")} € <button className="ghost" onClick={reanalyser} disabled={busy}>Refaire</button></p>
        </section>
      )}

      {calc && est && f.estimation && (
        <>
          <section className="card stack">
            <p className={`badge ${f.estimation.confiance}`}>{CONF[f.estimation.confiance]}</p>
            <div className="kpis">
              <div><span className="muted">Prudent (P25)</span><strong>{eur(calc.marche.p25)}</strong></div>
              <div className="main"><span className="muted">Médiane</span><strong>{eur(calc.marche.mediane)}</strong></div>
              <div><span className="muted">Haut (P75)</span><strong>{eur(calc.marche.p75)}</strong></div>
            </div>
            <p className="muted small">
              {calc.recalc ? `Recalculé sur ${calc.recalc.nb_ventes} des ${est.ventes.length} ventes affichées (${exclus.length} exclue${exclus.length > 1 ? "s" : ""}) — approximation : seules les 40 plus proches sont connues.`
                : `${est.nb_ventes} ventes · ${est.rayon_m ? `rayon ${est.rayon_m} m` : "toute la commune"} · ${est.mois} mois`} · DVF jusqu'au {new Date(est.date_reference_dvf).toLocaleDateString("fr-FR")}.
              {" "}DVF ignore l'état, l'étage et la vue ; les prix ne sont pas réactualisés.
            </p>
          </section>

          <section className="card stack">
            <h2>Marge</h2>
            <div className="row3">
              <label>Prix d'achat négocié (€)<input inputMode="numeric" value={prixAchat} onChange={(e) => setPrixAchat(e.target.value)} /></label>
              <label>Travaux
                <select value={modele} onChange={(e) => {
                  const m = e.target.value as ModeleTravaux | "personnalise"; setModele(m);
                  if (m !== "personnalise") setTravaux(String(forfaitTravaux(m, f.parametres)));
                  setDuree(String(dureeModele(m, f.parametres)));
                }}>
                  {MODELES_TRAVAUX.map((m) => {
                    const c = coefRevente(m.id, f.parametres);
                    return <option key={m.id} value={m.id}>{m.label} · {forfaitTravaux(m.id, f.parametres)} €/m²{c !== 1 ? ` · revente × ${String(c).replace(".", ",")}` : ""} · {dureeModele(m.id, f.parametres)} mois</option>;
                  })}
                  <option value="personnalise">Personnalisé</option>
                </select>
              </label>
              {modele === "personnalise" && <label>Travaux (€/m²)<input inputMode="numeric" value={travaux} onChange={(e) => setTravaux(e.target.value)} /></label>}
              <label>Durée (mois)<input inputMode="numeric" value={duree} onChange={(e) => setDuree(e.target.value)} /></label>
            </div>
            {calc.coef !== 1 && <p className="warn">Revente = prix marché DVF × {String(calc.coef).replace(".", ",")} ({calc.coef < 1 ? "vente en l'état, décote" : "finition haut de gamme, surcote"}).</p>}
            <div className="table">
              <table>
                <thead><tr><th></th>{(["p25", "mediane", "p75"] as Hypothese[]).map((h) => <th key={h}>{h === "p25" ? "P25" : h === "p75" ? "P75" : "Médiane"}</th>)}</tr></thead>
                <tbody>
                  {LIGNES.map(([k, l]) => (
                    <tr key={k} className={k === "marge_brute" ? "total" : ""}><td>{l}</td>{(["p25", "mediane", "p75"] as Hypothese[]).map((h) => <td key={h}>{eur(calc.marges[h][k] as number)}</td>)}</tr>
                  ))}
                  <tr className="total"><td>Ratio de marge</td>{(["p25", "mediane", "p75"] as Hypothese[]).map((h) => <td key={h} className={calc.marges[h].ratio_marge >= f.parametres.seuil_vert ? "ok" : calc.marges[h].ratio_marge >= f.parametres.seuil_jaune ? "moy" : "ko"}>{pct(calc.marges[h].ratio_marge)}</td>)}</tr>
                </tbody>
              </table>
            </div>
            <p className="muted small">Taux (à confirmer, modifiables dans les paramètres) : acquisition {pct(f.parametres.taux_frais_acquisition)}, portage {pct(f.parametres.taux_portage_mensuel)}/mois, revente {pct(f.parametres.taux_frais_revente)}.</p>
            <button onClick={() => sauver()} disabled={busy}>Enregistrer les hypothèses</button>
          </section>

          {a.lat && a.lon && <Carte lat={a.lat} lon={a.lon} rayon={est.rayon_m} ventes={est.ventes.filter((v) => !exclus.includes(v.id_mutation))} p25={est.prix_m2.p25} p75={est.prix_m2.p75} />}
          <section className="card table">
            <table>
              <thead><tr><th>Excl.</th><th>Date</th><th>Adresse</th><th>m²</th><th>Prix</th><th>€/m²</th><th>Dist.</th></tr></thead>
              <tbody>
                {est.ventes.map((v) => (
                  <tr key={v.id_mutation} className={exclus.includes(v.id_mutation) ? "barre" : ""}>
                    <td><input type="checkbox" aria-label="Exclure ce comparable" checked={exclus.includes(v.id_mutation)} onChange={(e) => setExclus(e.target.checked ? [...exclus, v.id_mutation] : exclus.filter((x) => x !== v.id_mutation))} /></td>
                    <td>{new Date(v.date_mutation).toLocaleDateString("fr-FR", { month: "2-digit", year: "2-digit" })}</td>
                    <td>{v.adresse}</td><td>{v.surface_bati}</td><td>{eur(v.valeur_fonciere)}</td><td><strong>{eur(v.prix_m2)}</strong></td><td>{v.dist} m</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      <section className="card stack">
        <h2>Suivi</h2>
        <label>Statut
          <select value={statut} onChange={(e) => { setStatut(e.target.value); sauver({ statut: e.target.value }); }}>{STATUTS.map((s) => <option key={s}>{s}</option>)}</select>
        </label>
        <label>Notes<textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => notes !== (f.deal?.notes ?? "") && sauver({ notes })} /></label>
        {f.prix_historique.length > 0 && (
          <div><h3>Historique des prix</h3><ul>{f.prix_historique.map((p) => <li key={p.vu_le}>{new Date(p.vu_le).toLocaleDateString("fr-FR")} : {eur(Number(p.prix))}</li>)}</ul></div>
        )}
        {msg && <p className="muted small">{msg}</p>}
      </section>

      {a.description && <details className="card"><summary>Texte de l'annonce</summary><p className="pre">{a.description}</p></details>}
    </main>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AuthGate><FicheDeal id={id} /></AuthGate>;
}
