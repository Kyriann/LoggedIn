import { Camera, Columns2, FolderTree, History, Info, KeyRound, Lock, Network, Radar, RadioTower, Search, Settings2, Sparkles, SquareCode, Vault } from "lucide-react";
import type { TourStep } from "./components/Tour";
import { tr } from "./i18n";

// Étapes de la visite guidée du premier lancement (relançable depuis les paramètres).
export function tourSteps(): TourStep[] {
  const s = 16;
  return [
    { icon: <Sparkles size={s} />, title: tr("Bienvenue dans LoggedIn"), text: tr("Une courte visite pour découvrir l'interface. Vous pouvez la passer à tout moment et la relancer depuis les paramètres.") },
    { target: "tree", icon: <Network size={s} />, title: tr("Arbre des connexions"), text: tr("Affiche ou masque la liste de vos serveurs (Ctrl+B) pour laisser plus de place aux sessions.") },
    { target: "sidebar", icon: <FolderTree size={s} />, title: tr("Vos connexions"), text: tr("Rangez vos serveurs dans des dossiers et sous-dossiers. Un clic affiche la fiche, un double-clic ouvre la session. Glissez-déposez pour réorganiser, clic droit pour les autres actions. Glissez le bord droit pour élargir la liste, ou cliquez sur sa poignée pour la replier en icônes.") },
    { target: "vault", icon: <Vault size={s} />, title: tr("Coffre"), text: tr("Tout est chiffré par votre mot de passe maître. Importez ici vos connexions mRemoteNG ou RDCMan, ou exportez une sauvegarde.") },
    { target: "credentials", icon: <KeyRound size={s} />, title: tr("Identifiants partagés"), text: tr("Enregistrez un compte une seule fois et réutilisez-le sur plusieurs connexions. Le changer met tout à jour.") },
    { target: "discover", icon: <Radar size={s} />, title: tr("Découvrir des machines"), text: tr("Scannez un réseau ou importez les ordinateurs d'un Active Directory pour créer les connexions en quelques clics.") },
    { target: "history", icon: <History size={s} />, title: tr("Journal des connexions"), text: tr("Retrouvez l'historique de vos connexions et relancez-en une en un clic.") },
    { target: "lock", icon: <Lock size={s} />, title: tr("Verrouiller"), text: tr("Verrouille le coffre immédiatement. Il se verrouille aussi tout seul après un temps d'inactivité.") },
    { target: "settings", icon: <Settings2 size={s} />, title: tr("Paramètres"), text: tr("Thème, langue, terminal, RDP, sécurité… C'est aussi ici que vous pourrez relancer cette visite.") },
    { target: "quick", placement: "bottom", icon: <Search size={s} />, title: tr("Connexion rapide"), text: tr("Tapez quelques lettres pour trouver et ouvrir un serveur sans passer par l'arbre (Ctrl+K).") },
    { target: "info", fallback: "anchor-info", placement: "left", missingNote: tr("Apparaît dès que vous sélectionnez une connexion dans l'arbre."), icon: <Info size={s} />, title: tr("Panneau d'informations"), text: tr("La fiche de la connexion sélectionnée : adresse, compte, empreinte du serveur, et les boutons pour se connecter ou la modifier. Glissez son bord gauche pour l'élargir, ou cliquez sur sa poignée (ou le bouton ⓘ des onglets) pour la replier en icônes.") },
    { target: "snippets", fallback: "anchor-tools", placement: "bottom", missingNote: tr("Apparaît dès qu'une session est ouverte."), icon: <SquareCode size={s} />, title: tr("Snippets et fichiers"), text: tr("Gardez vos commandes fréquentes sous la main, rangées en dossiers et sous-dossiers (Système, MySQL…) que l'on déplie ou replie, et envoyez-les au terminal en un clic. Le bouton voisin ouvre les fichiers du serveur (SFTP).") },
    { target: "capture", fallback: "anchor-tabs", placement: "bottom", missingNote: tr("Apparaît dès qu'une session est ouverte."), icon: <Camera size={s} />, title: tr("Capture d'écran"), text: tr("Enregistre une image de la session SSH, RDP ou VNC affichée et la copie dans le presse-papiers.") },
    { target: "broadcast", fallback: "anchor-tabs", placement: "bottom", missingNote: tr("Apparaît dès qu'une session SSH est ouverte."), icon: <RadioTower size={s} />, title: tr("Saisie simultanée"), text: tr("Activez-la pour que ce que vous tapez parte dans tous les terminaux SSH ouverts en même temps. Pratique pour administrer plusieurs serveurs d'un coup.") },
    { target: "split", fallback: "anchor-tabs", placement: "bottom", missingNote: tr("Apparaît dès que deux sessions sont ouvertes."), icon: <Columns2 size={s} />, title: tr("Vue partagée"), text: tr("Affichez deux sessions côte à côte : glissez un onglet ou une machine de l'arbre à gauche ou à droite. Deux consoles SSH vers la même machine sont possibles (clic droit sur l'onglet : « Nouvelle session côte à côte »).") },
  ];
}
