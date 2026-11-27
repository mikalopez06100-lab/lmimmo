// Edge function LM-IMMO « deal » : ajout d'annonce, analyse LLM, estimation DVF, marge, fiche.
// Accès : utilisateur connecté ET présent dans lm_immo.utilisateurs.
// Secrets attendus (Supabase > Edge Functions > Secrets) : ANTHROPIC_API_KEY.
// Optionnels : LM_IMMO_MODELE_ANALYSE (défaut claude-sonnet-5-5), LM_IMMO_TAUX_USD_EUR (défaut 0.92).
import postgres from "npm:postgres@3.4.5";
import { createClient } from "npm:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@0";
import { z } from "npm:zod@3.25.76";
import { PROMPT_ANALYSE, PROMPT_VERSION } from "./prompt.ts";
import {
  calculerScore, classer, hashAnnonce, margesTroisHypotheses, normaliserUrl, plafonnerConfiance, travauxRetenus, appliquerCoef,
  type Confiance, type Parametres, type Precision,
} from "./marge.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 3, prepare: false });
const MODELE = Deno.env.get("LM_IMMO_MODELE_ANALYSE") ?? "claude-sonnet-5-5";
const USD_EUR = Number(Deno.env.get("LM_IMMO_TAUX_USD_EUR") ?? "0.92");
// $ par million de tokens (entrée, sortie)
const PRIX: Record<string, [number, number]> = {
  "claude-sonnet-5-5": [2, 10], "claude-sonnet-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5], "claude-opus-5-5": [4, 20],
};

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
class HttpErr extends Error { constructor(public status: number, msg: string) { super(msg); } }

// ---------- Schéma de sortie LLM ----------
const nNum = { anyOf: [{ type: "number" }, { type: "null" }] };
const nStr = { anyOf: [{ type: "string" }, { type: "null" }] };
const JSON_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["extraction", "score_motivation_vendeur", "signaux", "etat_estime", "travaux_m2_bas", "travaux_m2_haut", "red_flags", "potentiel_valorisation", "resume", "infos_manquantes"],
  properties: {
    extraction: {
      type: "object", additionalProperties: false,
      required: ["titre", "prix", "surface", "nb_pieces", "type_local", "commune", "code_postal", "quartier", "adresse"],
      properties: {
        titre: nStr, prix: nNum, surface: nNum, nb_pieces: nNum,
        type_local: { anyOf: [{ type: "string", enum: ["Appartement", "Maison"] }, { type: "null" }] },
        commune: nStr, code_postal: nStr, quartier: nStr, adresse: nStr,
      },
    },
    score_motivation_vendeur: { type: "number" },
    signaux: { type: "array", items: { type: "string" } },
    etat_estime: { type: "string", enum: ["a_renover_lourd", "a_rafraichir", "bon_etat", "inconnu"] },
    travaux_m2_bas: { type: "number" },
    travaux_m2_haut: { type: "number" },
    red_flags: { type: "array", items: { type: "string" } },
    potentiel_valorisation: { type: "string" },
    resume: { type: "string" },
    infos_manquantes: { type: "array", items: { type: "string" } },
  },
};
const Analyse = z.object({
  extraction: z.object({
    titre: z.string().nullable(), prix: z.number().positive().nullable(), surface: z.number().positive().nullable(),
    nb_pieces: z.number().int().nonnegative().nullable(), type_local: z.enum(["Appartement", "Maison"]).nullable(),
    commune: z.string().nullable(), code_postal: z.string().nullable(), quartier: z.string().nullable(), adresse: z.string().nullable(),
  }),
  score_motivation_vendeur: z.number().min(0).max(10),
  signaux: z.array(z.string()),
  etat_estime: z.enum(["a_renover_lourd", "a_rafraichir", "bon_etat", "inconnu"]),
  travaux_m2_bas: z.number().min(0).max(5000),
  travaux_m2_haut: z.number().min(0).max(5000),
  red_flags: z.array(z.string()),
  potentiel_valorisation: z.string(),
  resume: z.string().refine((s) => s.trim().split(/\s+/).length <= 30, "résumé > 30 mots"),
  infos_manquantes: z.array(z.string()),
}).refine((a) => a.travaux_m2_haut >= a.travaux_m2_bas, "travaux_m2_haut < travaux_m2_bas");
type Analyse = z.infer<typeof Analyse>;

