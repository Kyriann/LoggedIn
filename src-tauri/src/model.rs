//! Modèle de données : dossiers, connexions, protocoles.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Protocol {
    Rdp,
    Ssh,
    Vnc,
    /// Console web (iLO, iDRAC, IPMI, routeurs…) affichée dans l'onglet.
    Web,
    /// Terminal Telnet (non chiffré : équipements anciens, switchs…).
    Telnet,
    /// Port série local (COM3, /dev/ttyUSB0) : l'hôte est le nom du port.
    Serial,
}

impl Protocol {
    pub fn default_port(self) -> u16 {
        match self {
            Protocol::Rdp => 3389,
            Protocol::Ssh => 22,
            Protocol::Vnc => 5900,
            Protocol::Web => 443,
            Protocol::Telnet => 23,
            Protocol::Serial => 0,
        }
    }

    /// Reconnaît aussi les noms utilisés par mRemoteNG (RDP, SSH2, VNC…).
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "rdp" => Some(Protocol::Rdp),
            "ssh" | "ssh1" | "ssh2" => Some(Protocol::Ssh),
            "vnc" => Some(Protocol::Vnc),
            "web" | "http" | "https" => Some(Protocol::Web),
            "telnet" => Some(Protocol::Telnet),
            "serial" => Some(Protocol::Serial),
            _ => None,
        }
    }
}

/// Connexion telle que stockée dans le coffre (mot de passe inclus).
/// Son `Debug` masque les secrets : rien ne doit finir en clair dans un journal.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    /// Clé privée SSH (contenu PEM/OpenSSH), stockée chiffrée dans le coffre.
    #[serde(default)]
    pub private_key: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    /// Identifiants partagés utilisés à la place de username / password / clé.
    #[serde(default)]
    pub credential_id: Option<String>,
    #[serde(default)]
    pub favorite: bool,
    /// Redirections de ports locales ouvertes avec la session SSH.
    #[serde(default)]
    pub tunnels: Vec<Tunnel>,
    /// Connexion SSH du coffre servant de bastion (rebond, comme ProxyJump).
    #[serde(default)]
    pub jump_id: Option<String>,
    /// Adresse MAC pour le Wake-on-LAN (AA:BB:CC:DD:EE:FF).
    #[serde(default)]
    pub mac: Option<String>,
    /// Vitesse du port série en bauds.
    #[serde(default)]
    pub baud: Option<u32>,
}

/// Redirection de port locale : 127.0.0.1:local_port → remote_host:remote_port (vu du serveur SSH).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tunnel {
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
}

/// Identifiants partagés : un même compte réutilisé par plusieurs connexions.
/// Son `Debug` masque les secrets.
#[derive(Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Credential {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub private_key: Option<String>,
}

/// Remplace un secret par une mention, pour `Debug`.
fn masked(secret: &Option<String>) -> &'static str {
    if secret.is_some() { "Some(<masqué>)" } else { "None" }
}

impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credential")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("username", &self.username)
            .field("password", &format_args!("{}", masked(&self.password)))
            .field("private_key", &format_args!("{}", masked(&self.private_key)))
            .finish()
    }
}

impl std::fmt::Debug for Connection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Connection")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("protocol", &self.protocol)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &format_args!("{}", masked(&self.password)))
            .field("private_key", &format_args!("{}", masked(&self.private_key)))
            .field("credential_id", &self.credential_id)
            .field("jump_id", &self.jump_id)
            .finish_non_exhaustive()
    }
}

