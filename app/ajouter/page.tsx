"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import AuthGate from "@/components/AuthGate";
import Nav from "@/components/Nav";
import ChampAdresse from "@/components/ChampAdresse";
import type { Adresse } from "@/lib/ban";
import { api } from "@/lib/api";

function Ajouter() {
  const router = useRouter();
  const [url, setUrl] = useState(""); const [texte, setTexte] = useState(""); const [adr, setAdr] = useState<Adresse | null>(null);
  const [prix, setPrix] = useState(""); const [surface, setSurface] = useState(""); const [type, setType] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [info, setInfo] = useState<string | null>(null);

  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setInfo(null);
    if (texte.trim().length < 40) return setErr("Colle le texte complet de l'annonce.");
    setBusy(true);
    try {
      const r = await api.ajouter({ url: url || undefined, texte, adresse: adr ?? undefined, prix: prix || undefined, surface: surface || undefined, type_local: type || undefined });
      if (r.changement_prix) setInfo(`Bien déjà connu : prix passé de ${r.changement_prix.avant.toLocaleString("fr-FR")} € à ${r.changement_prix.apres.toLocaleString("fr-FR")} €.`);
      router.push(`/bien/${r.id}${r.deja_connu && !r.changement_prix ? "?deja=1" : ""}`);
    } catch (x: any) { setErr(x.message); setBusy(false); }
  }

  return (
    <main className="wrap">
      <Nav />
      <h1>Ajouter une annonce</h1>
      <form onSubmit={go} className="card stack">
        <label>URL de l'annonce <span className="muted">(vide pour du hors marché)</span>
          <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.leboncoin.fr/ad/…" />
        </label>
        <label>Texte complet de l'annonce
          <textarea value={texte} onChange={(e) => setTexte(e.target.value)} rows={10} placeholder="Titre, prix, surface, description…" />
        </label>
        <ChampAdresse value={adr} onChange={setAdr} label="Adresse si connue (sinon déduite du texte)" />
        <details>
          <summary className="muted small">Corriger prix / surface / type (sinon lus dans le texte)</summary>
          <div className="row3">
            <label>Prix (€)<input inputMode="numeric" value={prix} onChange={(e) => setPrix(e.target.value)} /></label>
            <label>Surface (m²)<input inputMode="decimal" value={surface} onChange={(e) => setSurface(e.target.value)} /></label>
            <label>Type<select value={type} onChange={(e) => setType(e.target.value)}><option value="">Auto</option><option>Appartement</option><option>Maison</option></select></label>
          </div>
        </details>
        {err && <p className="err">{err}</p>}
        {info && <p className="warn">{info}</p>}
        <button disabled={busy}>{busy ? "Analyse en cours (≈ 15–30 s)…" : "Analyser"}</button>
      </form>
    </main>
  );
}

export default function Page() { return <AuthGate><Ajouter /></AuthGate>; }