async function analyserLLM(texte: string, contexte: string) {
  const client = new Anthropic(); // ANTHROPIC_API_KEY
  let dernierProbleme = "";
  let tokens_in = 0, tokens_out = 0, cout_usd = 0, modele = MODELE;
  for (let essai = 1; essai <= 2; essai++) {
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: `${contexte}\n\n<annonce>\n${texte}\n</annonce>` }];
    if (dernierProbleme) messages.push({ role: "user", content: `Ta réponse précédente était invalide (${dernierProbleme}). Corrige et renvoie le JSON complet.` });
    const r = await client.beta.messages.create({
      model: MODELE, max_tokens: 4000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: { type: "json_schema", schema: JSON_SCHEMA } },
      system: PROMPT_ANALYSE,
      messages,
    } as any);
    modele = r.model;
    tokens_in += r.usage.input_tokens; tokens_out += r.usage.output_tokens;
    const [pi, po] = PRIX[r.model] ?? PRIX[MODELE] ?? [2, 10];
    cout_usd += (r.usage.input_tokens * pi + r.usage.output_tokens * po) / 1e6;
    if (r.stop_reason === "refusal") { dernierProbleme = "refus du modèle"; continue; }
    const txt = r.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
    try {
      const res = Analyse.safeParse(JSON.parse(txt));
      if (res.success) return { ok: true as const, analyse: res.data, modele, tokens_in, tokens_out, cout_eur: cout_usd * USD_EUR };
      dernierProbleme = res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    } catch { dernierProbleme = r.stop_reason === "max_tokens" ? "réponse tronquée" : "JSON illisible"; }
  }
  return { ok: false as const, erreur: dernierProbleme, modele, tokens_in, tokens_out, cout_eur: cout_usd * USD_EUR };
}

// ---------- Géocodage BAN ----------
const PRECISION_BAN: Record<string, Precision> = { housenumber: "adresse", street: "rue", locality: "quartier", municipality: "commune" };
async function geocoder(q: string, citycode?: string | null) {
  const u = new URL("https://api-adresse.data.gouv.fr/search/");
  u.searchParams.set("q", q); u.searchParams.set("limit", "1");
  if (citycode) u.searchParams.set("citycode", citycode);
  else { u.searchParams.set("lat", "43.70"); u.searchParams.set("lon", "7.25"); }
  const r = await fetch(u); if (!r.ok) return null;
  const f = (await r.json()).features?.[0];
  if (!f || !String(f.properties.citycode).startsWith("06") || f.properties.score < 0.4) return null;
  return { lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], citycode: f.properties.citycode as string,
    commune: f.properties.city as string, code_postal: f.properties.postcode as string, precision: PRECISION_BAN[f.properties.type] ?? "commune" };
}

async function parametres(): Promise<Parametres & Record<string, any>> {
  const [p] = await sql`select valeurs from lm_immo.parametres where id = 1`;
  return p.valeurs;
}