impl Drop for Credential {
    fn drop(&mut self) {
        if let Some(p) = self.password.as_mut() {
            p.zeroize();
        }
        if let Some(k) = self.private_key.as_mut() {
            k.zeroize();
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialView {
    pub id: String,
    pub name: String,
    pub username: Option<String>,
    pub has_password: bool,
    pub has_private_key: bool,
    pub used_by: usize,
}

/// Pas de `Debug` : mot de passe en clair.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialInput {
    pub id: Option<String>,
    pub name: String,
    pub username: Option<String>,
    /// `None` : conserver ; `Some("")` : effacer.
    pub password: Option<String>,
    pub private_key: Option<String>,
}

impl Drop for Connection {
    fn drop(&mut self) {
        if let Some(p) = self.password.as_mut() {
            p.zeroize();
        }
        if let Some(k) = self.private_key.as_mut() {
            k.zeroize();
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    /// Dossier parent (sous-dossier) ; absent pour un dossier à la racine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub connections: Vec<Connection>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VaultData {
    pub folders: Vec<Folder>,
    /// Empreintes SSH connues, par « hôte:port ».
    #[serde(default)]
    pub known_hosts: HashMap<String, String>,
    #[serde(default)]
    pub credentials: Vec<Credential>,
    #[serde(default)]
    pub snippets: Vec<Snippet>,
    /// Dossiers des snippets, dans l'ordre affiché (un seul niveau).
    #[serde(default)]
    pub snippet_folders: Vec<SnippetFolder>,
    /// Journal des connexions (les plus récentes à la fin), chiffré avec le reste du coffre.
    #[serde(default)]
    pub history: Vec<LogEntry>,
    /// Commandes courantes déjà proposées une fois : une commande supprimée par
    /// l'utilisateur ne revient pas.
    #[serde(default)]
    pub snippets_seeded: bool,
}

/// Commandes Linux courantes ajoutées une fois aux snippets (lecture seule : aucune ne modifie le serveur).
pub const DEFAULT_SNIPPETS: &[(&str, &str)] = &[
    ("Espace disque", "df -h"),
    ("Mémoire", "free -h"),
    ("Charge et durée de fonctionnement", "uptime"),
    ("Processus les plus gourmands", "ps aux --sort=-%cpu | head -n 15"),
    ("Plus gros dossiers ici", "du -sh -- * 2>/dev/null | sort -rh | head -n 15"),
    ("Services en échec", "systemctl --failed"),
    ("Ports en écoute", "ss -tulpn"),
    ("Adresses IP", "ip -brief address"),
    ("Erreurs système depuis le démarrage", "journalctl -p err -b --no-pager | tail -n 50"),
    ("Dernières connexions", "last -n 10"),
    ("Version du système", "cat /etc/os-release"),
];

/// Profondeur maximale des sous-dossiers : borne le coût des parcours face à
/// un fichier importé ou un coffre modifié qui imbriquerait des milliers de dossiers.
pub const FOLDER_MAX_DEPTH: usize = 32;

/// Nombre maximal d'entrées gardées dans le journal.
pub const HISTORY_MAX: usize = 1000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LogEvent {
    Opened,
    Failed,
    Closed,
}

/// Une ligne du journal des connexions.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    /// Secondes depuis le 1er janvier 1970 (UTC).
    pub at: u64,
    pub connection_id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub event: LogEvent,
    pub detail: Option<String>,
}

impl VaultData {
    /// Ajoute une fois les commandes courantes absentes ; renvoie vrai si le coffre a changé.
    pub fn seed_snippets(&mut self) -> bool {
        if self.snippets_seeded {
            return false;
        }
        let mut folder_id = None;
        for (name, command) in DEFAULT_SNIPPETS {
            if !self.snippets.iter().any(|s| s.command == *command) {
                // Rangées dans un dossier « Système », créé seulement s'il sert.
                let folder = folder_id.get_or_insert_with(|| {
                    let id = new_id();
                    self.snippet_folders.push(SnippetFolder { id: id.clone(), name: DEFAULT_SNIPPET_FOLDER.into(), parent_id: None });
                    id
                });
                self.snippets.push(Snippet {
                    id: new_id(),
                    name: (*name).into(),
                    command: (*command).into(),
                    folder_id: Some(folder.clone()),
                });
            }
        }
        self.snippets_seeded = true;
        true
    }

    /// Dossier de snippets existant, ou `None` (sans dossier) s'il a disparu.
    pub fn snippet_folder_of(&self, s: &Snippet) -> Option<String> {
        let id = s.folder_id.as_ref()?;
        self.snippet_folders.iter().any(|f| &f.id == id).then(|| id.clone())
    }

    /// Snippets envoyés à l'interface : un dossier disparu (coffre abîmé) devient « sans dossier ».
    pub fn snippets_view(&self) -> Vec<Snippet> {
        self.snippets.iter().map(|s| Snippet { folder_id: self.snippet_folder_of(s), ..s.clone() }).collect()
    }

    fn check_snippet_folder(&self, folder_id: &Option<String>) -> Result<(), String> {
        match folder_id {
            Some(id) if !self.snippet_folders.iter().any(|f| &f.id == id) => Err("Dossier introuvable.".into()),
            _ => Ok(()),
        }
    }

    /// Parent vérifié d'un dossier de snippets : `None` s'il est à la racine, si son parent
    /// a disparu ou s'il est pris dans une boucle (coffre abîmé).
    pub fn snippet_parent(&self, f: &SnippetFolder) -> Option<String> {
        let parent = f.parent_id.as_ref()?;
        let mut cur = Some(parent.clone());
        for _ in 0..=self.snippet_folders.len() {
            let Some(id) = cur else { return Some(parent.clone()) };
            if id == f.id {
                return None;
            }
            cur = self.snippet_folders.iter().find(|x| x.id == id)?.parent_id.clone();
        }
        None
    }

    /// Vrai si `id` est `ancestor` ou l'un de ses sous-dossiers.
    pub fn snippet_folder_within(&self, id: &str, ancestor: &str) -> bool {
        let mut cur = Some(id.to_string());
        for _ in 0..=self.snippet_folders.len() {
            let Some(c) = cur else { return false };
            if c == ancestor {
                return true;
            }
            cur = self.snippet_folders.iter().find(|f| f.id == c).and_then(|f| self.snippet_parent(f));
        }
        false
    }

    /// Profondeur d'un dossier de snippets (1 à la racine).
    fn snippet_folder_depth(&self, id: &str) -> usize {
        let mut depth = 0;
        let mut cur = self.snippet_folders.iter().find(|f| f.id == id);
        while let Some(f) = cur {
            depth += 1;
            if depth > self.snippet_folders.len() {
                break;
            }
            cur = self.snippet_parent(f).and_then(|p| self.snippet_folders.iter().find(|x| x.id == p));
        }
        depth
    }

    /// Hauteur du sous-arbre d'un dossier (1 s'il n'a pas de sous-dossier).
    fn snippet_subtree_height(&self, id: &str) -> usize {
        let base = self.snippet_folder_depth(id);
        self.snippet_folders
            .iter()
            .filter(|f| self.snippet_folder_within(&f.id, id))
            .map(|f| self.snippet_folder_depth(&f.id) + 1 - base)
            .max()
            .unwrap_or(1)
    }

    /// Dossiers envoyés à l'interface, avec des parents vérifiés.
    pub fn snippet_folders_view(&self) -> Vec<SnippetFolder> {
        self.snippet_folders.iter().map(|f| SnippetFolder { parent_id: self.snippet_parent(f), ..f.clone() }).collect()
    }

    fn check_snippet_parent(&self, parent_id: &Option<String>, height: usize) -> Result<(), String> {
        if let Some(p) = parent_id {
            if !self.snippet_folders.iter().any(|f| &f.id == p) {
                return Err("Dossier parent introuvable.".into());
            }
            if self.snippet_folder_depth(p) + height > FOLDER_MAX_DEPTH {
                return Err("Trop de niveaux de sous-dossiers.".into());
            }
        }
        Ok(())
    }

    /// Crée un dossier de snippets dans `parent_id` (racine si absent), ou renomme
    /// un dossier existant (son parent ne change pas) ; renvoie son identifiant.
    pub fn save_snippet_folder(&mut self, id: Option<String>, name: &str, parent_id: Option<String>) -> Result<String, String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("Le nom du dossier est obligatoire.".into());
        }
        if name.chars().count() > SNIPPET_NAME_MAX {
            return Err("Nom trop long.".into());
        }
        match id {
            Some(id) => {
                let f = self.snippet_folders.iter_mut().find(|f| f.id == id).ok_or("Dossier introuvable.")?;
                f.name = name.into();
                Ok(id)
            }
            None => {
                if self.snippet_folders.len() >= SNIPPET_FOLDERS_MAX {
                    return Err("Trop de dossiers.".into());
                }
                self.check_snippet_parent(&parent_id, 1)?;
                let id = new_id();
                self.snippet_folders.push(SnippetFolder { id: id.clone(), name: name.into(), parent_id });
                Ok(id)
            }
        }
    }

    /// Range un dossier de snippets dans `parent_id` (racine si absent), juste avant
    /// `before_id` ou à la fin. Un dossier ne va ni dans lui-même ni dans ses sous-dossiers.
    pub fn move_snippet_folder(&mut self, id: &str, parent_id: Option<String>, before_id: Option<&str>) -> Result<(), String> {
        if !self.snippet_folders.iter().any(|f| f.id == id) {
            return Err("Dossier introuvable.".into());
        }
        if let Some(p) = &parent_id
            && self.snippet_folder_within(p, id)
        {
            return Err("Un dossier ne peut pas aller dans lui-même ou dans un de ses sous-dossiers.".into());
        }
        self.check_snippet_parent(&parent_id, self.snippet_subtree_height(id))?;
        let i = self.snippet_folders.iter().position(|f| f.id == id).ok_or("Dossier introuvable.")?;
        let mut folder = self.snippet_folders.remove(i);
        folder.parent_id = parent_id;
        let at = before_id.and_then(|b| self.snippet_folders.iter().position(|f| f.id == b)).unwrap_or(self.snippet_folders.len());
        self.snippet_folders.insert(at, folder);
        Ok(())
    }

    /// Supprime un dossier de snippets. Si `with_snippets`, ses sous-dossiers et toutes
    /// leurs commandes partent avec lui ; sinon son contenu remonte dans son dossier parent.
    pub fn delete_snippet_folder(&mut self, id: &str, with_snippets: bool) -> Result<(), String> {
        let folder = self.snippet_folders.iter().find(|f| f.id == id).ok_or("Dossier introuvable.")?;
        if with_snippets {
            let gone: std::collections::HashSet<String> =
                self.snippet_folders.iter().filter(|f| self.snippet_folder_within(&f.id, id)).map(|f| f.id.clone()).collect();
            self.snippets.retain(|s| !s.folder_id.as_ref().is_some_and(|f| gone.contains(f)));
            self.snippet_folders.retain(|f| !gone.contains(&f.id));
        } else {
            let parent = self.snippet_parent(folder);
            let children: Vec<String> =
                self.snippet_folders.iter().filter(|f| self.snippet_parent(f).as_deref() == Some(id)).map(|f| f.id.clone()).collect();
            for f in self.snippet_folders.iter_mut().filter(|f| children.contains(&f.id)) {
                f.parent_id = parent.clone();
            }
            for s in self.snippets.iter_mut().filter(|s| s.folder_id.as_deref() == Some(id)) {
                s.folder_id = parent.clone();
            }
            self.snippet_folders.retain(|f| f.id != id);
        }
        Ok(())
    }

    /// Déplace des snippets (dans l'ordre donné) vers un dossier (`None` : sans dossier),
    /// juste avant le snippet `before_id` s'il est dans ce dossier, sinon à la fin du dossier.
    pub fn move_snippets(&mut self, ids: &[String], folder_id: Option<String>, before_id: Option<&str>) -> Result<(), String> {
        self.check_snippet_folder(&folder_id)?;
        let mut moved = Vec::new();
        for id in ids {
            if let Some(i) = self.snippets.iter().position(|s| &s.id == id) {
                moved.push(self.snippets.remove(i));
            }
        }
        if moved.is_empty() {
            return Err("Commande introuvable.".into());
        }
        let target = folder_id.clone();
        let at = before_id
            .and_then(|b| self.snippets.iter().position(|s| s.id == b && self.snippet_folder_of(s) == target))
            .or_else(|| self.snippets.iter().rposition(|s| self.snippet_folder_of(s) == target).map(|i| i + 1))
            .unwrap_or(self.snippets.len());
        for (k, mut s) in moved.into_iter().enumerate() {
            s.folder_id = folder_id.clone();
            self.snippets.insert(at + k, s);
        }
        Ok(())
    }

    /// Crée ou modifie un snippet. Une commande qui change de dossier passe à la fin du nouveau.
    pub fn save_snippet(&mut self, id: Option<String>, name: &str, command: String, folder_id: Option<String>) -> Result<(), String> {
        let name = name.trim().to_string();
        if name.is_empty() || command.trim().is_empty() {
            return Err("Le nom et la commande sont obligatoires.".into());
        }
        self.check_snippet_folder(&folder_id)?;
        let existing = id.and_then(|id| self.snippets.iter().position(|s| s.id == id));
        match existing {
            Some(i) => {
                let changed = self.snippet_folder_of(&self.snippets[i]) != folder_id;
                let s = &mut self.snippets[i];
                s.name = name;
                s.command = command;
                if changed {
                    let id = s.id.clone();
                    self.move_snippets(&[id], folder_id, None)?;
                }
            }
            None => {
                let id = new_id();
                self.snippets.push(Snippet { id: id.clone(), name, command, folder_id: None });
                self.move_snippets(&[id], folder_id, None)?;
            }
        }
        Ok(())
    }

    /// Ajoute une entrée au journal, en ne gardant que les `HISTORY_MAX` dernières.
    pub fn log(&mut self, c: &Connection, event: LogEvent, detail: Option<String>) {
        let at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        self.history.push(LogEntry {
            at,
            connection_id: c.id.clone(),
            name: c.name.clone(),
            protocol: c.protocol,
            host: c.host.clone(),
            port: c.port,
            username: c.username.clone(),
            event,
            detail,
        });
        if self.history.len() > HISTORY_MAX {
            let extra = self.history.len() - HISTORY_MAX;
            self.history.drain(..extra);
        }
    }
}

/// Commande enregistrée, envoyée au terminal d'un clic.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snippet {
    pub id: String,
    pub name: String,
    pub command: String,
    /// Dossier de la commande ; absent : « sans dossier » (snippets d'avant les dossiers).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
}

