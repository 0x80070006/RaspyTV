<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.svg">
    <img src=".github/assets/banner-light.svg" alt="RaspyTV" width="100%">
  </picture>
</p>

<p align="center">
  <b>Transformez un Raspberry Pi 4 en Smart TV : Jellyfin, YouTube sans pub, Twitch et vos jeux PC, à la manette.</b><br>
  Kiosque Wayland plein écran · Electron · Raspberry Pi OS Bookworm
</p>

<p align="center">
  <img alt="Raspberry Pi 4" src="https://img.shields.io/badge/Raspberry%20Pi-4-F06298?style=flat-square&labelColor=1B2130">
  <img alt="Wayland · labwc" src="https://img.shields.io/badge/Wayland-labwc-1B2130?style=flat-square">
  <img alt="licence MIT" src="https://img.shields.io/badge/licence-MIT-1B2130?style=flat-square">
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#commandes">Commandes</a> ·
  <a href="https://github.com/0x80070006/RaspyTV/wiki">Wiki</a>
</p>

<p align="center">
  <img src="docs/screenshots/accueil.png" alt="Accueil RaspyTV : bandeau de films Jellyfin et rangée Continuer" width="90%">
</p>

## Pourquoi RaspyTV

Un Raspberry Pi branché à la TV fait un bon lecteur, mais son bureau ne se pilote pas depuis
le canapé. RaspyTV démarre en plein écran avec la session graphique et réunit vos services
dans une interface pensée pour la télécommande, le clavier ou la manette PS4.

## Fonctionnalités

| | |
|---|---|
| **Accueil cinéma** | 7 films Jellyfin tirés au sort chaque jour, puis les rangées « Continuer » et « Récemment ajoutés ». |
| **Applications persistantes** | Jellyfin, NouTube, NouTube Music, Twitch, Immich et un tableau de bord gardent leur session. Les moins récentes sont fermées au-delà d'une limite réglable (2 à 6). |
| **YouTube sans pub** | NouTube intégré : publicités et Shorts masqués, SponsorBlock, musique qui continue en arrière-plan. |
| **Jeux du PC** | La rangée « Jeux » liste les jeux publiés par Sunshine ou GameStream et les lance dans Moonlight. |
| **Panneau rapide** | PS maintenu : lecture en cours, volume, sortie audio (Bluetooth compris), manette, alimentation du Pi. |
| **Mode Tableau** | Diaporama plein écran quand la TV ne sert pas. |

Et aussi : barre latérale qui passe au-dessus de toutes les applications, paramètres en onglets
réglables à la croix directionnelle, tuiles vers n'importe quel site, confirmation obligatoire
avant d'éteindre ou de redémarrer.

<details>
<summary>Visite guidée en captures</summary>
<br>

**Applications et jeux** : tuiles 16:9, cinq par ligne, chaque service sur sa couleur de marque.

![Applications et jeux](docs/screenshots/accueil-applications-jeux.png)

**Barre latérale** : se replie seule après 4 s sans action à la manette ou 6 s sans mouvement de souris.

<p align="center"><img src="docs/screenshots/barre-laterale.png" alt="Barre latérale dépliée" width="720"></p>

**Panneau rapide** : lecture et audio à gauche, manette et alimentation à droite. Le focus part toujours sur Annuler.

