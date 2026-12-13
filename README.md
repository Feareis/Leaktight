# Leaktight

Scanner de sécurité pour les apps codées avec l'IA (Lovable, Bolt, Cursor, Claude…). Il cherche les erreurs qui font fuiter des données et les explique en français, avec le correctif.

> Ne scanne que des apps qui t'appartiennent ou que tu as l'autorisation de tester.

## Utilisation

Node 24 ou plus (le TypeScript est exécuté directement par Node).

```sh
pnpm install
pnpm scan https://ton-app.com
```

Code de sortie : `2` si une faille critique ou élevée est trouvée (utilisable en CI), `1` si le scan est incomplet, `0` sinon.

## Ce qui est vérifié

| Vérification                      | Comment                                                                                                                                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secrets dans le JavaScript public | Clés Stripe, OpenAI, Anthropic, AWS, GitHub, SendGrid, `service_role` / `sb_secret_` Supabase, clés privées. Les clés publiques par conception (anon Supabase, Firebase, `pk_` Stripe) ne sont pas signalées. |
| Tables Supabase lisibles          | Requête `HEAD` avec comptage : on sait combien de lignes sont lisibles sans en télécharger une seule.                                                                                                         |
| Fichiers exposés                  | `/.env`, `/.git/config`, source maps. Le contenu est vérifié, pas seulement le statut HTTP : les SPA répondent 200 partout.                                                                                   |
| En-têtes de sécurité              | HSTS, CSP, X-Content-Type-Options, protection contre l'intégration en iframe.                                                                                                                                 |

## Limites connues

- Une table lisible mais vide n'est pas signalée : distinguer « RLS bloque » de « table vide » demanderait d'écrire dans la base.
- Les tables ne sont trouvées que via les appels `.from("…")` du JavaScript chargé (60 scripts au maximum).
- Le CLI accepte n'importe quelle URL, y compris locale : il tourne sur ta machine. La version web, elle, n'accepte que des sites publics en https (`worker/target.ts`).

## Version web (en cours)

Conçue pour tenir dans l'offre gratuite de Cloudflare (Workers, D1, Queues) : voir [docs/PLAN.md](docs/PLAN.md).

- Connexion avec GitHub (Better Auth). Un compte ne teste que les sites dont il a prouvé la propriété : balise meta, fichier `/.well-known/leaktight.txt` ou enregistrement DNS TXT.
- 10 tests par compte et 200 au total sur 24 heures. Les rapports ne sont visibles que par leur auteur et sont effacés après 30 jours.

Pour l'essayer en local :

1. Crée une OAuth app GitHub (github.com/settings/developers) avec l'URL de callback `http://127.0.0.1:8787/api/auth/callback/github`.
2. Copie `.dev.vars.example` en `.dev.vars` et remplis-le.
3. Lance :

```sh
pnpm db:local   # crée ou met à jour la base D1 locale
pnpm dev        # http://127.0.0.1:8787
```

## Développement

```sh
pnpm check   # tsc + Biome (zéro warning) + tests
```
