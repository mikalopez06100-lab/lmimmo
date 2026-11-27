alter table lm_immo.annonces add column if not exists code_commune text;
create index if not exists annonces_url_idx on lm_immo.annonces (url);
create index if not exists annonces_score_idx on lm_immo.annonces (score desc nulls last);
create index if not exists analyses_annonce_idx on lm_immo.analyses (annonce_id, created_at desc);
create index if not exists estimations_annonce_idx on lm_immo.estimations (annonce_id, created_at desc);
create index if not exists prix_historique_annonce_idx on lm_immo.prix_historique (annonce_id);
