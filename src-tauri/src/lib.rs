//! Enveloppe native de Cigale : une fenêtre qui affiche l'application web (dossier `dist/`).
//! Les fichiers (ouvrir, enregistrer, copie `.bak`) passent par les plugins dialog et fs, côté JavaScript.
//! Ici : la barre des menus en français, et l'ouverture d'un PDF par double-clic dans le Finder
//! (« Ouvrir avec »), y compris quand Cigale n'est pas encore lancée.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
#[cfg(target_os = "macos")]
use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Default)]
struct Opens {
    /// Vrai une fois que l'interface a récupéré les fichiers reçus au démarrage.
    ready: Mutex<bool>,
    /// Fichiers demandés par le système avant que l'interface soit prête.
    pending: Mutex<Vec<String>>,
    /// Dernière fenêtre passée au premier plan (quand on double-clique dans le Finder, aucune n'a le focus).
    last_focused: Mutex<Option<String>>,
}

/// Appelée par l'interface au démarrage : renvoie (et vide) la liste des fichiers à ouvrir.
#[tauri::command]
fn take_pending_opens(state: tauri::State<Opens>) -> Vec<String> {
    *state.ready.lock().unwrap() = true;
    std::mem::take(&mut *state.pending.lock().unwrap())
}

/// Redémarre Cigale après une mise à jour, sans deuxième icône dans le Dock. Le redémarrage de Tauri lance `open -n` (une nouvelle
/// instance) pendant que l'ancienne tourne encore : le Dock montre deux icônes, et celle en trop peut rester. Ici, un petit script
/// détaché attend la fin de ce processus, puis rouvre l'application (sans `-n` : une seule instance, la même icône).
#[tauri::command]
fn relaunch_app(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::process::CommandExt;
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        // …/Cigale.app/Contents/MacOS/cigale → …/Cigale.app
        let bundle = exe.ancestors().nth(3).filter(|b| b.extension().is_some_and(|e| e == "app")).ok_or("application hors d'un .app")?;
        let script = format!("while kill -0 {pid} 2>/dev/null; do sleep 0.2; done; /usr/bin/open \"$1\"", pid = std::process::id());
        std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(script)
            .arg("cigale")
            .arg(bundle)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .process_group(0)
            .spawn()
            .map_err(|e| e.to_string())?;
        app.exit(0);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        app.restart()
    }
}

/// Ouvre une fenêtre de plus, un peu décalée, pour voir deux documents côte à côte. `async` : indispensable sous Windows.
#[tauri::command]
async fn new_window(app: AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    static NEXT: AtomicUsize = AtomicUsize::new(2);
    let label = format!("w-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let mut builder = WebviewWindowBuilder::new(&app, label, WebviewUrl::default())
        .title("Cigale")
        .inner_size(1100.0, 800.0)
        .min_inner_size(720.0, 480.0)
        .disable_drag_drop_handler(); // comme la première fenêtre : sinon les miniatures ne se glissent plus
    if let (Ok(at), Ok(scale)) = (window.outer_position(), window.scale_factor()) {
        let at = at.to_logical::<f64>(scale);
        builder = builder.position(at.x + 40.0, at.y + 40.0);
    }
    builder.build().map(|_| ()).map_err(|e| e.to_string())
}

/// La fenêtre qui doit recevoir un fichier : celle qui est devant, sinon la première, sinon n'importe laquelle.
fn target_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    let windows = app.webview_windows();
    let last = app.state::<Opens>().last_focused.lock().unwrap().clone();
    last.and_then(|label| windows.get(&label))
        .or_else(|| windows.get("main"))
        .or_else(|| windows.values().next())
        .cloned()
}

/// Barre des menus du Mac en français (celle de Tauri par défaut est en anglais). Les commandes d'édition
/// restent les éléments du système : ⌘C, ⌘V… arrivent ainsi à la page comme avant.
#[cfg(target_os = "macos")]
fn french_menu<R: tauri::Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let about = AboutMetadata { name: Some("Cigale".into()), ..Default::default() };
    let sep = || PredefinedMenuItem::separator(app);
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "Cigale",
                true,
                &[
                    &PredefinedMenuItem::about(app, Some("À propos de Cigale"), Some(about))?,
                    &sep()?,
                    &PredefinedMenuItem::services(app, Some("Services"))?,
                    &sep()?,
                    &PredefinedMenuItem::hide(app, Some("Masquer Cigale"))?,
                    &PredefinedMenuItem::hide_others(app, Some("Masquer les autres"))?,
                    &PredefinedMenuItem::show_all(app, Some("Tout afficher"))?,
                    &sep()?,
                    // pas la commande « Quitter » du système : elle arrête le programme sans laisser l'interface demander d'enregistrer
                    &MenuItem::with_id(app, "quit", "Quitter Cigale", true, Some("CmdOrCtrl+Q"))?,
                ],
            )?,
            &Submenu::with_items(app, "Fichier", true, &[&PredefinedMenuItem::close_window(app, Some("Fermer la fenêtre"))?])?,
            &Submenu::with_items(
                app,
                "Édition",
                true,
                &[
                    &PredefinedMenuItem::cut(app, Some("Couper"))?,
                    &PredefinedMenuItem::copy(app, Some("Copier"))?,
                    &PredefinedMenuItem::paste(app, Some("Coller"))?,
                    &PredefinedMenuItem::select_all(app, Some("Tout sélectionner"))?,
                ],
            )?,
            &Submenu::with_items(app, "Présentation", true, &[&PredefinedMenuItem::fullscreen(app, Some("Plein écran"))?])?,
            &Submenu::with_items(
                app,
                "Fenêtre",
                true,
                &[&PredefinedMenuItem::minimize(app, Some("Réduire"))?, &PredefinedMenuItem::maximize(app, Some("Agrandir"))?],
            )?,
        ],
    )
}