![Panneau PS](docs/screenshots/panneau-ps.png)
![Confirmation d'alimentation](docs/screenshots/panneau-ps-alimentation.png)

**Paramètres**

| Affichage | Accueil |
| --- | --- |
| ![Affichage](docs/screenshots/parametres-affichage.png) | ![Accueil](docs/screenshots/parametres-accueil.png) |
| **Son** | **Applications** |
| ![Son](docs/screenshots/parametres-son.png) | ![Applications](docs/screenshots/parametres-applications.png) |
| **Système** | **Confirmation** |
| ![Système](docs/screenshots/parametres-systeme.png) | ![Confirmation](docs/screenshots/confirmation-alimentation.png) |

<sub>Captures prises sur un vrai Raspberry Pi. Les éléments personnels sont floutés.</sub>
</details>

## Installation

Sur Raspberry Pi OS Bookworm (session labwc) :

```bash
sudo apt install nodejs npm
git clone https://github.com/0x80070006/RaspyTV.git ~/MediaHub
cd ~/MediaHub
./install.sh
```

`install.sh` installe les dépendances (GTK layer-shell, `pactl`, `bluetoothctl`, `playerctl`,
`swaybg`, `kanshi`, `grim`, Electron), le service utilisateur `raspytv.service` et l'autostart,
puis crée `~/.config/raspy-tv/site.json` à partir de `site.example.json`.

Pour une session dédiée, copiez `labwc-autostart` vers `~/.config/labwc/autostart`. Pour les
jeux, installez aussi `moonlight-qt`.

```bash
systemctl --user start raspytv       # démarrer
systemctl --user restart raspytv     # après une modification
tail -f ~/.config/raspy-tv/logs/raspy-tv.log
```

Règle sudo pour l'alimentation et dépannage : [wiki › Installation](https://github.com/0x80070006/RaspyTV/wiki/Installation).

## Configuration

Les adresses réseau et la localisation se règlent dans `~/.config/raspy-tv/site.json` :

| Clé | Rôle |
| --- | --- |
| `jellyfinUrl` | Serveur Jellyfin (accueil, « Continuer », lecture). |
| `moonlightHost` | Adresse du PC de jeu. Vide pour masquer les jeux. |
| `dashboardUrl`, `immichUrl` | Tuiles facultatives. Une URL vide masque la tuile. |
| `weatherLatitude`, `weatherLongitude`, `weatherLabel`, `timezone` | Météo Open-Meteo, ville affichée et fuseau horaire. |

**Redémarrer** et **Éteindre** passent par `sudo -n systemctl reboot|poweroff` et demandent une
règle explicite, par exemple dans `/etc/sudoers.d/raspytv` :

```
<utilisateur> ALL=(root) NOPASSWD: /usr/bin/systemctl reboot, /usr/bin/systemctl poweroff
```

## Commandes

| Touche | Action |
| --- | --- |
| Flèches, `Entrée` | Navigation et validation |
| `Échap` | Retour, fermeture d'une fenêtre |
| `Home` ou `Ctrl+Alt+H` | Accueil |
| `Ctrl+Alt+Shift+Q` | Quitter RaspyTV |

La manette PS4 passe par [TelecomHand](https://github.com/0x80070006/TelecomHand) : PS, Share,
Options, L1/R1 pour le volume, L2/R2 pour changer de titre ([wiki › Manette](https://github.com/0x80070006/RaspyTV/wiki/Manette)).
D'autres programmes peuvent piloter RaspyTV par le socket JSON
`$XDG_RUNTIME_DIR/raspytv-nav.sock` ([wiki › Socket de commande](https://github.com/0x80070006/RaspyTV/wiki/Socket-de-commande)).

## Architecture

<details>
<summary>Rôle de chaque fichier</summary>
<br>

| Fichier | Rôle |
| --- | --- |
| `main.js` | Processus principal Electron : fenêtre kiosque, vues des applications, Jellyfin, NouTube, Moonlight, audio, météo, socket de commande. |
| `preload.js` | Pont `window.raspy` exposé à l'interface (isolation de contexte). |
| `index.html`, `renderer.js`, `style.css`, `layout-override.css` | Accueil et paramètres. |
| `tv-input-adapter.js` | Navigation à la croix directionnelle dans les sites web. |
| `layer-nav.py` | Barre latérale, indicateur de volume et panneau PS en GTK layer-shell. |
| `noutube-preload.js`, `noutube/` | Script NouTube (AGPL-3.0) injecté dans YouTube et YouTube Music. |
| `nav.*`, `edge.html`, `moonlight-overlay.*`, `overlay-preload.js` | Détection du bord d'écran et surcouche pendant Moonlight. |
| `gallery.*`, `keyboard.*` | Mode Tableau et clavier virtuel. |
| `raspytv.service`, `start-kiosk.sh`, `labwc-autostart` | Démarrage et relance automatique. |
| `demo.html`, `demo/mock-raspy.js` | Aperçu de l'accueil dans un navigateur, avec des données fictives. |

</details>

Les sites sont chargés dans des vues isolées (`sandbox`, `contextIsolation`, sans
`nodeIntegration`), les pop-ups sont bloquées et chaque appel IPC vérifie la fenêtre qui
l'envoie. Détail : [wiki › Architecture](https://github.com/0x80070006/RaspyTV/wiki/Architecture).

## Signaler un problème

Ouvrez une [issue](https://github.com/0x80070006/RaspyTV/issues) avec le modèle du Pi, la
version de Raspberry Pi OS et les dernières lignes de `~/.config/raspy-tv/logs/raspy-tv.log`.

## Licences

- Code de RaspyTV : [MIT](LICENSE), sauf les éléments tiers ci-dessous.
- `noutube/noutube-content.js` vient de [NouTube](https://github.com/nonbili/NouTube) et reste sous **AGPL-3.0** (`noutube/LICENSE`).
- Polices DM Sans et Space Grotesk : SIL Open Font License.
- Les logos des services appartiennent à leurs propriétaires et servent uniquement à identifier les tuiles. Les logos complets viennent de Wikimedia Commons et des dépôts officiels de Jellyfin (CC BY-SA 4.0) et d'Immich.
- Les affiches visibles sur les captures appartiennent à leurs ayants droit.