// ---------- Pipeline : estimation + marge + classement d'une annonce analysée ----------
async function evaluer(annonceId: string) {
  const p = await parametres();
  const [a] = await sql`select * from lm_immo.annonces where id = ${annonceId}`;
  const [an] = await sql`select resultat from lm_immo.analyses where annonce_id = ${annonceId} and resultat ? 'etat_estime' order by created_at desc limit 1`;
  const [d] = await sql`select hypotheses from lm_immo.deals where annonce_id = ${annonceId}`;
  if (!a || !an) return null;
  if (!a.lat || !a.surface || !a.type_local || !a.prix) return { manque: "localisation, surface, type ou prix inconnu" };

  let [est] = await sql`select * from lm_immo.estimations where annonce_id = ${annonceId} order by created_at desc limit 1`;
  if (!est || Number(est.resultat.surface) !== Number(a.surface) || est.resultat.type_local !== a.type_local) {
    const tol = p.comparables?.tolerance_surface ?? 0.25, min = p.comparables?.min_ventes ?? 5;
    const [r] = await sql`select lm_immo.get_comparables(${a.lat}, ${a.lon}, ${a.type_local}, ${a.surface}, ${a.code_commune ?? null}, ${tol}, ${min}) as res`;
    const res = r.res;
    const confiance = plafonnerConfiance(res.confiance as Confiance, a.precision_localisation);
    [est] = await sql`insert into lm_immo.estimations (annonce_id, resultat, p25, mediane, p75, confiance)
      values (${annonceId}, ${sql.json(res)}, ${res.prix_revente.p25}, ${res.prix_revente.mediane}, ${res.prix_revente.p75}, ${confiance}) returning *`;
  }
  const h = d?.hypotheses ?? {};
  const analyse = an.resultat as Analyse;
  const tr = travauxRetenus(h, analyse.etat_estime, p);
  const base = {
    prix_achat: Number(h.prix_achat ?? a.prix), surface: Number(a.surface),
    travaux_m2: tr.travaux_m2, duree_mois: Number(h.duree_mois ?? p.duree_mois),
  };
  const marche = h.revente_recalculee ?? { p25: Number(est.p25), mediane: Number(est.mediane), p75: Number(est.p75) };
  const revente = appliquerCoef(marche, tr.coef_revente);
  const marges = margesTroisHypotheses(base, revente, p);
  const [hist] = await sql`select count(*) filter (where prix > ${a.prix})::int as plus_cher from lm_immo.prix_historique where annonce_id = ${annonceId}`;
  const age_jours = (Date.now() - new Date(a.first_seen_at).getTime()) / 86400000;
  const score = calculerScore({ ratio_p25: marges.p25.ratio_marge, motivation: analyse.score_motivation_vendeur,
    baisse_prix: hist.plus_cher > 0, age_jours, nb_red_flags: analyse.red_flags.length }, p);
  const cl = classer(marges.p25.ratio_marge, score.total, est.confiance as Confiance, p);
  await sql`update lm_immo.annonces set score = ${score.total}, couleur = ${cl.couleur}, statut_pipeline = 'analyse' where id = ${annonceId}`;
  return { base, modele_travaux: tr.modele, coef_revente: tr.coef_revente, marges, score, classement: cl };
}

// ---------- Actions ----------
async function ajouter(b: any) {
  const texte = String(b.texte ?? "").trim();
  if (texte.length < 40) throw new HttpErr(400, "texte de l'annonce trop court");
  if (texte.length > 30000) throw new HttpErr(400, "texte trop long (30 000 caractères max)");
  const url = normaliserUrl(b.url);
  const source = url ? (url.match(/leboncoin|seloger|pap\.fr|bienici/)?.[0]?.replace(".fr", "") ?? "web") : "hors_marche";

  // Dédoublonnage par URL avant tout appel LLM
  if (url) {
    const [ex] = await sql`select id, prix from lm_immo.annonces where url = ${url} limit 1`;
    if (ex) {
      await sql`update lm_immo.annonces set last_seen_at = now() where id = ${ex.id}`;
      return { id: ex.id, deja_connu: true };
    }
  }

  const adr = b.adresse && typeof b.adresse === "object" ? b.adresse : null; // adresse BAN choisie dans l'UI
  const contexte = adr ? `Adresse connue (fournie par l'utilisateur) : ${adr.label}` : "Adresse exacte non fournie.";
  const llm = await analyserLLM(texte, contexte);
  const ext = llm.ok ? llm.analyse.extraction : null;

  // Champs saisis à la main > extraction LLM
  const prix = num(b.prix) ?? ext?.prix ?? null;
  const surface = num(b.surface) ?? ext?.surface ?? null;
  const type_local = b.type_local === "Maison" || b.type_local === "Appartement" ? b.type_local : ext?.type_local ?? null;

  let loc: any = null;
  if (adr && typeof adr.lat === "number") loc = { lat: adr.lat, lon: adr.lon, citycode: adr.citycode, commune: adr.city ?? null, code_postal: adr.postcode ?? null, precision: PRECISION_BAN[adr.type] ?? "commune" };
  else if (ext) {
    const q = [ext.adresse, ext.quartier, ext.code_postal, ext.commune].filter(Boolean).join(" ");
    if (q) loc = await geocoder(q);
    if (loc && !ext.adresse && loc.precision !== "commune") loc.precision = "quartier"; // rue/numéro devinés par la BAN : on ne s'y fie pas
  }
  const commune = loc?.commune ?? ext?.commune ?? null;
  const hash = hashAnnonce({ type_local, surface, prix, commune }) ?? `sans-hash-${crypto.randomUUID()}`;

  // Dédoublonnage par hash : même bien (type + surface + commune) au même prix
  const [ex] = await sql`select id from lm_immo.annonces where hash = ${hash}`;
  if (ex) {
    await sql`update lm_immo.annonces set last_seen_at = now(), url = coalesce(url, ${url}) where id = ${ex.id}`;
    return { id: ex.id, deja_connu: true };
  }
  // Même bien à un autre prix (même type, surface ±1 m², commune) : signal de baisse/hausse
  let precedent: any = null;
  if (type_local && surface && commune && prix) {
    [precedent] = await sql`select id, prix from lm_immo.annonces where type_local = ${type_local} and abs(surface - ${surface}) <= 1
      and lower(commune) = lower(${commune}) and prix <> ${prix} order by last_seen_at desc limit 1`;
  }
  if (precedent) {
    await sql`update lm_immo.annonces set prix = ${prix}, hash = ${hash}, last_seen_at = now(), url = coalesce(${url}, url),
      description = ${texte}, couleur = null, score = null where id = ${precedent.id}`;
    await sql`insert into lm_immo.prix_historique (annonce_id, prix) values (${precedent.id}, ${prix})`;
    await enregistrerAnalyse(precedent.id, llm);
    await evaluer(precedent.id).catch(() => null);
    return { id: precedent.id, deja_connu: true, changement_prix: { avant: Number(precedent.prix), apres: prix } };
  }

  const [a] = await sql`insert into lm_immo.annonces ${sql({
    source, url, hash, titre: ext?.titre ?? null, prix, surface, nb_pieces: ext?.nb_pieces ?? null, type_local,
    code_postal: loc?.code_postal ?? ext?.code_postal ?? null, commune, quartier: ext?.quartier ?? null,
    adresse: adr?.label ?? ext?.adresse ?? null, description: texte, lat: loc?.lat ?? null, lon: loc?.lon ?? null,
    precision_localisation: loc?.precision ?? null, code_commune: loc?.citycode ?? null, statut_pipeline: "a_analyser",
  })} returning id`;
  if (prix) await sql`insert into lm_immo.prix_historique (annonce_id, prix) values (${a.id}, ${prix})`;
  await sql`insert into lm_immo.deals (annonce_id) values (${a.id}) on conflict do nothing`;
  await enregistrerAnalyse(a.id, llm);
  const ev = llm.ok ? await evaluer(a.id) : null;
  return { id: a.id, deja_connu: false, evaluation: ev };
}