/// Dossier de snippets (ex. « Système », « MySQL »).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SnippetFolder {
    pub id: String,
    pub name: String,
    /// Dossier parent (sous-dossier) ; absent pour un dossier à la racine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
}

/// Dossier où sont rangées les commandes courantes proposées à la création du coffre.
pub const DEFAULT_SNIPPET_FOLDER: &str = "Système";
/// Longueur maximale d'un nom de dossier de snippets.
pub const SNIPPET_NAME_MAX: usize = 200;
/// Nombre maximal de dossiers de snippets.
pub const SNIPPET_FOLDERS_MAX: usize = 1000;

/// Vue envoyée à l'interface : le mot de passe ne quitte jamais le cœur Rust.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionView {
    pub id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: u16,
    pub username: Option<String>,
    pub description: Option<String>,
    pub has_password: bool,
    pub has_private_key: bool,
    /// Empreinte SSH mémorisée (SSH uniquement).
    pub fingerprint: Option<String>,
    pub credential_id: Option<String>,
    pub credential_name: Option<String>,
    pub favorite: bool,
    pub tunnels: Vec<Tunnel>,
    pub jump_id: Option<String>,
    pub jump_name: Option<String>,
    pub mac: Option<String>,
    pub baud: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderView {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub connections: Vec<ConnectionView>,
}