/// Les arguments qui sont des fichiers PDF existants (Windows : « Ouvrir avec », double-clic).
#[cfg(windows)]
fn pdf_args(args: impl Iterator<Item = String>, cwd: Option<&str>) -> Vec<String> {
    args.filter(|a| !a.starts_with('-') && a.to_lowercase().ends_with(".pdf"))
        // un chemin relatif se lit depuis le dossier de la commande qui a lancé Cigale, pas celui de l'instance déjà ouverte
        .map(|a| match cwd {
            Some(dir) if std::path::Path::new(&a).is_relative() => std::path::Path::new(dir).join(&a).to_string_lossy().into_owned(),
            _ => a,
        })
        .filter(|a| std::path::Path::new(a).is_file())
        .collect()
}

/// Donne des fichiers à ouvrir à l'interface (tout de suite si elle tourne, sinon au démarrage). Chaque fichier
/// est ajouté aux accès autorisés (le disque D:, une clé USB… ne sont pas dans les dossiers prévus par défaut).
fn deliver(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    use tauri_plugin_fs::FsExt;
    for p in &paths {
        if let Some(dir) = std::path::Path::new(p).parent() {
            let _ = app.fs_scope().allow_directory(dir, false);
        }
    }
    let state = app.state::<Opens>();
    if *state.ready.lock().unwrap() {
        // L'interface tourne déjà : elle ouvre chaque fichier dans un nouvel onglet.
        if let Some(w) = target_window(app) {
            let _ = app.emit_to(w.label(), "cigale://open", paths);
            let _ = w.set_focus();
        }
    } else {
        state.pending.lock().unwrap().extend(paths);
    }
}

pub fn run() {
    let builder = tauri::Builder::default();
    // Windows : pas de barre de menus du système (l'application a son propre menu « Fichier »).
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|app| french_menu(app)).on_menu_event(|app, event| {
        if event.id() == "quit" {
            // chaque fenêtre pose ses questions puis se ferme ; la dernière arrête l'application
            if app.webview_windows().is_empty() {
                app.exit(0);
            } else {
                let _ = app.emit("cigale://quit-request", ());
            }
        }
    });
    // Windows : un double-clic sur un deuxième PDF relance Cigale ; la nouvelle instance transmet le fichier à celle qui tourne.
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        deliver(app, pdf_args(argv.into_iter().skip(1), Some(&cwd)));
        if let Some(w) = target_window(app) {
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }));
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // Liens web d'un PDF : ouverts par le navigateur du système, après accord (voir src/app/links.ts).
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        // Mises à jour automatiques (Releases GitHub signées) : vérification et installation depuis l'interface.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Opens::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Focused(true) = event {
                *window.state::<Opens>().last_focused.lock().unwrap() = Some(window.label().to_string());
            }
        })
        .invoke_handler(tauri::generate_handler![take_pending_opens, new_window, relaunch_app])
        .setup(|app| {
            // Windows : le PDF double-cliqué arrive dans les arguments de la ligne de commande.
            #[cfg(windows)]
            deliver(app.handle(), pdf_args(std::env::args().skip(1), None));
            let _ = app;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("erreur au démarrage de Cigale")
        .run(|app, event| {
            // ⌘Q ou « Quitter Cigale » : on laisse l'interface vérifier les documents modifiés avant de quitter.
            // Mac seulement : sous Windows, fermer la fenêtre (déjà confirmée par l'interface) DOIT arrêter le programme. Sinon
            // il reste invisible en tâche de fond et reçoit les doubles-clics suivants sur un PDF sans pouvoir les afficher.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::ExitRequested { api, code, .. } = &event {
                // plus aucune fenêtre : rien à demander, l'application s'arrête
                if code.is_none() && !app.webview_windows().is_empty() {
                    api.prevent_exit();
                    let _ = app.emit("cigale://quit-request", ());
                }
            }
            // macOS : double-clic sur un PDF (ou « Ouvrir avec Cigale »).
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                let paths: Vec<String> = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect();
                if paths.is_empty() {
                    return;
                }
                deliver(app, paths);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