async function enregistrerAnalyse(id: string, llm: Awaited<ReturnType<typeof analyserLLM>>) {
  await sql`insert into lm_immo.analyses (annonce_id, modele, prompt_version, resultat, tokens_in, tokens_out, cout_eur)
    values (${id}, ${llm.modele}, ${PROMPT_VERSION}, ${sql.json(llm.ok ? llm.analyse : { erreur: llm.erreur })}, ${llm.tokens_in}, ${llm.tokens_out}, ${Math.round(llm.cout_eur * 10000) / 10000})`;
  await sql`update lm_immo.annonces set statut_pipeline = ${llm.ok ? "analyse" : "analyse_echouee"} where id = ${id}`;
}

async function fiche(id: string) {
  const [a] = await sql`select id, source, url, titre, prix, surface, nb_pieces, type_local, code_postal, commune, quartier, adresse,
    description, lat, lon, precision_localisation, statut_pipeline, couleur, score, first_seen_at, last_seen_at from lm_immo.annonces where id = ${id}`;
  if (!a) throw new HttpErr(404, "bien introuvable");
  const [an] = await sql`select modele, prompt_version, resultat, cout_eur, created_at from lm_immo.analyses where annonce_id = ${id} order by created_at desc limit 1`;
  const [est] = await sql`select resultat, confiance, created_at from lm_immo.estimations where annonce_id = ${id} order by created_at desc limit 1`;
  const [d] = await sql`select statut, hypotheses, notes, updated_at from lm_immo.deals where annonce_id = ${id}`;
  const prix = await sql`select prix, vu_le from lm_immo.prix_historique where annonce_id = ${id} order by vu_le`;
  return { annonce: a, analyse: an ?? null, estimation: est ?? null, deal: d ?? null, prix_historique: prix, parametres: await parametres() };
}