impl ConnectionView {
    /// `c` doit être la connexion résolue (identifiants partagés appliqués).
    pub fn new(c: &Connection, data: &VaultData) -> Self {
        let known_hosts = &data.known_hosts;
        let credential_name = c.credential_id.as_ref().and_then(|id| data.credentials.iter().find(|k| &k.id == id)).map(|k| k.name.clone());
        ConnectionView {
            credential_id: c.credential_id.clone(),
            credential_name,
            id: c.id.clone(),
            name: c.name.clone(),
            protocol: c.protocol,
            host: c.host.clone(),
            port: c.port,
            username: c.username.clone(),
            description: c.description.clone(),
            has_password: c.password.as_deref().is_some_and(|p| !p.is_empty()),
            has_private_key: c.private_key.as_deref().is_some_and(|p| !p.trim().is_empty()),
            fingerprint: known_hosts.get(&host_key(&c.host, c.port)).cloned(),
            favorite: c.favorite,
            tunnels: c.tunnels.clone(),
            jump_id: c.jump_id.clone(),
            mac: c.mac.clone(),
            baud: c.baud,
            jump_name: c.jump_id.as_deref().and_then(|id| data.find(id)).map(|j| j.name.clone()),
        }
    }
}

impl VaultData {
    pub fn view(&self) -> Vec<FolderView> {
        self.folders
            .iter()
            .map(|f| FolderView {
                id: f.id.clone(),
                name: f.name.clone(),
                parent_id: self.checked_parent(f),
                connections: f.connections.iter().map(|c| ConnectionView::new(&self.resolved(c), self)).collect(),
            })
            .collect()
    }

    pub fn connection_count(&self) -> usize {
        self.folders.iter().map(|f| f.connections.len()).sum()
    }

    /// Parent du dossier s'il existe et ne forme pas de boucle (un coffre abîmé
    /// ou un import piégé ne doit pas faire tourner l'arbre à l'infini).
    pub fn checked_parent(&self, f: &Folder) -> Option<String> {
        let parent = f.parent_id.as_ref()?;
        let mut cur = Some(parent.clone());
        let mut steps = 0;
        while let Some(id) = cur {
            if id == f.id || steps >= FOLDER_MAX_DEPTH {
                return None;
            }
            cur = self.folders.iter().find(|x| x.id == id)?.parent_id.clone();
            steps += 1;
        }
        Some(parent.clone())
    }

    /// Vrai si `id` est `ancestor` lui-même ou l'un de ses sous-dossiers.
    pub fn is_within(&self, id: &str, ancestor: &str) -> bool {
        let mut cur = Some(id.to_string());
        let mut steps = 0;
        while let Some(c) = cur {
            if c == ancestor {
                return true;
            }
            if steps > FOLDER_MAX_DEPTH {
                return false;
            }
            cur = self.folders.iter().find(|f| f.id == c).and_then(|f| self.checked_parent(f));
            steps += 1;
        }
        false
    }

    /// Niveau d'un dossier (1 à la racine).
    pub fn folder_depth(&self, id: &str) -> usize {
        let mut depth = 0;
        let mut cur = self.folders.iter().find(|f| f.id == id);
        while let Some(f) = cur {
            depth += 1;
            if depth > FOLDER_MAX_DEPTH {
                break;
            }
            cur = self.checked_parent(f).and_then(|p| self.folders.iter().find(|x| x.id == p));
        }
        depth
    }

    /// Nombre de niveaux du dossier et de ses sous-dossiers (1 sans sous-dossier).
    pub fn subtree_height(&self, id: &str) -> usize {
        let base = self.folder_depth(id);
        self.folders
            .iter()
            .filter(|f| self.is_within(&f.id, id))
            .map(|f| self.folder_depth(&f.id).saturating_sub(base) + 1)
            .max()
            .unwrap_or(1)
    }

    /// Range un dossier dans `parent_id` (racine si absent), avant `before_id` ou à la fin.
    /// L'ordre des dossiers frères est celui de la liste du coffre.
    pub fn move_folder(&mut self, id: &str, parent_id: Option<String>, before_id: Option<&str>) -> Result<(), String> {
        let from = self.folders.iter().position(|f| f.id == id).ok_or("Dossier introuvable.")?;
        if let Some(p) = &parent_id {
            if !self.folders.iter().any(|f| &f.id == p) {
                return Err("Dossier parent introuvable.".into());
            }
            if self.is_within(p, id) {
                return Err("Un dossier ne peut pas être rangé dans lui-même ni dans un de ses sous-dossiers.".into());
            }
            if self.folder_depth(p) + self.subtree_height(id) > FOLDER_MAX_DEPTH {
                return Err(format!("Au plus {FOLDER_MAX_DEPTH} niveaux de dossiers."));
            }
        }
        let mut folder = self.folders.remove(from);
        folder.parent_id = parent_id;
        let at = before_id.filter(|b| *b != id).and_then(|b| self.folders.iter().position(|f| f.id == b)).unwrap_or(self.folders.len());
        self.folders.insert(at, folder);
        Ok(())
    }

    /// Chemin « Parent / Enfant » d'un dossier (export CSV).
    pub fn folder_path(&self, id: &str) -> String {
        let mut names = Vec::new();
        let mut cur = Some(id.to_string());
        while let Some(c) = cur {
            let Some(f) = self.folders.iter().find(|f| f.id == c) else { break };
            names.push(f.name.clone());
            if names.len() > FOLDER_MAX_DEPTH {
                break;
            }
            cur = self.checked_parent(f);
        }
        names.reverse();
        names.join(" / ")
    }

