# Leaktight

**Ton app fuit-elle ?** Leaktight teste les apps web construites avec l'IA (Lovable, Bolt, Cursor, Claude Code…) et trouve les erreurs qui exposent des données : clés secrètes dans le code public, tables Supabase lisibles par tout le monde, fichiers publiés par erreur. Chaque problème est expliqué en français, avec son correctif.

**Essayer Leaktight : https://leaktight.leaktight.workers.dev**

## Comment ça marche

1. Connecte-toi avec GitHub.
2. Ajoute l'adresse de ton app dans « Mes sites ».
3. Prouve qu'elle t'appartient, au choix : une balise meta dans la page d'accueil, un fichier `/.well-known/leaktight.txt` ou un enregistrement DNS TXT. Une seule preuve suffit, et elle reste valable.
4. Lance le test. Le rapport arrive en général en moins d'une minute, et la page se met à jour toute seule.

Leaktight ne regarde que ce que n'importe quel visiteur peut voir de ton app : il n'a besoin d'aucun accès à ton code ni à ta base.

## Ce que le test vérifie

| Vérification                      | Comment                                                                                                                                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secrets dans le JavaScript public | Clés Stripe, OpenAI, Anthropic, AWS, GitHub, SendGrid, `service_role` / `sb_secret_` Supabase, clés privées. Les clés publiques par conception (anon Supabase, Firebase, `pk_` Stripe) ne sont pas signalées. |
| Tables Supabase lisibles          | Requête `HEAD` avec comptage : Leaktight sait combien de lignes sont lisibles sans en télécharger une seule.                                                                                                  |
| Fichiers exposés                  | `/.env`, `/.git/config`, source maps. Le contenu est vérifié, pas seulement le statut HTTP : les SPA répondent 200 partout.                                                                                   |
| En-têtes de sécurité              | HSTS, CSP, X-Content-Type-Options, protection contre l'intégration en iframe.                                                                                                                                 |

## Tes données

- Leaktight ne télécharge jamais le contenu de tes tables : il compte seulement les lignes lisibles.
- Les secrets trouvés sont masqués dans le rapport.
- Un rapport n'est visible que par le compte qui a lancé le test, et il est effacé au bout de 30 jours.
- Tu peux retirer un site ou supprimer ton compte à tout moment : ton compte, tes sites et tes rapports sont alors effacés tout de suite.
- GitHub transmet à Leaktight ton nom, ta photo de profil et ton adresse e-mail, rien d'autre. Leaktight n'enregistre pas ton adresse IP et ne charge aucun script ni aucune police de sites tiers.

## Limites

- 10 tests par compte sur 24 heures.
- Le test couvre les erreurs les plus fréquentes, pas toutes : un rapport sans problème ne prouve pas que l'app est sûre.
- Une table lisible mais vide n'est pas signalée : distinguer « RLS bloque » de « table vide » demanderait d'écrire dans la base.
- Les tables ne sont trouvées que via les appels `.from("…")` du JavaScript chargé (60 scripts au maximum).

## En ligne de commande

Le même scanner existe en CLI, pour tester une app en local ou en CI. Il faut Node 24 ou plus.

```sh
pnpm install
pnpm scan https://ton-app.com
```

Code de sortie : `2` si une faille critique ou élevée est trouvée, `1` si le scan est incomplet, `0` sinon. Le CLI accepte n'importe quelle adresse, y compris locale, puisqu'il tourne sur ta machine.

> Ne teste que des apps qui t'appartiennent ou que tu as l'autorisation de tester.

## Développement

Leaktight tourne entièrement sur l'offre gratuite de Cloudflare : Workers, D1 et Queues, avec Hono pour les pages et Better Auth pour les comptes. Le TypeScript est exécuté directement par Node.

1. Crée une OAuth app GitHub (github.com/settings/developers) avec l'URL de callback `http://127.0.0.1:8787/api/auth/callback/github`.
2. Copie `.dev.vars.example` en `.dev.vars` et remplis-le.
3. Lance :

```sh
pnpm db:local   # crée ou met à jour la base D1 locale
pnpm dev        # http://127.0.0.1:8787
pnpm check      # tsc + Biome (zéro warning) + tests
```