async function liste() {
  const rows = await sql`select a.id, a.titre, a.prix, a.surface, a.type_local, a.commune, a.source, a.couleur, a.score, a.statut_pipeline,
    a.first_seen_at, d.statut from lm_immo.annonces a left join lm_immo.deals d on d.annonce_id = a.id
    order by a.score desc nulls last, a.first_seen_at desc limit 300`;
  return { biens: rows };
}

const STATUTS = ["nouveau", "contacte", "visite", "offre", "abandonne", "achete"];
async function majDeal(id: string, b: any) {
  const h = b.hypotheses && typeof b.hypotheses === "object" ? b.hypotheses : null;
  const propre = h && {
    prix_achat: num(h.prix_achat), travaux_m2: h.travaux_m2 === 0 ? 0 : num(h.travaux_m2), duree_mois: num(h.duree_mois),
    modele_travaux: ["revente_etat", "rafraichissement", "renovation_complete", "haut_de_gamme"].includes(h.modele_travaux) ? h.modele_travaux : null,
    exclus: Array.isArray(h.exclus) ? h.exclus.filter((x: unknown) => typeof x === "string").slice(0, 200) : [],
    revente_recalculee: h.revente_recalculee && ["p25", "mediane", "p75"].every((k) => num(h.revente_recalculee[k]))
      ? { p25: num(h.revente_recalculee.p25), mediane: num(h.revente_recalculee.mediane), p75: num(h.revente_recalculee.p75) } : null,
  };
  if (b.statut !== undefined && !STATUTS.includes(b.statut)) throw new HttpErr(400, "statut invalide");
  await sql`insert into lm_immo.deals (annonce_id, statut, hypotheses, notes) values (${id}, ${b.statut ?? "nouveau"}, ${sql.json(propre ?? {})}, ${b.notes ?? null})
    on conflict (annonce_id) do update set
      statut = coalesce(${b.statut ?? null}, lm_immo.deals.statut),
      hypotheses = case when ${propre !== null} then excluded.hypotheses else lm_immo.deals.hypotheses end,
      notes = case when ${typeof b.notes === "string"} then excluded.notes else lm_immo.deals.notes end,
      updated_at = now()`;
  const ev = propre ? await evaluer(id) : null;
  return { ok: true, evaluation: ev };
}

async function reanalyser(id: string) {
  const [a] = await sql`select description, adresse from lm_immo.annonces where id = ${id}`;
  if (!a?.description) throw new HttpErr(404, "bien introuvable");
  const llm = await analyserLLM(a.description, a.adresse ? `Adresse connue : ${a.adresse}` : "Adresse exacte non fournie.");
  await enregistrerAnalyse(id, llm);
  return { ok: llm.ok, evaluation: llm.ok ? await evaluer(id) : null, erreur: llm.ok ? null : llm.erreur };
}

function num(x: unknown): number | null {
  const n = typeof x === "string" ? Number(x.replace(/\s/g, "").replace(",", ".")) : Number(x);
  return x !== null && x !== undefined && x !== "" && Number.isFinite(n) && n > 0 ? n : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!);
    const { data: { user } } = await sb.auth.getUser(jwt);
    if (!user) return json({ error: "non connecte" }, 401);
    const [m] = await sql`select 1 from lm_immo.utilisateurs where user_id = ${user.id}`;
    if (!m) return json({ error: "acces refuse" }, 403);

    const b = await req.json().catch(() => ({}));
    const id = typeof b.id === "string" && /^[0-9a-f-]{36}$/.test(b.id) ? b.id : null;
    switch (b.action) {
      case "ajouter": return json(await ajouter(b));
      case "liste": return json(await liste());
      case "fiche": if (!id) break; return json(await fiche(id));
      case "maj_deal": if (!id) break; return json(await majDeal(id, b));
      case "reanalyser": if (!id) break; return json(await reanalyser(id));
      case "cout_llm": { const [c] = await sql`select coalesce(sum(cout_eur),0)::float as total, count(*)::int as n from lm_immo.analyses`; return json(c); }
    }
    return json({ error: "action ou id invalide" }, 400);
  } catch (e) {
    if (e instanceof HttpErr) return json({ error: e.message }, e.status);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "clé ANTHROPIC_API_KEY absente ou invalide (secrets de l'edge function)" }, 500);
    console.error(e);
    return json({ error: "erreur serveur : " + (e as Error).message }, 500);
  }
});