    /// Retourne le dossier du chemin donné (« Parent / Enfant »), en créant au besoin
    /// les dossiers et sous-dossiers manquants.
    pub fn folder_mut_by_name(&mut self, name: &str) -> &mut Folder {
        let parts: Vec<String> = name.split(" / ").map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).collect();
        self.folder_mut_by_path(&parts)
    }

    /// Comme `folder_mut_by_name`, avec le chemin déjà découpé.
    pub fn folder_mut_by_path(&mut self, path: &[String]) -> &mut Folder {
        let fallback = ["Importé".to_string()];
        let path = if path.iter().all(|p| p.trim().is_empty()) { &fallback[..] } else { path };
        let mut parent: Option<String> = None;
        let mut index = 0;
        for name in path.iter().map(|p| p.trim()).filter(|p| !p.is_empty()).take(FOLDER_MAX_DEPTH) {
            let found = self.folders.iter().position(|f| f.name.eq_ignore_ascii_case(name) && self.checked_parent(f) == parent);
            index = match found {
                Some(i) => i,
                None => {
                    self.folders.push(Folder { id: new_id(), name: name.to_string(), parent_id: parent.clone(), connections: vec![] });
                    self.folders.len() - 1
                }
            };
            parent = Some(self.folders[index].id.clone());
        }
        &mut self.folders[index]
    }

    pub fn find(&self, id: &str) -> Option<&Connection> {
        self.folders.iter().flat_map(|f| f.connections.iter()).find(|c| c.id == id)
    }

    /// Copie de la connexion avec les identifiants partagés appliqués.
    pub fn resolved(&self, c: &Connection) -> Connection {
        let mut out = c.clone();
        if let Some(cred) = c.credential_id.as_ref().and_then(|id| self.credentials.iter().find(|k| &k.id == id)) {
            out.username = cred.username.clone();
            out.password = cred.password.clone();
            out.private_key = cred.private_key.clone();
        }
        out
    }

    pub fn credentials_view(&self) -> Vec<CredentialView> {
        self.credentials
            .iter()
            .map(|k| CredentialView {
                id: k.id.clone(),
                name: k.name.clone(),
                username: k.username.clone(),
                has_password: k.password.as_deref().is_some_and(|p| !p.is_empty()),
                has_private_key: k.private_key.as_deref().is_some_and(|p| !p.trim().is_empty()),
                used_by: self.folders.iter().flat_map(|f| &f.connections).filter(|c| c.credential_id.as_ref() == Some(&k.id)).count(),
            })
            .collect()
    }
}

/// Données envoyées par le formulaire de l'interface (pas de `Debug` : mot de passe en clair).
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInput {
    pub id: Option<String>,
    pub folder_id: String,
    pub name: String,
    pub protocol: Protocol,
    pub host: String,
    pub port: Option<u16>,
    pub username: Option<String>,
    /// `None` : conserver le mot de passe existant. `Some("")` : l'effacer.
    pub password: Option<String>,
    /// Même logique que `password`.
    pub private_key: Option<String>,
    pub description: Option<String>,
    #[serde(default)]
    pub credential_id: Option<String>,
    /// `None` : conserver les redirections existantes.
    #[serde(default)]
    pub tunnels: Option<Vec<Tunnel>>,
    /// Bastion SSH (identifiant d'une autre connexion SSH du coffre).
    #[serde(default)]
    pub jump_id: Option<String>,
    /// Adresse MAC (Wake-on-LAN). Vide : aucune.
    #[serde(default)]
    pub mac: Option<String>,
    #[serde(default)]
    pub baud: Option<u32>,
}

