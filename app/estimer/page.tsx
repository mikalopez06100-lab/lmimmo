"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import AuthGate from "@/components/AuthGate";
import { chercherAdresse, type Adresse } from "@/lib/ban";
import { estimer, supabase, type Estimation } from "@/lib/supabase";

const Carte = dynamic(() => import("@/components/CarteComparables"), { ssr: false });
const eur = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
const CONF: Record<string, string> = { elevee: "Confiance élevée", moyenne: "Confiance moyenne", faible: "Confiance faible — vérification manuelle" };

function Estimer() {
  const [q, setQ] = useState(""); const [sugg, setSugg] = useState<Adresse[]>([]);
  const [adr, setAdr] = useState<Adresse | null>(null);
  const [type, setType] = useState("Appartement"); const [surface, setSurface] = useState("");
  const [res, setRes] = useState<Estimation | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (adr && q === adr.label) return;
    if (t.current) clearTimeout(t.current);
    t.current = setTimeout(() => chercherAdresse(q).then(setSugg).catch(() => setSugg([])), 250);
  }, [q, adr]);

  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setRes(null);
    if (!adr) return setErr("Choisis une adresse dans la liste.");
    const s = Number(surface.replace(",", "."));
    if (!(s >= 9)) return setErr("Surface invalide.");
    setBusy(true);
    try { setRes(await estimer({ lat: adr.lat, lon: adr.lon, type, surface: s, code_commune: adr.citycode })); }
    catch (x: any) { setErr(x.message); }
    finally { setBusy(false); }
  }

  const precise = adr && (adr.type === "housenumber");
  return (
    <main className="wrap">
      <header className="top">
        <h1>Estimer <span className="muted">· DVF 06</span></h1>
        <button className="ghost" onClick={() => supabase.auth.signOut()}>Déconnexion</button>
      </header>

      <form onSubmit={go} className="card stack">
        <label className="rel">Adresse
          <input value={q} onChange={(e) => { setQ(e.target.value); setAdr(null); }} placeholder="65 bd Gambetta, Nice" autoComplete="off" />
          {sugg.length > 0 && !adr && (
            <ul className="sugg">
              {sugg.map((s) => <li key={s.label} onClick={() => { setAdr(s); setQ(s.label); setSugg([]); }}>{s.label}</li>)}
            </ul>
          )}
        </label>
        <div className="row">
          <label>Type
            <select value={type} onChange={(e) => setType(e.target.value)}><option>Appartement</option><option>Maison</option></select>
          </label>
          <label>Surface (m²)<input inputMode="decimal" value={surface} onChange={(e) => setSurface(e.target.value)} placeholder="45" /></label>
        </div>
        {adr && !precise && <p className="warn">Adresse non précise (rue ou commune) : l'estimation sera moins fiable.</p>}
        {err && <p className="err">{err}</p>}
        <button disabled={busy}>{busy ? "Calcul…" : "Estimer"}</button>
      </form>

      {res && adr && (
        <section className="stack">
          <div className="card">
            <p className={`badge ${res.confiance}`}>{CONF[res.confiance]}</p>
            <div className="kpis">
              <div><span className="muted">Prudent (P25)</span><strong>{eur(res.prix_revente.p25)} €</strong><small>{eur(res.prix_m2.p25)} €/m²</small></div>
              <div className="main"><span className="muted">Médiane</span><strong>{eur(res.prix_revente.mediane)} €</strong><small>{eur(res.prix_m2.mediane)} €/m²</small></div>
              <div><span className="muted">Haut (P75)</span><strong>{eur(res.prix_revente.p75)} €</strong><small>{eur(res.prix_m2.p75)} €/m²</small></div>
            </div>
            <p className="muted small">
              {res.nb_ventes} ventes · {res.rayon_m ? `rayon ${res.rayon_m} m` : "toute la commune"} · {res.mois} derniers mois DVF
              (jusqu'au {new Date(res.date_reference_dvf).toLocaleDateString("fr-FR")}) · surface ±25 %
              {res.niveau_elargissement > 1 && ` · recherche élargie (niveau ${res.niveau_elargissement}/5)`}
            </p>
            <p className="muted small">DVF ignore l'état, l'étage, la vue : un bien atypique (vue mer, prestige, neuf) sort de cette fourchette.</p>
          </div>
          <Carte lat={adr.lat} lon={adr.lon} rayon={res.rayon_m} ventes={res.ventes} p25={res.prix_m2.p25} p75={res.prix_m2.p75} />
          <p className="muted small legend"><i style={{ background: "#2563eb" }} /> sous P25 <i style={{ background: "#16a34a" }} /> P25–P75 <i style={{ background: "#dc2626" }} /> au-dessus de P75</p>
          <div className="card table">
            <table>
              <thead><tr><th>Date</th><th>Adresse</th><th>m²</th><th>Prix</th><th>€/m²</th><th>Dist.</th></tr></thead>
              <tbody>
                {res.ventes.map((v) => (
                  <tr key={v.id_mutation}>
                    <td>{new Date(v.date_mutation).toLocaleDateString("fr-FR", { month: "2-digit", year: "2-digit" })}</td>
                    <td>{v.adresse}</td><td>{v.surface_bati}</td><td>{eur(v.valeur_fonciere)}</td><td><strong>{eur(v.prix_m2)}</strong></td><td>{v.dist} m</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}

export default function Page() { return <AuthGate><Estimer /></AuthGate>; }