pub fn host_key(host: &str, port: u16) -> String {
    format!("{}:{port}", host.to_ascii_lowercase())
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Un hôte valide n'est pas vide et ne contient ni espace ni caractère de contrôle
/// (il finit dans un fichier .rdp, une adresse ou des arguments).
pub fn valid_host(host: &str) -> bool {
    !host.is_empty() && !host.chars().any(|c| c.is_whitespace() || c.is_control())
}

pub fn non_empty(s: Option<String>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

impl VaultData {
    /// Ajoute ou modifie une connexion à partir du formulaire de l'interface.
    pub fn upsert_connection(&mut self, input: ConnectionInput) -> Result<ConnectionView, String> {
        let name = input.name.trim().to_string();
        let host = input.host.trim().to_string();
        if name.is_empty() || host.is_empty() {
            return Err("Le nom et l'hôte sont obligatoires.".into());
        }
        if !valid_host(&host) {
            return Err("L'hôte ne doit pas contenir d'espace.".into());
        }
        if !self.folders.iter().any(|f| f.id == input.folder_id) {
            return Err("Dossier introuvable.".into());
        }
        // Tout ce qui peut échouer est vérifié AVANT de retirer l'ancienne version :
        // sinon une erreur (adresse MAC invalide…) ferait disparaître la connexion.
        let mac = crate::wol::normalize_mac(input.mac.as_deref().unwrap_or(""))?;
        // Retire l'ancienne version (elle peut changer de dossier) en gardant ses secrets
        // et sa place dans le dossier.
        let (mut previous_password, mut previous_key) = (None, None);
        let (mut favorite, mut previous_tunnels, mut position) = (false, Vec::new(), None);
        if let Some(id) = &input.id {
            for f in &mut self.folders {
                if let Some(i) = f.connections.iter().position(|c| &c.id == id) {
                    let old = &mut f.connections[i];
                    previous_password = old.password.take();
                    previous_key = old.private_key.take();
                    favorite = old.favorite;
                    previous_tunnels = std::mem::take(&mut old.tunnels);
                    if f.id == input.folder_id {
                        position = Some(i);
                    }
                    f.connections.remove(i);
                }
            }
        }
        let keep_or_set = |new: Option<String>, old: Option<String>| match new {
            None => old,
            Some(p) if p.trim().is_empty() => None,
            Some(p) => Some(p),
        };
        let conn = Connection {
            favorite,
            tunnels: input.tunnels.clone().unwrap_or(previous_tunnels),
            id: input.id.clone().unwrap_or_else(new_id),
            name,
            protocol: input.protocol,
            host,
            port: input
                .port
                .filter(|p| *p != 0)
                .unwrap_or(input.protocol.default_port()),
            username: non_empty(input.username),
            password: keep_or_set(input.password, previous_password),
            private_key: keep_or_set(input.private_key, previous_key),
            description: non_empty(input.description),
            credential_id: input
                .credential_id
                .filter(|id| self.credentials.iter().any(|k| &k.id == id)),
            mac,
            baud: (input.protocol == Protocol::Serial).then(|| input.baud.filter(|b| (50..=4_000_000).contains(b)).unwrap_or(9600)),
            // Bastion : une autre connexion SSH du coffre, sans rebond imbriqué.
            jump_id: input.jump_id.filter(|id| {
                input.protocol == Protocol::Ssh
                    && Some(id) != input.id.as_ref()
                    && self.find(id).is_some_and(|j| j.protocol == Protocol::Ssh && j.jump_id.is_none())
            }),
        };
        let view = ConnectionView::new(&self.resolved(&conn), self);
        let list = &mut self.folders.iter_mut().find(|f| f.id == input.folder_id).unwrap().connections;
        match position {
            Some(i) if i <= list.len() => list.insert(i, conn),
            _ => list.push(conn),
        }
        Ok(view)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn debug_hides_secrets() {
        let k = Credential { id: "k".into(), name: "admin".into(), username: Some("root".into()), password: Some("S3cr3t!".into()), private_key: Some("CLE".into()) };
        let text = format!("{k:?}");
        assert!(text.contains("root") && !text.contains("S3cr3t!") && !text.contains("CLE"));
    }

    #[test]
    fn shared_credentials_are_applied() {
        let mut d = VaultData::default();
        d.credentials.push(Credential { id: "k".into(), name: "Admin domaine".into(), username: Some("CORP\\admin".into()), password: Some("pw".into()), private_key: None });
        d.folder_mut_by_name("Prod").connections.push(Connection {
            favorite: false,
            tunnels: Vec::new(),
            jump_id: None,
            mac: None,
            baud: None,
            id: "c".into(), name: "srv".into(), protocol: Protocol::Rdp, host: "h".into(), port: 3389,
            username: Some("local".into()), password: None, private_key: None, description: None, credential_id: Some("k".into()),
        });
        let r = d.resolved(d.find("c").unwrap());
        assert_eq!((r.username.as_deref(), r.password.as_deref()), (Some("CORP\\admin"), Some("pw")));
        let v = &d.view()[0].connections[0];
        assert!(v.has_password);
        assert_eq!(v.credential_name.as_deref(), Some("Admin domaine"));
        assert_eq!(d.credentials_view()[0].used_by, 1);
    }

    #[test]
    fn history_is_capped_and_keeps_latest() {
        let mut d = VaultData::default();
        let c = Connection {
            favorite: false,
            tunnels: Vec::new(),
            jump_id: None,
            mac: None,
            baud: None,
            id: "c".into(), name: "srv".into(), protocol: Protocol::Ssh, host: "h".into(), port: 22,
            username: None, password: Some("secret".into()), private_key: None, description: None, credential_id: None,
        };
        for i in 0..HISTORY_MAX + 5 {
            d.log(&c, LogEvent::Opened, Some(i.to_string()));
        }
        assert_eq!(d.history.len(), HISTORY_MAX);
        assert_eq!(d.history.last().unwrap().detail.as_deref(), Some((HISTORY_MAX + 4).to_string().as_str()));
        assert_eq!(d.history[0].detail.as_deref(), Some("5"));
    }

    fn input(id: Option<&str>, folder: &str, name: &str, protocol: Protocol) -> ConnectionInput {
        ConnectionInput {
            id: id.map(str::to_string), folder_id: folder.into(), name: name.into(), protocol, host: "10.0.0.1".into(),
            port: None, username: Some("admin".into()), password: None, private_key: None, description: None,
            credential_id: None, tunnels: None, jump_id: None, mac: None, baud: None,
        }
    }

    fn vault_with_folders() -> VaultData {
        let mut d = VaultData::default();
        d.folders.push(Folder { id: "a".into(), name: "A".into(), parent_id: None, connections: vec![] });
        d.folders.push(Folder { id: "b".into(), name: "B".into(), parent_id: None, connections: vec![] });
        d
    }

    #[test]
    fn invalid_mac_does_not_delete_the_connection() {
        let mut d = vault_with_folders();
        let mut i = input(None, "a", "srv", Protocol::Rdp);
        i.password = Some("secret".into());
        let id = d.upsert_connection(i).unwrap().id;
        // Modification avec une adresse MAC invalide : erreur, mais la connexion reste là, intacte.
        let mut bad = input(Some(&id), "b", "srv-renommé", Protocol::Rdp);
        bad.mac = Some("pas-une-mac".into());
        assert!(d.upsert_connection(bad).is_err());
        let c = d.find(&id).expect("la connexion ne doit pas disparaître");
        assert_eq!((c.name.as_str(), c.password.as_deref()), ("srv", Some("secret")));
        assert_eq!(d.folders[0].connections.len(), 1);
    }

    #[test]
    fn upsert_keeps_secrets_position_and_favorite() {
        let mut d = vault_with_folders();
        let ids: Vec<String> = ["un", "deux", "trois"].iter().map(|n| {
            let mut i = input(None, "a", n, Protocol::Ssh);
            i.password = Some(format!("pw-{n}"));
            d.upsert_connection(i).unwrap().id
        }).collect();
        d.folders[0].connections[1].favorite = true;
        // Modification sans retaper le mot de passe (None) : il est conservé, la place aussi.
        let mut edit = input(Some(&ids[1]), "a", "deux-bis", Protocol::Ssh);
        edit.port = Some(2222);
        d.upsert_connection(edit).unwrap();
        let c = &d.folders[0].connections[1];
        assert_eq!((c.name.as_str(), c.port, c.password.as_deref(), c.favorite), ("deux-bis", 2222, Some("pw-deux"), true));
        // Mot de passe vide : effacé.
        let mut clear = input(Some(&ids[1]), "a", "deux-bis", Protocol::Ssh);
        clear.password = Some(String::new());
        d.upsert_connection(clear).unwrap();
        assert_eq!(d.find(&ids[1]).unwrap().password, None);
        // Changement de dossier : la connexion passe à la fin du dossier B, une seule fois.
        d.upsert_connection(input(Some(&ids[0]), "b", "un", Protocol::Ssh)).unwrap();
        assert_eq!(d.folders[0].connections.len(), 2);
        assert_eq!(d.folders[1].connections[0].password.as_deref(), Some("pw-un"));
        assert_eq!(d.connection_count(), 3);
    }

    #[test]
    fn upsert_validates_input() {
        let mut d = vault_with_folders();
        assert!(d.upsert_connection(input(None, "a", "  ", Protocol::Ssh)).is_err());
        let mut space = input(None, "a", "x", Protocol::Ssh);
        space.host = "10.0.0.1 -o ProxyCommand=x".into();
        assert!(d.upsert_connection(space).is_err());
        assert!(d.upsert_connection(input(None, "zz", "x", Protocol::Ssh)).is_err());
        // Port 0 ou absent : port par défaut ; série : 9600 bauds par défaut, vitesse aberrante refusée.
        let v = d.upsert_connection(input(None, "a", "rdp", Protocol::Rdp)).unwrap();
        assert_eq!(v.port, 3389);
        let mut serial = input(None, "a", "com", Protocol::Serial);
        serial.baud = Some(10);
        assert_eq!(d.upsert_connection(serial).unwrap().baud, Some(9600));
        // Identifiants partagés inconnus : ignorés.
        let mut cred = input(None, "a", "c", Protocol::Ssh);
        cred.credential_id = Some("inconnu".into());
        assert_eq!(d.upsert_connection(cred).unwrap().credential_id, None);
        // MAC normalisée.
        let mut mac = input(None, "a", "wol", Protocol::Rdp);
        mac.mac = Some("001a2b3c4d5e".into());
        assert_eq!(d.upsert_connection(mac).unwrap().mac.as_deref(), Some("00:1A:2B:3C:4D:5E"));
    }

    #[test]
    fn jump_host_rules() {
        let mut d = vault_with_folders();
        let bastion = d.upsert_connection(input(None, "a", "bastion", Protocol::Ssh)).unwrap().id;
        let rdp = d.upsert_connection(input(None, "a", "rdp", Protocol::Rdp)).unwrap().id;
        let mut via = input(None, "a", "db", Protocol::Ssh);
        via.jump_id = Some(bastion.clone());
        let db = d.upsert_connection(via).unwrap();
        assert_eq!((db.jump_id.as_deref(), db.jump_name.as_deref()), (Some(bastion.as_str()), Some("bastion")));
        // Rebond imbriqué, bastion non SSH, soi-même ou connexion RDP : refusés.
        for (jump, proto) in [(db.id.clone(), Protocol::Ssh), (rdp.clone(), Protocol::Ssh), (bastion.clone(), Protocol::Rdp)] {
            let mut i = input(None, "a", "x", proto);
            i.jump_id = Some(jump);
            assert_eq!(d.upsert_connection(i).unwrap().jump_id, None);
        }
        let mut own = input(Some(&bastion), "a", "bastion", Protocol::Ssh);
        own.jump_id = Some(bastion.clone());
        assert_eq!(d.upsert_connection(own).unwrap().jump_id, None);
    }

    #[test]
    fn subfolders_by_path_and_loops() {
        let mut d = VaultData::default();
        let id = d.folder_mut_by_name("Clients / Acme / Prod").id.clone();
        assert_eq!(d.folders.len(), 3);
        assert_eq!(d.folder_path(&id), "Clients / Acme / Prod");
        // Le même chemin réutilise les dossiers existants.
        assert_eq!(d.folder_mut_by_name("clients / acme / prod").id, id);
        assert_eq!(d.folders.len(), 3);
        let clients = d.folders[0].id.clone();
        assert!(d.is_within(&id, &clients));
        assert!(!d.is_within(&clients, &id));
        // Boucle (coffre abîmé) : le dossier est ramené à la racine, sans boucle infinie.
        d.folders[0].parent_id = Some(id.clone());
        assert!(d.view().iter().any(|f| f.parent_id.is_none()));
        assert!(!d.folder_path(&id).is_empty());
    }

    #[test]
    fn default_snippets_are_added_once() {
        let mut d = VaultData::default();
        assert!(d.seed_snippets());
        assert_eq!(d.snippets.len(), DEFAULT_SNIPPETS.len());
        assert_eq!(d.snippet_folders.len(), 1, "rangées dans « Système »");
        assert!(d.snippets.iter().all(|s| s.folder_id.as_deref() == Some(d.snippet_folders[0].id.as_str())));
        d.snippets.clear();
        assert!(!d.seed_snippets(), "une commande supprimée ne revient pas");
        assert!(d.snippets.is_empty());
    }

    fn snip(id: &str, folder: Option<&str>) -> Snippet {
        Snippet { id: id.into(), name: id.into(), command: "ls".into(), folder_id: folder.map(str::to_string) }
    }

    fn order(d: &VaultData) -> Vec<(String, Option<String>)> {
        d.snippets_view().into_iter().map(|s| (s.id, s.folder_id)).collect()
    }

    #[test]
    fn old_snippets_load_without_folder() {
        let d: VaultData = serde_json::from_str(r#"{"folders":[],"snippets":[{"id":"x","name":"n","command":"c"}]}"#).unwrap();
        assert_eq!(d.snippets[0].folder_id, None);
        assert!(d.snippet_folders.is_empty());
    }

    #[test]
    fn snippets_move_between_folders_in_order() {
        let mut d = VaultData::default();
        let sys = d.save_snippet_folder(None, " Système ", None).unwrap();
        let sql = d.save_snippet_folder(None, "MySQL", None).unwrap();
        assert_eq!(d.snippet_folders[0].name, "Système");
        d.snippets = vec![snip("a", None), snip("b", Some(&sys)), snip("c", Some(&sys)), snip("d", Some(&sql))];
        // Plusieurs commandes vers MySQL, avant « d », dans l'ordre donné.
        d.move_snippets(&["c".into(), "a".into()], Some(sql.clone()), Some("d")).unwrap();
        let o = order(&d);
        let ids: Vec<&str> = o.iter().map(|x| x.0.as_str()).collect();
        assert_eq!(ids, ["b", "c", "a", "d"]);
        assert!(o[1..].iter().all(|x| x.1.as_deref() == Some(sql.as_str())));
        // « before » d'un autre dossier : ignoré, fin du dossier visé.
        d.move_snippets(&["d".into()], None, Some("b")).unwrap();
        assert_eq!(order(&d).last().unwrap(), &("d".to_string(), None));
        assert!(d.move_snippets(&["b".into()], Some("inconnu".into()), None).is_err());
        assert!(d.move_snippets(&["inconnu".into()], None, None).is_err());
    }

    #[test]
    fn snippet_folders_reorder_rename_delete() {
        let mut d = VaultData::default();
        let a = d.save_snippet_folder(None, "A", None).unwrap();
        let b = d.save_snippet_folder(None, "B", None).unwrap();
        d.move_snippet_folder(&b, None, Some(&a)).unwrap();
        assert_eq!(d.snippet_folders[0].id, b);
        d.move_snippet_folder(&b, None, None).unwrap();
        assert_eq!(d.snippet_folders[1].id, b);
        d.save_snippet_folder(Some(a.clone()), "Apache", None).unwrap();
        assert_eq!(d.snippet_folders[0].name, "Apache");
        assert!(d.save_snippet_folder(None, "  ", None).is_err());
        assert!(d.save_snippet_folder(None, &"x".repeat(SNIPPET_NAME_MAX + 1), None).is_err());
        d.snippets = vec![snip("1", Some(&a)), snip("2", Some(&b))];
        d.delete_snippet_folder(&a, false).unwrap();
        assert_eq!(d.snippets[0].folder_id, None, "commandes gardées, sans dossier");
        d.delete_snippet_folder(&b, true).unwrap();
        assert_eq!(d.snippets.len(), 1, "commandes supprimées avec le dossier");
        assert!(d.snippet_folders.is_empty());
    }

    #[test]
    fn snippet_subfolders() {
        let mut d = VaultData::default();
        let sql = d.save_snippet_folder(None, "MySQL", None).unwrap();
        let rep = d.save_snippet_folder(None, "Réplication", Some(sql.clone())).unwrap();
        let deep = d.save_snippet_folder(None, "Avancé", Some(rep.clone())).unwrap();
        assert!(d.save_snippet_folder(None, "x", Some("inconnu".into())).is_err());
        assert!(d.snippet_folder_within(&deep, &sql));
        // Pas de boucle : un dossier ne va pas dans son propre sous-dossier.
        assert!(d.move_snippet_folder(&sql, Some(deep.clone()), None).is_err());
        assert!(d.move_snippet_folder(&sql, Some(sql.clone()), None).is_err());
        // Remonter un sous-dossier à la racine, puis le ranger ailleurs.
        d.move_snippet_folder(&rep, None, Some(&sql)).unwrap();
        assert_eq!(d.snippet_folders[0].id, rep);
        assert_eq!(d.snippet_folders[0].parent_id, None);
        d.move_snippet_folder(&rep, Some(sql.clone()), None).unwrap();
        // Supprimer en gardant le contenu : il remonte d'un niveau.
        d.snippets = vec![snip("1", Some(&rep)), snip("2", Some(&deep))];
        d.delete_snippet_folder(&rep, false).unwrap();
        assert_eq!(d.snippets[0].folder_id.as_deref(), Some(sql.as_str()));
        assert_eq!(d.snippet_folders.iter().find(|f| f.id == deep).unwrap().parent_id.as_deref(), Some(sql.as_str()));
        // Supprimer avec le contenu : sous-dossiers et commandes partent.
        d.delete_snippet_folder(&sql, true).unwrap();
        assert!(d.snippet_folders.is_empty() && d.snippets.is_empty());
    }

    #[test]
    fn snippet_folder_depth_and_loops_are_bounded() {
        let mut d = VaultData::default();
        let mut parent = None;
        for i in 0..FOLDER_MAX_DEPTH {
            parent = Some(d.save_snippet_folder(None, &format!("n{i}"), parent).unwrap());
        }
        assert!(d.save_snippet_folder(None, "trop", parent.clone()).is_err());
        let other = d.save_snippet_folder(None, "autre", None).unwrap();
        let child = d.save_snippet_folder(None, "enfant", Some(other.clone())).unwrap();
        assert!(d.move_snippet_folder(&other, parent, None).is_err(), "le sous-arbre dépasserait la limite");
        // Boucle dans un coffre abîmé : les dossiers sont vus à la racine.
        d.snippet_folders.iter_mut().find(|f| f.id == other).unwrap().parent_id = Some(child.clone());
        let view = d.snippet_folders_view();
        assert!(view.iter().filter(|f| f.id == other || f.id == child).all(|f| f.parent_id.is_none()));
    }

    #[test]
    fn saving_a_snippet_keeps_or_moves_it() {
        let mut d = VaultData::default();
        let a = d.save_snippet_folder(None, "A", None).unwrap();
        d.snippets = vec![snip("1", Some(&a)), snip("2", Some(&a)), snip("3", None)];
        d.save_snippet(Some("1".into()), "Un", "uptime".into(), Some(a.clone())).unwrap();
        assert_eq!(d.snippets[0].name, "Un", "même dossier : même place");
        d.save_snippet(Some("1".into()), "Un", "uptime".into(), None).unwrap();
        assert_eq!(order(&d).last().unwrap(), &("1".to_string(), None));
        d.save_snippet(None, "Nouveau", "df".into(), Some(a.clone())).unwrap();
        assert_eq!(d.snippets[1].name, "Nouveau", "à la fin de son dossier");
        assert!(d.save_snippet(None, "x", "df".into(), Some("inconnu".into())).is_err());
        // Dossier disparu (coffre abîmé) : vu comme « sans dossier ».
        d.snippets[0].folder_id = Some("perdu".into());
        assert_eq!(d.snippets_view()[0].folder_id, None);
    }

    #[test]
    fn folders_can_be_reordered() {
        let mut d = VaultData::default();
        for n in ["A", "B", "C"] {
            d.folder_mut_by_name(n);
        }
        let id = |d: &VaultData, n: &str| d.folders.iter().find(|f| f.name == n).unwrap().id.clone();
        let (a, b, c) = (id(&d, "A"), id(&d, "B"), id(&d, "C"));
        d.move_folder(&c, None, Some(&a)).unwrap();
        assert_eq!(d.folders.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["C", "A", "B"]);
        d.move_folder(&b, Some(a.clone()), None).unwrap();
        assert_eq!(d.folders[2].parent_id.as_deref(), Some(a.as_str()));
        assert!(d.move_folder(&a, Some(b.clone()), None).is_err(), "pas dans son propre sous-dossier");
    }

    #[test]
    fn subfolder_depth_is_capped() {
        let mut d = VaultData::default();
        let deep: Vec<String> = (0..1000).map(|i| format!("n{i}")).collect();
        let id = d.folder_mut_by_path(&deep).id.clone();
        assert_eq!(d.folders.len(), FOLDER_MAX_DEPTH);
        assert_eq!(d.folder_depth(&id), FOLDER_MAX_DEPTH);
        assert_eq!(d.subtree_height(&d.folders[0].id.clone()), FOLDER_MAX_DEPTH);
        assert_eq!(d.subtree_height(&id), 1);
        assert!(d.view().iter().all(|f| f.parent_id.is_none() || d.folder_depth(&f.id) <= FOLDER_MAX_DEPTH));
    }
}
